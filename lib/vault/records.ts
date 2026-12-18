import { createHash } from "node:crypto";
import { withMilestones } from "../achievements/milestones";
import path from "node:path";
import dayjs from "dayjs";
import { readHabitDefs, HabitDefinitionError, HabitDefinitionConflictError } from "@/lib/habits/definitions";
import { readQuantityDefs } from "@/lib/quantities/definitions";
import { rebuildIndex } from "@/lib/stats/habits";
import { indexSavedDay } from "@/lib/stats/fact-index";
import { manualQuantity, mergeBbdc, sourceCheck } from "@/lib/bbdc/ledger";
import type { RecordDay } from "@/lib/bbdc/client";
import { dailyMap, dailyManualRecords, hasDailyEntry, readDailySources, validateDailyFacts } from "./daily-schema";
import { completionSources, completionLockReason } from "@/lib/habits/completion-sources";
import { dailyRel, DAILY_SKELETON } from "./daily";
import { FrontmatterError, parseFrontmatter, serializeFrontmatter } from "./frontmatter";
import { VaultConflictError, type VaultStore } from "./store";
import { listGoals, parseGoal } from "../goals/goals";
import { createEntityId, isEntityId } from "../identity";
import { parseMetricSource } from "../goals/metric-source";
import { effectiveQuantityRecords, quantityEntries, quantityHistory, quantityRecordSnapshot, quantityValueLock } from "../quantities/history";

export class FactInputError extends Error {}
export class FactNotFoundError extends Error {}
export class FactDataError extends Error {}
export class FactConflictError extends Error {}
/** 写入已落盘但索引刷新失败；携带写入结果供 503 响应（调用方按同 operationId 重试）。 */
export class IndexRefreshError extends Error {
  constructor(public readonly result: Record<string, unknown>) {
    super("Index refresh failed");
  }
}
export type DailyFactInput = {
  date: string; operationId?: string; expectedValue?: boolean | number;
  fact: { kind: "habit"; name: string; done?: boolean; note?: string; source?: string; noteOnly?: boolean; remove?: boolean }
    | { kind: "quantity"; name: string; mode: "add" | "replace" | "supplement" | "extra" | "adjust-month" | "edit-record"; value: number; historicalHabitId?: string; note?: string; progress?: boolean; expectedTotal?: number; recordId?: string; expectedSnapshot?: string }
    | { kind: "quantity"; name: string; mode: "bbdc"; account: string; habit: string; row: RecordDay }
    | { kind: "event"; action: "add" | "update";
        id: string; type: string; title: string;
        start: string; end?: string; people?: string[]; note?: string; goalId?: string; goalRel?: string;
        fromDate?: string }   // start 变更=移动：先删 fromDate 日记里的同 id 事件
    | { kind: "event"; action: "delete"; id: string; fromDate: string };
};
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** 合法日记日期（YYYY-MM-DD 且真实存在）。 */
const validDay = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  try { dailyRel(v); return true; } catch { return false; }
};

/** Receipts and facts share one checked Daily write. Replays return current state. */
export async function writeDailyFact(store: VaultStore, input: DailyFactInput, index?: string): Promise<{ total?: number; replayed: boolean; checkedHabits?: string[] }> {
  return withMilestones(store, () => writeDailyFactWithoutMilestones(store, input, index), index);
}

