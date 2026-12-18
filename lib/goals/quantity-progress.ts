import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { dailyRel } from "../vault/daily";
import { FactInputError, FactNotFoundError, FactConflictError, IndexRefreshError } from "../vault/records";
import { applyFact } from "../vault/intake";
import { readQuantityDefs, upsertQuantityDef } from "../quantities/definitions";
import { effectiveQuantityRecords, quantityHistory, quantityRecordSnapshot, quantityValueLock } from "../quantities/history";
import { parseFrontmatter } from "../vault/frontmatter";
import { readHabitDefs } from "../habits/definitions";
import { goalPeriod, listGoals, readGoal } from "./goals";
import { parseMetricSource } from "./metric-source";

async function ownedQuantity(store: VaultStore, rel: string) {
  if (typeof rel !== "string" || !/^Personal\/Goals\/\d{4}\/[^/\\]+\.md$/.test(rel)) throw new FactInputError("Invalid goalRel");
  const goal = await readGoal(store, rel);
  if (!goal) throw new FactNotFoundError("Goal does not exist");
  const source = parseMetricSource(goal.metric?.source ?? "");
  if (source.kind !== "quantity" || source.terms.length !== 1) throw new FactInputError("Goal requires a single quantity");
  const quantity = (await readQuantityDefs(store)).find(q => q.id === source.terms[0].name);
  if (!quantity) throw new FactNotFoundError("Quantity does not exist");
  const { goals, parseErrors } = await listGoals(store);
  if (parseErrors.length || quantity.goalId && quantity.goalId !== goal.taskbookGoalId || quantity.goalRel && quantity.goalRel !== rel || goals.some(other => other.rel !== rel && [other.metric?.source ?? "", ...(other.sources ?? [])].some(s => {
    const parsed = parseMetricSource(s); return parsed.kind === "quantity" && parsed.terms.some(t => t.name === quantity.id);
  }))) throw new FactConflictError("Conflicting quantity ownership; migration stopped");
  if (!quantity.goalRel) await upsertQuantityDef(store, { ...quantity, goalRel: rel });
  return { goal, quantity };
}

export async function readQuantityProgress(store: VaultStore, goalRel: string, limit?: number, today = dayjs().format("YYYY-MM-DD")) {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 10000)) throw new FactInputError("Invalid limit");
  const { goal, quantity } = await ownedQuantity(store, goalRel);
  const { start, end } = goalPeriod(goal);
  const history = await quantityHistory(store, quantity.id);
  // Task facts follow their actual completion dates, not the goal's planning window.
  const records = [
    ...effectiveQuantityRecords(history.filter(r => r.source !== "task"), start, end, today),
    ...history.filter(r => r.source === "task" && r.effective !== false && r.date <= today),
  ].sort((a, b) => b.date.localeCompare(a.date) || (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
  const page = limit ? records.slice(0, limit) : records;
  const habits = await readHabitDefs(store);
  const occurrences = new Map<string, number>();
  for (const record of history) occurrences.set(record.id, (occurrences.get(record.id) ?? 0) + 1);
  const days = new Map<string, Record<string, unknown>>();
  for (const r of page) {
    if (r.source === "task") continue;
    let data = days.get(r.date);
    if (!data) {
      data = parseFrontmatter(await store.readFile(dailyRel(r.date))).data;
      days.set(r.date, data);
    }
    const reason = quantityValueLock(data, quantity, habits, r.source);
    r.canEditNote = occurrences.get(r.id) === 1;
    r.canEditValue = !reason && r.canEditNote;
    r.editable = r.canEditValue;
    r.blockedReason = !r.canEditNote ? "记录标识重复，无法编辑" : reason;
    r.snapshot = quantityRecordSnapshot(r);
  }
  const monthTotals: Record<string, number> = {};
  for (const r of effectiveQuantityRecords(history, "0000-01-01", "9999-12-31", today)) monthTotals[r.date.slice(0, 7)] = (monthTotals[r.date.slice(0, 7)] ?? 0) + r.value;
  return { records: page.map(({ payloadHash: _hash, ...r }) => r), total: records.reduce((sum, r) => sum + r.value, 0), monthTotals, unit: quantity.unit ?? "", allowNegative: quantity.allowNegative ?? false, mode: quantity.mode ?? "manual", sync: quantity.sync ?? null };
}

export interface QuantityProgressInput {
  goalRel: string; date: string; value: number; mode: "add" | "adjust-month" | "edit-record";
  recordId?: string; expectedSnapshot?: string;
  note?: string; operationId: string; expectedTotal?: number;
}

export async function writeQuantityProgress(store: VaultStore, input: QuantityProgressInput, index?: string) {
  if (!input || !["add", "adjust-month", "edit-record"].includes(input.mode) || typeof input.operationId !== "string" || !input.operationId.trim()) throw new FactInputError("Invalid quantity progress operation");
  const { quantity } = await ownedQuantity(store, input.goalRel);
  let date = input.date;
  if (input.mode === "adjust-month") {
    if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(date)) throw new FactInputError("Adjustment date must be YYYY-MM");
    date = dayjs(`${date}-01`).endOf("month").format("YYYY-MM-DD");
  }
  try { dailyRel(date); } catch { throw new FactInputError("Invalid date"); }
  const result = await applyFact(store, index, { date, operationId: input.operationId, kind: "quantity", id: quantity.id, mode: input.mode, value: input.value, note: input.note, progress: true, expectedTotal: input.expectedTotal, ...(input.mode === "edit-record" ? { recordId: input.recordId, expectedSnapshot: input.expectedSnapshot } : {}) });
  try { return { ...await readQuantityProgress(store, input.goalRel), replayed: result.replayed }; }
  catch { throw new IndexRefreshError(result); }
}
