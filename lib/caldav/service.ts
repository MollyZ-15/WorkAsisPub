/**
 * CalDAV 连接服务状态机:configure → diagnose → select → 周期 sync。
 * 凭据走 lib/settings/credentials(source "calendar",env 兜底 CALDAV_USERNAME/CALDAV_APP_PASSWORD),
 * 连接状态与集合清单落 caldav_connection 单行 JSON;所有写方法过单进程锁(globalThis Set,对齐 BbdcService)。
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { resolveString, setCredential } from "../settings/credentials";
import { readTaskbook } from "../taskbook/store";
import { VaultStore } from "../vault/store";
import { CaldavError, createCaldavClient, type CaldavCollection } from "./client";
import { buildEvent, parseCalendarObject } from "./ical";
import { cacheEventTime, calendarAccount } from "./event-times";
import {
  deleteMapping,
  getMapping,
  listMappings,
  openCaldavDb,
  readCaldavState,
  saveCaldavState,
  snapshotHashOf,
  upsertMapping,
  type State,
} from "./mapping";
import { reconcile } from "./sync";

const INTERVAL = 30 * 60_000;
const shared = globalThis as typeof globalThis & { workasisCaldavLocks?: Set<string> };
const locks = shared.workasisCaldavLocks ??= new Set<string>();

export class CaldavService {
  constructor(
    private db: string,
    private root: string,
    private clientFactory: typeof createCaldavClient,
    private now: () => Date = () => new Date(),
  ) {}

  private credentials(): { username: string; appPassword: string } {
    // getCredential 会建库;GET 等只读路径在库不存在时只回落 env
    const db = existsSync(this.db) ? this.db : null;
    return {
      username: resolveString(db, "calendar", "username", "CALDAV_USERNAME"),
      appPassword: resolveString(db, "calendar", "appPassword", "CALDAV_APP_PASSWORD"),
    };
  }

  private async lock<T>(fn: () => Promise<T>): Promise<T> {
    const key = path.resolve(this.db);
    if (locks.has(key)) throw new Error("苹果日历操作正在进行,请稍后重试。");
    locks.add(key);
    try {
      return await fn();
    } finally {
      locks.delete(key);
    }
  }

  status() {
    const state = readCaldavState(this.db);
    const { username, appPassword } = this.credentials();
    const configured = !!(username && appPassword);
    return {
      configured,
      paused: !!state.paused,
      failure: state.failure ?? null,
      message:
        state.message ??
        (configured ? "凭据已就绪,请检测连接。" : "尚未连接;请填写 Apple ID 与 App 专用密码。"),
      lastSuccessAt: state.lastSuccessAt ?? null,
      nextAttemptAt: state.nextAttemptAt ?? null,
      collections: state.collections?.filter((c) => c.kind === "event") ?? null,
      selected: (state.selectedCollections ?? []).filter((url) => state.collections?.some((c) => c.url === url && c.kind === "event")),
      running: locks.has(path.resolve(this.db)),
      log: state.log ?? [],
    };
  }

  configure(input: { username: string; appPassword: string }) {
    return this.lock(async () => {
      const username = typeof input.username === "string" ? input.username.trim() : "";
      const appPassword = typeof input.appPassword === "string" ? input.appPassword.trim() : "";
      if (!username || !appPassword || username.length > 200 || appPassword.length > 200 || /[\r\n]/.test(username + appPassword))
        throw new Error("Apple ID 或 App 专用密码格式无效。");
      setCredential(this.db, "calendar", { username, appPassword });
      const cacheDb = openCaldavDb(this.db);
      try {
        cacheDb.prepare("DELETE FROM caldav_event_times").run();
      } finally {
        cacheDb.close();
      }
      const state = readCaldavState(this.db);
      state.paused = true;
      state.failure = undefined;
      state.failures = 0;
      state.collections = undefined;
      state.selectedCollections = undefined;
      state.nextAttemptAt = undefined;
      state.message = "凭据已保存(不回显),请检测连接。";
      saveCaldavState(this.db, state);
      return this.status();
    });
  }

  /** 只读检测:列集合,不写业务数据;401 → paused + failure=auth。 */
  diagnose() {
    return this.lock(async (): Promise<{ collections: CaldavCollection[] | null }> => {
      const { username, appPassword } = this.credentials();
      if (!username || !appPassword) throw new Error("请先保存 Apple ID 与 App 专用密码。");
      const state = readCaldavState(this.db);
      try {
        const client = await this.clientFactory({ username, appPassword });
        const collections = (await client.listCollections()).filter((c) => c.kind === "event");
        state.collections = collections;
        state.paused = false;
        state.failure = undefined;
        state.failures = 0;
        state.message = "检测完成,请勾选要同步的日历。";
        saveCaldavState(this.db, state);
        return { collections };
      } catch (err) {
        this.fail(state, err);
        return { collections: null };
      }
    });
  }

  select(input: { urls: string[] }) {
    return this.lock(async () => {
      const state = readCaldavState(this.db);
      const known = new Set((state.collections ?? []).filter((c) => c.kind === "event").map((c) => c.url));
      state.selectedCollections = (Array.isArray(input.urls) ? input.urls : []).filter(
        (u): u is string => typeof u === "string" && known.has(u),
      );
      saveCaldavState(this.db, state);
      if (state.selectedCollections.length) await this.syncInternal(state);
      return this.status();
    });
  }

  sync() {
    return this.lock(async () => {
      await this.syncInternal(readCaldavState(this.db));
      return this.status();
    });
  }

  private async syncInternal(state: State): Promise<void> {
    const { username, appPassword } = this.credentials();
    if (!username || !appPassword || !(state.selectedCollections ?? []).some((url) => state.collections?.some((c) => c.url === url && c.kind === "event"))) return;
    // A pause caused by a sync failure still follows the persisted retry schedule.
    // Setup pauses wait for the user's connection check and calendar selection.
    if (state.paused && !state.failure) return;
    if (state.nextAttemptAt && Date.parse(state.nextAttemptAt) > this.now().getTime()) return;
    try {
      const client = await this.clientFactory({ username, appPassword });
      await reconcile({ db: this.db, vaultRoot: this.root, client, state, now: this.now() });
      state.paused = false;
      state.lastSuccessAt = this.now().toISOString();
      state.nextAttemptAt = new Date(this.now().getTime() + INTERVAL).toISOString();
      state.failure = undefined;
      state.failures = 0;
      state.message = "同步完成。";
      saveCaldavState(this.db, state);
    } catch (err) {
      this.fail(state, err);
    }
  }

  private fail(state: State, err: unknown): void {
    const e =
      err instanceof CaldavError
        ? err
        : new CaldavError("network", `同步失败: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    state.failure = e.kind;
    state.message = e.message;
    state.failures = (state.failures ?? 0) + 1;
    if (e.kind === "auth") state.paused = true;
    state.nextAttemptAt = new Date(
      this.now().getTime() + Math.min(6 * 3600_000, 60_000 * 2 ** Math.min(state.failures - 1, 9)),
    ).toISOString();
    saveCaldavState(this.db, state);
  }

  /** 断开:停同步、清状态与事件 mapping;旧提醒映射、事项与凭据保留。 */
  disconnect() {
    return this.lock(async () => {
      const mdb = openCaldavDb(this.db);
      try {
        for (const m of listMappings(mdb)) {
          if (m.kind === "event") deleteMapping(mdb, m.planId);
        }
      } finally {
        mdb.close();
      }
      saveCaldavState(this.db, { message: "已断开,已同步事项保留为本地。" });
      return this.status();
    });
  }

  /** 把本地事项写入苹果端并建立 pushed 映射。 */
  linkItem(input: {
    planId: string;
    target: "event";
    collectionUrl?: string;
    startTime?: string;
    durationMinutes?: number;
  }) {
    return this.lock(async () => {
      if (input.target !== "event") throw new Error("仅支持苹果日历事件同步。");
      const { username, appPassword } = this.credentials();
      if (!username || !appPassword) throw new Error("请先连接苹果日历。");
      const snap = await readTaskbook(new VaultStore(this.root));
      const plan = snap.document.plans.find((p) => p.id === input.planId);
      if (!plan) throw new Error("事项不存在。");
      const state = readCaldavState(this.db);
      const collections = state.collections ?? [];
      const want = "event";
      const collection = input.collectionUrl
        ? collections.find((c) => c.url === input.collectionUrl && c.kind === want)
        : collections.find((c) => (state.selectedCollections ?? []).includes(c.url) && c.kind === want);
      if (!collection) throw new Error("没有可用的目标集合,请先检测并勾选。");

        if (!input.startTime || !/^\d{2}:\d{2}$/.test(input.startTime))
          throw new Error("同步为日历事件需要开始时间(HH:mm)。");
        if (plan.schedule.precision !== "day") throw new Error("仅日程精确到日的事项可同步为日历事件。");
        const ics = buildEvent({
          uid: plan.id,
          title: plan.title,
          notes: plan.notes,
          date: plan.schedule.start,
          startTime: input.startTime,
          durationMinutes: input.durationMinutes ?? 60,
        });

      const client = await this.clientFactory({ username, appPassword });
      const mdb = openCaldavDb(this.db);
      try {
        if (getMapping(mdb, plan.id)) throw new Error("该事项已同步,请勿重复关联。");
        const account = calendarAccount(mdb);
        const created = await client.createObject(collection, ics, plan.id);
        upsertMapping(mdb, {
          planId: plan.id,
          collectionUrl: collection.url,
          objectHref: created.href,
          uid: plan.id,
          etag: created.etag,
          direction: "pushed",
          snapshotHash: snapshotHashOf(plan),
          recurrenceId: null,
          kind: want,
        });
        cacheEventTime(mdb, getMapping(mdb, plan.id)!, parseCalendarObject(created.href, created.etag, ics)[0], account);
      } finally {
        mdb.close();
      }
      return this.status();
    });
  }

  /** 解除关联:删远程对象与 mapping,本地事项保留。 */
  unlinkItem(input: { planId: string }) {
    return this.lock(async () => {
      const mdb = openCaldavDb(this.db);
      try {
        const mapping = getMapping(mdb, input.planId);
        if (!mapping) throw new Error("该事项未同步。");
        // Retirement never deletes legacy reminder or unclassified mappings/objects.
        if (mapping.kind !== "event") return this.status();
        const { username, appPassword } = this.credentials();
        if (username && appPassword && mapping.recurrenceId === null) {
          const client = await this.clientFactory({ username, appPassword });
          const href = mapping.objectHref.split("#")[0];
          try {
            await client.deleteObject(href, mapping.etag);
          } catch (err) {
            if (err instanceof CaldavError && err.kind === "conflict") {
              const fresh = await client.getObject(href);
              if (fresh) await client.deleteObject(href, fresh.etag);
            } else {
              throw err;
            }
          }
        }
        deleteMapping(mdb, input.planId);
      } finally {
        mdb.close();
      }
      return this.status();
    });
  }
}
