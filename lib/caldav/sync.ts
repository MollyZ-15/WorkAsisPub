/**
 * 任务书 ↔ 苹果 CalDAV 双向同步引擎。
 * - 拉取窗口:事件 [today-30d, today+180d];旧提醒映射保持不动。
 * - 对账:localChanged = snapshotHashOf(plan) != mapping.snapshotHash;remoteChanged = item.etag != mapping.etag。
 *   单边变 → 应用到另一侧;两边都变 → 远程为准并记冲突 log;苹果侧消失 → remove 本地;
 *   本地 plan 不存在且 direction=pushed → 远程删除(pulled 保留 mapping 防复活)。
 * - 事件完成状态仅本地:事件本地勾选只改本地(吸收进 hash,不写远程)。
 */
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { mutateTaskbook, readTaskbook, TaskbookConflictError } from "../taskbook/store";
import type { PlanEdit, Schedule, TaskPlan, TaskState, TaskbookCommand, TaskbookSnapshot } from "../taskbook/types";
import { VaultStore } from "../vault/store";
import { CaldavError, type CaldavClient, type CaldavCollection } from "./client";
import { parseCalendarObject, patchEventFields, type RemoteItem } from "./ical";
import { cacheEventTime, calendarAccount } from "./event-times";
import {
  deleteMapping,
  getMappingByHref,
  listMappings,
  openCaldavDb,
  snapshotHashOf,
  upsertMapping,
  type ItemMapping,
  type State,
} from "./mapping";
import { fromShanghai, shanghaiToday, toShanghaiDate } from "./time";

export interface ReconcileResult {
  pulled: number;
  pushed: number;
  conflicts: number;
  deleted: number;
}

const DAY_MS = 24 * 3600_000;
const STATES: TaskState[] = ["todo", "done"];

async function updateWithRetry(client: CaldavClient, href: string, ics: string, etag: string): Promise<string> {
  try {
    return await client.updateObject(href, ics, etag);
  } catch (err) {
    if (err instanceof CaldavError && err.kind === "conflict") {
      const fresh = await client.getObject(href);
      if (!fresh) throw err;
      return await client.updateObject(href, ics, fresh.etag);
    }
    throw err;
  }
}

/** 仅推送已确认的事件映射;旧提醒与未知类型保持不动。 */
export async function pushLocalChange(
  client: CaldavClient,
  mdb: Database.Database,
  plan: TaskPlan,
  mapping: ItemMapping,
  kind: "event" | "todo",
  log: (msg: string) => void,
): Promise<boolean> {
  if (kind !== "event" || mapping.kind !== "event") return false;
  if (mapping.recurrenceId !== null) {
    log(`重复事件实例「${plan.title}」的本地修改未推送`);
    return false;
  }
  const href = mapping.objectHref;
  const account = calendarAccount(mdb);
  const obj = await client.getObject(href);
  if (!obj) {
    mdb.prepare("DELETE FROM caldav_event_times WHERE plan_id=?").run(mapping.planId);
    return false;
  }
  const ics = patchEventFields(obj.ics, {
    title: plan.title,
    notes: plan.notes.replace(/^时间 \d{2}:\d{2}\n/, ""),
    ...(plan.schedule.precision === "day" ? { date: plan.schedule.start } : {}),
  });
  const etag = await updateWithRetry(client, href, ics, obj.etag);
  upsertMapping(mdb, { ...mapping, etag, snapshotHash: snapshotHashOf(plan) });
  const item = parseCalendarObject(href, etag, ics).find(item => item.uid === mapping.uid && item.recurrenceId === mapping.recurrenceId);
  if (item) cacheEventTime(mdb, mapping, item, account);
  return true;
}

