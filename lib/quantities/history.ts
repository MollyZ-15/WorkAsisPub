import type { VaultStore } from "../vault/store";
import { readDailyFrontmatter, type DailyFrontmatterSnapshot } from "../vault/daily-snapshot";
import { validateDailyFacts, hasDailyEntry, readDailySources } from "../vault/daily-schema";
import { readQuantityDefs, type QuantityDefinition } from "./definitions";
import type { HabitDefinition } from "../habits/definitions";
import { taskContributions } from "../taskbook/contributions";
import { assertQuantityReadable } from "../integrations/progress-readability";
import { FactConflictError } from "../vault/records";

export interface QuantityRecord {
  id: string; date: string; value: number; note: string;
  kind: "add" | "adjustment" | "legacy-day";
  source: string;
  quantity: string;
  payloadHash?: string;
  createdAt?: string;
  effective?: boolean;
  monthly?: boolean;
  observedThrough?: string;
  editable?: boolean;
  canEditValue?: boolean;
  canEditNote?: boolean;
  userNote?: string;
  blockedReason?: string;
  snapshot?: string;
}

export function quantityValueLock(data: Record<string, unknown>, quantity: QuantityDefinition, habits: HabitDefinition[], source: string): string | undefined {
  if (quantity.mode === "sync") return "同步模式：数量只读，备注可编辑";
  if (source === "bbdc" || hasDailyEntry(data, "quantity_bbdc", quantity.id)) return "不背单词同步数量只读，备注可编辑";
  if (!["manual", "legacy", "ai"].includes(source)) return "未确认的记录来源：数量只读，备注可编辑";
  if (habits.some(h => h.quantity === quantity.id && Object.entries(readDailySources(data, h.id)).some(([key, active]) => active && !["manual", "ai", `quantity:${quantity.id}`].includes(key)))) return "关联习惯存在外部来源：数量只读，备注可编辑";
}

export function quantityRecordSnapshot(r: QuantityRecord): string {
  return JSON.stringify([r.id, r.quantity, r.date, r.value, r.note, r.kind, r.source, r.effective, r.monthly, r.createdAt, r.userNote, r.observedThrough]);
}

export function quantityEntries(data: Record<string, unknown>): QuantityRecord[] {
  if (data.quantity_records === undefined) return [];
  if (Array.isArray(data.quantity_records) && data.quantity_records.some(r => r?.userNote !== undefined && typeof r.userNote !== "string")) throw new Error("Invalid quantity user note");
  if (!Array.isArray(data.quantity_records) || data.quantity_records.some(r => !r || typeof r.id !== "string" || typeof r.quantity !== "string" || typeof r.date !== "string" || typeof r.value !== "number" || !Number.isFinite(r.value) || typeof r.note !== "string" || typeof r.source !== "string" || !["add", "adjustment", "legacy-day"].includes(r.kind))) throw new Error("Invalid quantity records");
  return data.quantity_records;
}

/** Daily totals predating the ledger remain an explicitly labelled aggregate. */
export async function quantityHistory(store: VaultStore, quantity: string, snapshot?: DailyFrontmatterSnapshot): Promise<QuantityRecord[]> {
  await assertQuantityReadable(store, quantity);
  const excluded = new Set((await readQuantityDefs(store)).find(q => q.id === quantity)?.excludedRecordIds);
  const out: QuantityRecord[] = [];
  for (const day of snapshot ?? await readDailyFrontmatter(store)) {
    if ("error" in day) throw day.error;
    const { date, data } = day;
    validateDailyFacts(data);
    const entries = quantityEntries(data).filter(r => r.quantity === quantity);
    const total = (data.quantities as Record<string, number> | undefined)?.[quantity];
    const residual = (total ?? 0) - entries.filter(r => r.effective !== false).reduce((sum, r) => sum + r.value, 0);
    if (total !== undefined && (residual !== 0 || entries.length === 0)) out.push({ id: `legacy:${quantity}:${date}`, quantity, date, value: residual, note: "历史日汇总", kind: "legacy-day", source: "legacy" });
    out.push(...entries.map(r => ({ ...r, note: r.userNote ?? r.note })));
  }
  for (const task of await taskContributions(store)) {
    if (task.source === `quantity:${quantity}`) out.push({ ...task, quantity, kind: "add", source: "task", canEditValue: false, canEditNote: false, editable: false, blockedReason: "Edit the originating task" });
  }
  // Filter after residual reconstruction: excluded ledger entries still explain raw totals.
  return out.filter(r => !excluded.has(r.id)).reverse().sort((a, b) => b.date.localeCompare(a.date) || (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
}

export function effectiveQuantityRecords(records: QuantityRecord[], start: string, end: string, today: string): QuantityRecord[] {
  return records.filter(r => r.effective !== false && r.date >= start && r.date <= end && (r.date <= today || (r.kind === "adjustment" || r.monthly) && r.date.slice(0, 7) <= today.slice(0, 7)));
}

/** Administrative reset of an owned manual ledger; never edits historical facts or awards. */
export async function resetQuantityHistory(store: VaultStore, quantity: string, expectedSnapshots: string[]) {
  const definition = (await readQuantityDefs(store)).find(q => q.id === quantity);
  if (!definition?.goalRel || !definition.goalId || definition.archived) throw new FactConflictError("Owned active quantity required");
  const { readQuantityProgress } = await import("../goals/quantity-progress");
  await readQuantityProgress(store, definition.goalRel);
  await store.updateTextAsync("Personal/quantities.json", async raw => {
    const doc = JSON.parse(raw);
    const current: QuantityDefinition = doc.quantities.find((q: QuantityDefinition) => q.id === quantity);
    if (JSON.stringify(current) !== JSON.stringify(definition)) throw new FactConflictError("Quantity changed before reset");
    if (current.sync || current.mode === "sync") throw new FactConflictError("Remove sync binding before reset");
    const records = await quantityHistory(store, quantity);
    if (records.some(r => r.source === "task" || r.source === "bbdc")) throw new FactConflictError("Resolve source-managed contributions before reset");
    if (JSON.stringify(records.map(quantityRecordSnapshot).sort()) !== JSON.stringify([...expectedSnapshots].sort())) throw new FactConflictError("History changed before reset");
    current.excludedRecordIds = [...new Set([...(current.excludedRecordIds ?? []), ...records.map(r => r.id)])];
    return JSON.stringify(doc, null, 2) + "\n";
  }, { checked: true });
}