async function writeDailyFactWithoutMilestones(store: VaultStore, input: DailyFactInput, index?: string): Promise<{ total?: number; replayed: boolean; checkedHabits?: string[] }> {
  const { date, operationId, expectedValue } = input;
  const fact = { ...input.fact };
  try { dailyRel(date); } catch { throw new FactInputError("Invalid date"); }
  if (!fact || !["habit", "quantity", "event"].includes(fact.kind)) throw new FactInputError("Invalid fact kind");
  // 事件豁免未来限制：旅行/约饭是提前规划的；date 仍须是合法日记日期（上面已校验）
  const monthAdjustment = fact.kind === "quantity" && fact.mode === "adjust-month";
  if (monthAdjustment && (date !== dayjs(date).endOf("month").format("YYYY-MM-DD") || date.slice(0, 7) > dayjs().format("YYYY-MM"))) throw new FactInputError("Invalid adjustment month");
   const editing = fact.kind === "quantity" && fact.mode === "edit-record";
   if (fact.kind !== "event" && !monthAdjustment && !editing && date > dayjs().format("YYYY-MM-DD")) throw new FactInputError("Future facts are not allowed");
  if (fact.kind !== "event" && (typeof fact.name !== "string" || !fact.name.trim() || ["__proto__", "constructor", "prototype"].includes(fact.name))) throw new FactInputError("Invalid fact name");
  if (operationId !== undefined && (typeof operationId !== "string" || !operationId.trim() || operationId.length > 200)) throw new FactInputError("Invalid operationId");
  if (fact.kind === "quantity") {
    if ("historicalHabitId" in fact && fact.historicalHabitId !== undefined && (typeof fact.historicalHabitId !== "string" || !fact.historicalHabitId.trim() || fact.mode !== "replace")) throw new FactInputError("Historical quantity correction requires a habit ID and replace mode");
     if (!operationId && ["add", "replace", "adjust-month", "edit-record"].includes(fact.mode)) throw new FactInputError("Quantity requires a stable operationId");
    if (fact.mode === "bbdc") {
      if (fact.row.date !== date || !fact.account.trim() || !fact.habit.trim() ||
          ![fact.row.learned, fact.row.reviewed].every(value => Number.isFinite(value) && value >= 0)) throw new FactInputError("Invalid bbdc fact");
    } else {
       if (!["add", "replace", "supplement", "extra", "adjust-month", "edit-record"].includes(fact.mode) || typeof fact.value !== "number" || !Number.isFinite(fact.value)) throw new FactInputError("Invalid quantity");
       if (editing && (typeof fact.recordId !== "string" || !fact.recordId || typeof fact.expectedSnapshot !== "string")) throw new FactInputError("Edit requires recordId and expectedSnapshot");
      if (fact.note !== undefined && typeof fact.note !== "string") throw new FactInputError("Invalid quantity note");
      if (monthAdjustment && (typeof fact.expectedTotal !== "number" || !Number.isFinite(fact.expectedTotal))) throw new FactInputError("Month adjustment requires expectedTotal");
    }
    if (expectedValue !== undefined && (typeof expectedValue !== "number" || !Number.isFinite(expectedValue))) throw new FactInputError("Invalid expectedValue");
  } else if (fact.kind === "habit") {
    // remove=源系统回撤当天记录(仅非 manual 来源;不得携带 done/note/noteOnly)
    if (fact.remove !== undefined && typeof fact.remove !== "boolean") throw new FactInputError("Invalid habit fact");
    if (fact.remove) {
      if (!fact.source || fact.source === "manual" || fact.done !== undefined || fact.note !== undefined || fact.noteOnly !== undefined) throw new FactInputError("Invalid habit remove fact");
    } else if ((fact.noteOnly !== undefined && typeof fact.noteOnly !== "boolean") || (fact.noteOnly ? typeof fact.note !== "string" || fact.source !== undefined : typeof fact.done !== "boolean") || (fact.note !== undefined && typeof fact.note !== "string") || (expectedValue !== undefined && typeof expectedValue !== "boolean")) throw new FactInputError("Invalid habit fact");
  } else {
    if (!["add", "update", "delete"].includes(fact.action)) throw new FactInputError("Invalid event action");
    if (typeof fact.id !== "string" || !fact.id.trim()) throw new FactInputError("Invalid event id");
    if (fact.action === "delete") {
      if (!validDay(fact.fromDate)) throw new FactInputError("Invalid event fromDate");
    } else {
      if (typeof fact.type !== "string" || !fact.type.trim()) throw new FactInputError("Invalid event type");
      if (typeof fact.title !== "string" || !fact.title.trim()) throw new FactInputError("Invalid event title");
      if (!validDay(fact.start)) throw new FactInputError("Invalid event start");
      if (fact.start !== date) throw new FactInputError("Event start must be the fact date");
      if (fact.end !== undefined && !validDay(fact.end)) throw new FactInputError("Invalid event end");
      if (fact.end !== undefined && fact.end < fact.start) throw new FactInputError("Event end precedes start");
      if (fact.goalId !== undefined && (!isEntityId(fact.goalId, "g") || (await listGoals(store)).goals.filter(g => g.taskbookGoalId === fact.goalId).length !== 1)) throw new FactInputError("Invalid event goal owner");
      if (fact.people !== undefined && (!Array.isArray(fact.people) || fact.people.some(p => typeof p !== "string"))) throw new FactInputError("Invalid event people");
      if (fact.note !== undefined && typeof fact.note !== "string") throw new FactInputError("Invalid event note");
      if (fact.fromDate !== undefined && !validDay(fact.fromDate)) throw new FactInputError("Invalid event fromDate");
    }
  }
  const payloadHash = createHash("sha256").update(JSON.stringify({ date, expectedValue, fact }, (_key, value) => record(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)).digest("hex");
  if (fact.kind === "event" && fact.action !== "delete") {
    if (fact.goalRel !== undefined) {
      if (typeof fact.goalRel !== "string" || !/^Personal\/Goals\/\d{4}\/[^/\\]+\.md$/.test(fact.goalRel)) throw new FactInputError("Invalid event goal path");
      await store.updateTextAsync(fact.goalRel, async (raw, exists) => {
        if (!exists) throw new FactInputError("Event goal does not exist");
        const goal = parseGoal(fact.goalRel!, raw);
        const { data, body } = parseFrontmatter(raw);
        if (data.taskbook_goal_id !== undefined && !isEntityId(data.taskbook_goal_id, "g")) throw new FactInputError("Invalid event goal identity");
        const id = goal.taskbookGoalId ?? createEntityId("g");
        if ((await listGoals(store)).goals.some(g => g.rel !== fact.goalRel && g.taskbookGoalId === id)) throw new FactInputError("Ambiguous event goal owner");
        if (fact.goalId !== undefined && fact.goalId !== id) throw new FactInputError("Event goal owner mismatch");
        fact.goalId = id;
        const metric = parseMetricSource(goal.metric?.source ?? "");
        fact.type = metric.kind === "event" ? metric.terms[0].name : "goal-event";
        if (goal.taskbookGoalId) return raw;
        data.taskbook_goal_id = id;
        return serializeFrontmatter(data, body);
      }, { checked: true });
    }
    // Ownership survives full-form edits and moves, even from older clients.
    for (const previousDate of new Set([fact.fromDate ?? date, date])) {
      const previousRaw = await store.readTextIfExists(dailyRel(previousDate));
      const previousEvents = previousRaw ? parseFrontmatter(previousRaw).data.events : undefined;
      const previous = Array.isArray(previousEvents) ? previousEvents.find(e => e?.id === fact.id) : undefined;
      if (previous?.goalId !== undefined) {
        if (fact.goalId !== undefined && fact.goalId !== previous.goalId) throw new FactConflictError("Event goal owner cannot change");
        fact.goalId = previous.goalId;
      }
    }
  }
  // delete 的目标日记是 fromDate 日记；add/update 写到 date（= start 对应日记，上面已校验一致）
  const targetDate = fact.kind === "event" && fact.action === "delete" ? fact.fromDate : date;
  const rel = dailyRel(targetDate);
  if (fact.kind === "event" && fact.action === "delete" && await store.readTextIfExists(rel) === null) return { replayed: false };
  let result: { total?: number; replayed: boolean; checkedHabits?: string[] } = { replayed: false };
  await store.updateTextAsync(rel, async (raw, exists) => {
    if (!exists) raw = DAILY_SKELETON;
    const defs = fact.kind !== "event" ? await readHabitDefs(store) : [];
    if (fact.kind === "habit" && !defs.some(def => def.id === fact.name)) throw new FactNotFoundError("Habit does not exist");
    if (fact.kind === "quantity" && fact.mode === "bbdc" && !defs.some(def => def.id === fact.habit)) throw new FactNotFoundError("Habit does not exist");
    if (fact.kind === "quantity" && !(await readQuantityDefs(store)).some(def => def.id === fact.name)) throw new FactNotFoundError("Quantity does not exist");
    const quantityDefinition = fact.kind === "quantity" ? (await readQuantityDefs(store)).find(q => q.id === fact.name) : undefined;
    // The new confirmed takeover owns this quantity in both sync and fallback mode.
    if (fact.kind === "quantity" && fact.mode === "bbdc" && quantityDefinition?.sync) {
      result = { replayed: true }; return raw;
    }
    if (!raw.trim() || (/^---\r?\n/.test(raw) && !/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(raw))) throw new FactDataError("Invalid Daily frontmatter");
    const { data, body } = parseFrontmatter(raw);
    try { validateDailyFacts(data); } catch (error) { throw new FactDataError((error as Error).message); }
    const maps: Record<string, Record<string, unknown>> = {};
    for (const key of ["habits", "habit_notes", "quantities", "workasis_operations"]) {
      if (key === "workasis_operations" && data[key] !== undefined && !record(data[key])) throw new FactDataError(`Invalid ${key} map`);
      maps[key] = editing && data[key] === undefined && key !== "workasis_operations" ? {} : dailyMap(data, key);
    }
    if (Object.values(maps.workasis_operations).some(v => !record(v) || typeof v.payloadHash !== "string")) throw new FactDataError("Invalid operation receipts");
    // events 是数组（元素须为带字符串 id 的 record），不进上面的 maps 循环
    if (data.events !== undefined && (!Array.isArray(data.events) || data.events.some(e => !record(e) || typeof e.id !== "string"))) throw new FactDataError("Invalid events list");
    const current = fact.kind === "quantity" ? (maps.quantities[fact.name] ?? 0) as number : fact.kind === "habit" ? (Object.hasOwn(maps.habits, fact.name) ? maps.habits[fact.name] === true : Object.values(readDailySources(data, fact.name)).some(Boolean)) : undefined;
    const managedHabit = (name: string) => hasDailyEntry(data, "habit_sources", name);
    const hasHabit = (id: string) => hasDailyEntry(data, "habits", id) || managedHabit(id);
    const linkedHabits = fact.kind === "quantity" ? defs.filter(def => !def.archived && def.quantity === fact.name && (!def.deleted || hasHabit(def.id))) : [];
    const receipt = operationId && Object.hasOwn(maps.workasis_operations, operationId) ? maps.workasis_operations[operationId] as Record<string, unknown> : undefined;
    if (receipt) {
      if (receipt.payloadHash !== payloadHash) throw new FactConflictError("Operation payload conflict");
      result = { ...(fact.kind === "quantity" ? { total: current as number } : {}), replayed: true };
      if (fact.kind === "quantity" && (fact.mode === "supplement" || fact.mode === "extra")) result.checkedHabits = (current as number) > 0 ? linkedHabits.map(def => def.id) : [];
      return raw;
    }
    if (fact.kind === "quantity" && fact.mode !== "bbdc") {
      const definition = (await readQuantityDefs(store)).find(q => q.id === fact.name)!;
      if (definition.mode === "sync" && !editing) throw new FactConflictError("Quantity is source-managed; switch to manual mode first");
       if (fact.value < 0 && fact.mode !== "adjust-month" && fact.mode !== "edit-record" && !definition.allowNegative) throw new FactInputError("Negative quantity is not allowed");
      if (fact.progress || fact.mode === "adjust-month") {
        for (const dayRel of await store.listFiles("Daily")) {
          if (dayRel === rel || !/\d{4}-\d{2}-\d{2}\.md$/.test(dayRel)) continue;
          const operations = parseFrontmatter(await store.readFile(dayRel)).data.workasis_operations;
          if (record(operations) && Object.hasOwn(operations, operationId!)) throw new FactConflictError("Operation payload conflict across dates");
        }
        const previous = (await quantityHistory(store, fact.name)).find(r => r.id === operationId);
        if (previous) throw new FactConflictError("Operation payload conflict across dates");
      }
    }
    const habitId = fact.kind === "habit" ? fact.name : fact.kind === "quantity" && fact.mode === "bbdc" ? fact.habit : undefined;
    if (habitId && defs.find(def => def.id === habitId)?.deleted && !hasHabit(habitId)) throw new FactConflictError("Deleted habit cannot create a new dated record");
    if (fact.kind === "quantity" && fact.mode === "bbdc" && defs.find(def => def.id === fact.habit)?.deleted) {
      const prior = record(data.bbdc) && Object.hasOwn(data.bbdc, fact.account) ? data.bbdc[fact.account] : undefined;
      if (!hasDailyEntry(data, "quantities", fact.name) || !record(prior) || prior.habit !== fact.habit || prior.quantity !== fact.name) throw new FactConflictError("Historical source correction requires an existing related quantity record");
    }
    if (fact.kind === "habit" && fact.noteOnly && !hasHabit(fact.name)) throw new FactConflictError("Note correction requires an existing habit record");
    if (fact.kind === "quantity" && "historicalHabitId" in fact && fact.historicalHabitId !== undefined) {
      const def = defs.find(def => def.id === fact.historicalHabitId);
      if (!def || def.quantity !== fact.name || !hasHabit(def.id) || !hasDailyEntry(data, "quantities", fact.name)) throw new FactConflictError("Historical quantity correction requires related existing habit and quantity records");
    }
    if (fact.kind === "habit" && !fact.noteOnly && !fact.done && (!fact.source || fact.source === "manual")) {
      const reason = completionLockReason(completionSources(data, fact.name));
      if (reason) throw new FactConflictError(reason);
    }
     if (fact.kind === "quantity" && !editing && !quantityDefinition?.sync && (fact.mode === "add" || fact.mode === "replace" || fact.mode === "adjust-month")) {
      if (["quantity_manual", "quantity_bbdc"].some(key => hasDailyEntry(data, key, fact.name))) {
        throw new FactConflictError("Quantity is source-managed by the existing ledger; adjust it through its source management, not manual totals");
      }
      if (defs.some(def => def.quantity === fact.name && managedHabit(def.id))) {
        throw new FactConflictError("Linked habit is source-managed; use existing source management");
      }
    }
    if (fact.kind !== "event" && expectedValue !== undefined && current !== expectedValue && !(fact.kind === "habit" && current === fact.done && fact.note === undefined)) throw new FactConflictError("Fact changed; refresh before retrying");
    if (fact.kind === "quantity") {
      if (!editing) Object.assign(data, maps);
      if (fact.mode === "bbdc") {
        mergeBbdc(data, { account: fact.account, habit: fact.habit, quantity: fact.name }, fact.row);
        result = { total: maps.quantities[fact.name] as number, replayed: false };
       } else if (fact.mode === "edit-record") {
         const history = await quantityHistory(store, fact.name);
         const matches = history.filter(r => r.id === fact.recordId);
         if (matches.length !== 1 || matches[0].date !== date) throw new FactConflictError("Record does not belong to this quantity/date or is not unique");
          const previous = matches[0];
          if (previous.source === "task") throw new FactConflictError("Edit the originating task");
         if (previous.effective === false) throw new FactConflictError("Record is inactive");
         const valueChanged = fact.value !== previous.value;
         if (valueChanged && quantityValueLock(data, quantityDefinition!, defs, previous.source)) throw new FactConflictError("Record value is source-managed");
         if (date > dayjs().format("YYYY-MM-DD") && !((previous.kind === "adjustment" || previous.monthly) && date === dayjs(date).endOf("month").format("YYYY-MM-DD") && date.slice(0, 7) <= dayjs().format("YYYY-MM"))) throw new FactInputError("Future facts are not allowed");
         if (valueChanged && fact.value < 0 && previous.kind !== "adjustment" && !quantityDefinition?.allowNegative) throw new FactInputError("Negative quantity is not allowed");
         if (quantityRecordSnapshot(previous) !== fact.expectedSnapshot) throw new FactConflictError("Record changed; refresh before retrying");
         const total = (current as number) + fact.value - previous.value;
         if (!Number.isFinite(total)) throw new FactInputError("Quantity overflow");
         const entries = quantityEntries(data);
         const position = entries.findIndex(r => r.id === previous.id && r.quantity === fact.name);
         const edited = { ...(position < 0 ? previous : entries[position]), value: fact.value, userNote: fact.note ?? "" };
         if (position < 0) entries.push(edited); else entries[position] = edited;
         data.quantity_records = entries;
         if (valueChanged) {
           maps.quantities[fact.name] = total;
           data.quantities = maps.quantities;
           if (hasDailyEntry(data, "quantity_manual", fact.name)) dailyManualRecords(data, fact.name).push({ value: fact.value - previous.value, mode: "extra" });
           if (total > 0 && previous.kind !== "adjustment") {
             for (const def of linkedHabits) maps.habits[def.id] = true;
             if (linkedHabits.length) data.habits = maps.habits;
           }
         }
         result = { total, replayed: false };
       } else {
        const ledger = fact.mode === "supplement" || fact.mode === "extra";
        let delta = fact.value;
        if (fact.mode === "adjust-month") {
          const history = await quantityHistory(store, fact.name);
          const month = effectiveQuantityRecords(history, `${date.slice(0, 7)}-01`, date, dayjs().format("YYYY-MM-DD"));
          const monthTotal = month.reduce((sum, r) => sum + r.value, 0);
          if (monthTotal !== fact.expectedTotal) throw new FactConflictError("Month total changed; refresh before retrying");
          // A monthly correction must not bypass any existing daily source lock.
          for (const day of new Set(month.map(r => r.date))) {
            const prior = parseFrontmatter(await store.readFile(dailyRel(day))).data;
            if (!quantityDefinition?.sync && (["quantity_manual", "quantity_bbdc"].some(key => hasDailyEntry(prior, key, fact.name)) || defs.some(d => d.quantity === fact.name && hasDailyEntry(prior, "habit_sources", d.id)))) throw new FactConflictError("Quantity month is source-managed");
          }
          delta = fact.value - monthTotal;
        }
        const total = (fact.mode === "supplement" || fact.mode === "extra") && quantityDefinition?.sync ? (current as number) + fact.value
          : fact.mode === "supplement" || fact.mode === "extra" ? manualQuantity(data, fact.name, fact.value, fact.mode)
          : fact.mode === "add" || fact.mode === "adjust-month" ? (current as number) + delta : fact.value;
        if (!Number.isFinite(total)) throw new FactInputError("Quantity overflow");
        maps.quantities[fact.name] = total;
        if (fact.progress || fact.mode === "adjust-month") {
          const entries = quantityEntries(data);
          entries.push({ id: operationId!, quantity: fact.name, date, value: delta, note: fact.note ?? "", kind: fact.mode === "adjust-month" ? "adjustment" : "add", source: "manual", payloadHash, createdAt: new Date().toISOString() });
          data.quantity_records = entries;
        }
        if (total > 0 && fact.mode !== "adjust-month") for (const def of linkedHabits) {
          if (ledger) sourceCheck(data, def.id, true, `quantity:${fact.name}`);
          else maps.habits[def.id] = true;
        }
        result = { total, replayed: false, ...(ledger ? { checkedHabits: total > 0 ? linkedHabits.map(def => def.id) : [] } : {}) };
      }
    } else if (fact.kind === "habit") {
      if (fact.remove) {
        // 回撤:存在其他 true 来源,或无来源账本的遗留/手动记录时拒绝
        // (fail closed,不动手动/其他来源的记录)
        const sources = readDailySources(data, fact.name);
        const otherActive = Object.entries(sources).some(([key, value]) => key !== fact.source && value === true);
        const unattributed = Object.keys(sources).length === 0 &&
          (hasDailyEntry(data, "habits", fact.name) || hasDailyEntry(data, "habit_notes", fact.name));
        if (otherActive || unattributed) throw new FactConflictError("Habit has other sources; cannot remove");
        delete maps.habits[fact.name];
        delete maps.habit_notes[fact.name];
        if (record(data.habit_sources)) delete data.habit_sources[fact.name];
      } else if (!fact.noteOnly && (managedHabit(fact.name) || (fact.source && fact.source !== "manual"))) {
        data.habits = maps.habits;
        sourceCheck(data, fact.name, fact.done!, fact.source ?? "manual");
      } else if (!fact.noteOnly) maps.habits[fact.name] = fact.done;
      if (fact.note !== undefined) maps.habit_notes[fact.name] = fact.note;
    } else {
      // 事件（纯手动，不走 source-managed 检查）：按 id 定位；update 原地替换，add 追加，delete 过滤
      const events = (data.events ?? []) as Array<Record<string, unknown>>;
      if (fact.action === "delete") {
        if (data.events !== undefined) data.events = events.filter(e => e.id !== fact.id);
      } else {
        const entry: Record<string, unknown> = { id: fact.id, type: fact.type, title: fact.title, start: fact.start };
        if (fact.end !== undefined) entry.end = fact.end;
        if (fact.people !== undefined) entry.people = fact.people;
        if (fact.note !== undefined) entry.note = fact.note;
        if (fact.goalId !== undefined) entry.goalId = fact.goalId;
        const index = events.findIndex(e => e.id === fact.id);
        if (index >= 0 && events[index].goalId !== undefined) {
          if (fact.goalId !== undefined && fact.goalId !== events[index].goalId) throw new FactConflictError("Event goal owner cannot change");
          entry.goalId = events[index].goalId;
        }
        const next = [...events];
        if (index >= 0) next[index] = entry; else next.push(entry);
        data.events = next;
      }
    }
    if (operationId) maps.workasis_operations[operationId] = { payloadHash };
    if (!editing) Object.assign(data, maps);
    return serializeFrontmatter(data, body);
  }, { checked: true, afterSave: index ? async raw => {
    try { await indexSavedDay(store, index, targetDate, raw); }
    catch { throw new IndexRefreshError({ ...result }); }
  } : undefined });
  // Save the destination and its receipt before removing the source, preserving ownership on retry.
  if (fact.kind === "event" && fact.action !== "delete" && fact.fromDate !== undefined && fact.fromDate !== date) {
    await removeEventEntry(store, fact.fromDate, fact.id, index);
  }
  return result;
}

/**
 * 移动第一阶段：从 fromDate 日记删除同 id 事件条目。
 * 日记不存在/为空/无此条目=容忍跳过（返回 raw 时 checked write 不落盘）；
 * frontmatter 或 events 结构损坏则拒绝写入（fail closed，不覆盖）。
 */
async function removeEventEntry(store: VaultStore, date: string, id: string, index?: string): Promise<void> {
  const rel = dailyRel(date);
  const existing = await store.readTextIfExists(rel);
  if (existing === null || !existing.trim()) return;
  await store.updateText(rel, raw => {
    if (!raw.trim() || (/^---\r?\n/.test(raw) && !/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(raw))) throw new FactDataError("Invalid Daily frontmatter");
    const { data, body } = parseFrontmatter(raw);
    if (data.events === undefined) return raw;
    if (!Array.isArray(data.events) || data.events.some(e => !record(e) || typeof e.id !== "string")) throw new FactDataError("Invalid events list");
    const events = data.events as Array<Record<string, unknown>>;
    if (!events.some(e => e.id === id)) return raw;
    data.events = events.filter(e => e.id !== id);
    return serializeFrontmatter(data, body);
  }, { checked: true, afterSave: index ? async raw => {
    try { await indexSavedDay(store, index, date, raw); }
    catch { throw new IndexRefreshError({ replayed: false }); }
  } : undefined });
}

const rebuilds = new Map<string, Promise<unknown>>();
/** Serialize fact-entrypoint rebuilds, including recovery after a saved write. */
export async function refreshFactIndex(store: VaultStore, dbPath: string): Promise<void> {
  const key = path.resolve(dbPath);
  const run = (rebuilds.get(key) ?? Promise.resolve()).catch(() => {}).then(() => rebuildIndex(store, dbPath));
  rebuilds.set(key, run);
  try { await run; } finally { if (rebuilds.get(key) === run) rebuilds.delete(key); }
}

export function factErrorResponse(error: unknown): Response {
  if (error instanceof IndexRefreshError) {
    return Response.json({ ...error.result, saved: true, refreshFailed: true, error: "Saved, but index refresh failed. Retry the same operation." }, { status: 503 });
  }
  const status = error instanceof FactNotFoundError ? 404 : error instanceof FactInputError ? 400
    : error instanceof FactConflictError || error instanceof VaultConflictError || error instanceof HabitDefinitionConflictError ? 409
    : error instanceof FactDataError || error instanceof FrontmatterError || error instanceof HabitDefinitionError ? 422 : 500;
  return Response.json({ error: error instanceof Error ? error.message : "Fact write failed" }, { status });
}