export async function reconcile(input: {
  db: string;
  vaultRoot: string;
  client: CaldavClient;
  state: State;
  now: Date;
}): Promise<ReconcileResult> {
  const { client, state, now } = input;
  const mdb = openCaldavDb(input.db);
  const account = calendarAccount(mdb);
  const store = new VaultStore(input.vaultRoot);
  const result: ReconcileResult = { pulled: 0, pushed: 0, conflicts: 0, deleted: 0 };
  const nowIso = now.toISOString();
  const today = shanghaiToday(now);
  const shift = (date: string, days: number) => toShanghaiDate(new Date(fromShanghai(date).getTime() + days * DAY_MS));
  const from = shift(today, -30);
  const to = shift(today, +180);
  const log = (msg: string) => {
    state.log = [...(state.log ?? []), msg];
  };

  try {
    const selected = new Set(state.selectedCollections ?? []);
    const collections = (await client.listCollections()).filter((c) => c.kind === "event" && selected.has(c.url));

    const remoteItems: Array<{ item: RemoteItem; collection: CaldavCollection }> = [];
    for (const c of collections) {
      for (const item of await client.fetchEvents(c, from, to)) {
        if (item.kind === "event") remoteItems.push({ item, collection: c });
      }
    }
    const remoteByHref = new Map(remoteItems.map((r) => [r.item.href, r]));

    async function applyMutation(command: TaskbookCommand, pendingEvents?: ReadonlySet<string>): Promise<TaskbookSnapshot> {
      for (let attempt = 0; attempt < 5; attempt++) {
        const snap = await readTaskbook(store);
        try {
          return await mutateTaskbook(store, { operationId: randomUUID(), expectedEtag: snap.etag, command }, nowIso, pendingEvents, input.db, true);
        } catch (err) {
          if (err instanceof TaskbookConflictError && attempt < 4) continue;
          throw err;
        }
      }
      throw new Error("unreachable");
    }

    const eventNotes = (item: RemoteItem) =>
      [item.startTime ? `时间 ${item.startTime}` : "", item.notes].filter(Boolean).join("\n");

    const scheduleOf = (item: RemoteItem): Schedule => {
      const start = item.startDate ?? today;
      return { precision: "day", start, end: item.endDate ?? start };
    };

    // 阶段 A:苹果端新项导入本地
    for (const { item, collection } of remoteItems) {
      if (getMappingByHref(mdb, item.href)) continue;
      const plan: TaskPlan = {
        id: randomUUID(),
        goal: null,
        parentId: null,
        title: item.title,
        notes: eventNotes(item),
        schedule: scheduleOf(item),
        state: "todo",
        origin: "apple",
      };
      // The mapping is persisted after the taskbook write succeeds.
      const snap = await applyMutation({ kind: "create", plan }, new Set([plan.id]));
      const stored = snap.document.plans.find((p) => p.id === plan.id)!;
      upsertMapping(mdb, {
        planId: plan.id,
        collectionUrl: collection.url,
        objectHref: item.href,
        uid: item.uid,
        etag: item.etag,
        direction: "pulled",
        snapshotHash: snapshotHashOf(stored),
        recurrenceId: item.recurrenceId,
        kind: item.kind,
      });
      result.pulled++;
    }

    async function applyRemote(item: RemoteItem, plan: TaskPlan, mapping: ItemMapping) {
      const patch: Partial<PlanEdit> = {
        title: item.title,
        notes: eventNotes(item),
        schedule: scheduleOf(item),
      };
      const snap = await applyMutation({ kind: "edit", id: plan.id, patch });
      const updated = snap.document.plans.find((p) => p.id === plan.id)!;
      upsertMapping(mdb, { ...mapping, etag: item.etag, snapshotHash: snapshotHashOf(updated) });
    }

    // 阶段 B:逐条 mapping 对账
    for (const mapping of listMappings(mdb)) {
      if (mapping.kind === "todo") continue;
      const collection = collections.find((c) => c.url === mapping.collectionUrl);
      if (!collection) continue;
      const kind = collection.kind;
      const remote = remoteByHref.get(mapping.objectHref);
      if (!remote) mdb.prepare("DELETE FROM caldav_event_times WHERE plan_id=?").run(mapping.planId);
      // Collection metadata alone cannot distinguish old reminders in mixed calendars.
      if (mapping.kind == null) {
        if (!remote || remote.item.uid !== mapping.uid) continue;
        mapping.kind = kind;
        upsertMapping(mdb, mapping);
      }
      if (remote) cacheEventTime(mdb, mapping, remote.item, account);
      const snap = await readTaskbook(store);
      const plan = snap.document.plans.find((p) => p.id === mapping.planId) ?? null;
      const bareHref = mapping.objectHref.split("#")[0];

      if (!plan) {
        if (mapping.direction === "pushed") {
          if (remote && mapping.recurrenceId === null) {
            await client.deleteObject(bareHref, remote.item.etag);
            result.deleted++;
          }
          deleteMapping(mdb, mapping.planId);
        }
        // pulled 项保留 mapping,防止下次同步复活
        continue;
      }

      if (!remote) {
        // 已完成已久或移出拉取窗口的项不视为被删
        if (plan.state === "done") continue;
        if (kind === "event" && plan.schedule.precision !== "none") {
          if (plan.schedule.end < from || plan.schedule.start > to) continue;
        }
        try {
          await applyMutation({ kind: "remove", id: plan.id });
          deleteMapping(mdb, mapping.planId);
          result.deleted++;
          log(`苹果侧删除「${plan.title}」,已移除本地事项`);
        } catch {
          // 有子项等无法物理删除时保留,下轮再试
        }
        continue;
      }

      const localHash = snapshotHashOf(plan);
      const localChanged = localHash !== mapping.snapshotHash;
      const stateOnly =
        localChanged &&
        STATES.some((s) => s !== plan.state && snapshotHashOf({ ...plan, state: s }) === mapping.snapshotHash);
      const remoteChanged = remote.item.etag !== mapping.etag;
      if (!localChanged && !remoteChanged) continue;

      // 事件完成状态仅本地:仅状态不同的本地变化吸收进 hash,不推远程、不构成冲突
      if (kind === "event" && stateOnly && !remoteChanged) {
        upsertMapping(mdb, { ...mapping, snapshotHash: localHash });
        continue;
      }

      const effectiveLocal = localChanged && !(kind === "event" && stateOnly);
      if (effectiveLocal && remoteChanged) {
        result.conflicts++;
        log(`冲突:苹果侧覆盖本地「${plan.title}」`);
        await applyRemote(remote.item, plan, mapping);
      } else if (remoteChanged) {
        await applyRemote(remote.item, plan, mapping);
      } else if (localChanged) {
        if (await pushLocalChange(client, mdb, plan, mapping, kind, log)) result.pushed++;
      }
    }

    return result;
  } finally {
    mdb.close();
  }
}
