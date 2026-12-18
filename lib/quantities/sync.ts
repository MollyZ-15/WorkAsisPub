import { createHash, randomUUID } from "node:crypto";
import { withMilestones } from "../achievements/milestones";
import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { dailyRel, DAILY_SKELETON } from "../vault/daily";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { dailyMap, validateDailyFacts } from "../vault/daily-schema";
import { FactConflictError, FactInputError, refreshFactIndex } from "../vault/records";
import { goalPeriod, listGoals, readGoal, type Goal } from "../goals/goals";
import { readQuantityProgress } from "../goals/quantity-progress";
import { readHabitDefs } from "../habits/definitions";
import { sourceCheck } from "../bbdc/ledger";
import { readQuantityDefs, upsertQuantityDef, quantitySyncKey, type QuantityDefinition, type QuantitySyncConfig } from "./definitions";
import { quantityEntries, quantityHistory, quantityRecordSnapshot } from "./history";
import { parseMetricSource } from "../goals/metric-source";
import { bbdcService } from "../bbdc/runtime";
import { tryAppDbPath } from "../env";
import { peekVaultGeneration } from "../agent/vault-context";
import { recoverIntegrationBatch } from "../integrations/checked-batch";
import { progressPublication } from "../integrations/progress-readability";

export type SyncSource = "bbdc";
export interface SyncRow { date: string; value: number; reviewed?: number; observedThrough?: string }
export interface SyncInput { source: SyncSource; goalRel: string; start?: string; end?: string; habit?: string }
export interface SyncPreview extends QuantitySyncConfig {
  unit?: string;
  token: string; goalRel: string; quantity: string; before: number; after: number; overlap: number;
  rows: SyncRow[]; fingerprint: string; createdAt: number;
  approvedRecords?: string[];
  completed?: boolean;
}
const PREVIEWS = "Personal/quantity-sync-previews.json";
const RECOVERY = "Personal/quantity-sync-recovery.json";
type Recovery = { quantity: QuantityDefinition; index?: string; files: Array<{ rel: string; before: string; missing?: boolean; after?: string }> };
async function recover(store: VaultStore) {
  const pending: Recovery | null = JSON.parse(await store.readFile(RECOVERY) || "null");
  if (!pending) return;
  try {
    for (const file of pending.files) {
      if (!file.after) continue;
      if (file.missing && await store.readTextIfExists(file.rel) === null) continue;
      await store.updateText(file.rel, raw => {
        if (raw === file.before) return raw;
        if (raw !== file.after) throw new FactConflictError(`Recovery conflict: ${file.rel}`);
        return file.before;
      }, { checked: true });
    }
    await store.updateText("Personal/quantities.json", raw => {
      const doc = JSON.parse(raw);
      const i = doc.quantities.findIndex((q: QuantityDefinition) => q.id === pending.quantity.id);
      if (i < 0) throw new FactConflictError("Recovery quantity missing");
      doc.quantities[i] = pending.quantity;
      return JSON.stringify(doc, null, 2) + "\n";
    }, { checked: true });
    if (pending.index) await refreshFactIndex(store, pending.index);
    await store.updateText(RECOVERY, () => "null", { checked: true });
  } catch (error) { throw new Error(`Sync recovery failed: ${(error as Error).message}`, { cause: error }); }
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Serializes mode transitions and scheduled refreshes; daily writes still use VaultStore's checked queue.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const result = queue.catch(() => {}).then(() => progressPublication.run(true, fn)); queue = result; return result;
}
function validDay(date: string) { try { dailyRel(date); return true; } catch { return false; } }
function owns(goal: Goal, quantity: QuantityDefinition) {
  const metric = parseMetricSource(goal.metric?.source ?? "");
  return !quantity.archived && quantity.goalRel === goal.rel && quantity.goalId === goal.taskbookGoalId && metric.kind === "quantity" && metric.terms.length === 1 && metric.terms[0].name === quantity.id;
}
export async function liveQuantitySyncBindings(store: VaultStore, source: SyncSource) {
  const { goals, parseErrors } = await listGoals(store);
  if (parseErrors.length) throw new FactConflictError("Goal ownership preflight failed");
  const bindings = (await readQuantityDefs(store)).filter(q => q.sync && quantitySyncKey(q.sync) === quantitySyncKey({ source }) && goals.some(g => owns(g, q)));
  if (bindings.length > 1) throw new FactConflictError("Conflicting source bindings");
  return bindings;
}

async function context(store: VaultStore, input: SyncInput) {
  if (input.source !== "bbdc") throw new FactInputError("Invalid source");
  await readQuantityProgress(store, input.goalRel);
  const defs = await readQuantityDefs(store);
  const goal = (await readGoal(store, input.goalRel))!;
  if (goal.status !== "active") throw new FactConflictError("Goal is not active");
  const quantity = defs.find(q => owns(goal, q))!;
  if (!quantity || quantity.archived) throw new FactInputError("Quantity unavailable");
  if ((await liveQuantitySyncBindings(store, input.source)).some(q => q.id !== quantity.id) || quantity.sync && quantitySyncKey(quantity.sync) !== quantitySyncKey(input)) throw new FactConflictError("Source already bound to another goal");
  const period = goalPeriod(goal);
  const start = input.start || quantity.sync?.start || period.start;
  const end = input.end || quantity.sync?.end || period.end;
  if (!validDay(start) || !validDay(end) || start > end || start > dayjs().endOf("month").format("YYYY-MM-DD")) throw new FactInputError("Invalid takeover range");
  if ((await quantityHistory(store, quantity.id)).some(r => r.source === "task" && r.effective !== false))
    throw new FactConflictError("Resolve active task contributions before quantity sync takeover");
  const legacy = input.source === "bbdc" && tryAppDbPath() ? bbdcService().status().binding : null;
  if (legacy && legacy.quantity !== quantity.id) throw new FactConflictError("BBDC binding quantity changed");
  const habit = input.habit || quantity.sync?.habit || legacy?.habit;
  if (legacy && habit !== legacy.habit) throw new FactConflictError("BBDC takeover must inherit the existing habit");
  if (habit && !(await readHabitDefs(store)).some(h => h.id === habit && (h.quantity === quantity.id || legacy?.habit === h.id) && !h.archived && !h.deleted)) throw new FactInputError("Habit must be linked to this goal quantity");
  return { quantity, config: { source: input.source, start, end, ...(habit ? { habit } : {}) } satisfies QuantitySyncConfig };
}

function checkedRows(config: QuantitySyncConfig, rows: SyncRow[]) {
  const today = dayjs().format("YYYY-MM-DD");
  if (!Array.isArray(rows) || rows.some(r => !r || !validDay(r.date) || !Number.isFinite(r.value) || (config.source === "bbdc" && (r.value < 0 || r.date > today || r.reviewed !== undefined && (!Number.isFinite(r.reviewed) || r.reviewed < 0))))) throw new FactInputError("Invalid source rows");
  if (new Set(rows.map(r => r.date)).size !== rows.length) throw new FactInputError("Duplicate source dates");
  if (rows.some(r => r.observedThrough !== undefined && (!validDay(r.observedThrough) || r.observedThrough.slice(0, 7) !== r.date.slice(0, 7) || r.observedThrough > today))) throw new FactInputError("Invalid source observation date");
  const selected = rows.filter(r => r.date >= config.start && r.date <= config.end).sort((a, b) => a.date.localeCompare(b.date));
  if (!selected.length) throw new FactInputError("No source data in takeover range; existing data retained");
  return selected;
}
function covered(config: QuantitySyncConfig, rows: SyncRow[], date: string) {
  return date >= config.start && date <= config.end && rows.some(r => r.date === date);
}
async function fingerprint(store: VaultStore, quantity: QuantityDefinition) {
  return hash([quantity, await quantityHistory(store, quantity.id), await store.readTextIfExists("Personal/taskbook.json"), await readHabitDefs(store), await store.readTextIfExists(quantity.goalRel!)]);
}

export async function previewQuantitySync(store: VaultStore, input: SyncInput, rows: SyncRow[]): Promise<SyncPreview> {
  return serial(async () => {
    await recover(store);
    const { quantity, config } = await context(store, input);
    const selected = checkedRows(config, rows);
    const history = (await quantityHistory(store, quantity.id)).filter(r => r.effective !== false && covered(config, selected, r.date));
    const preview: SyncPreview = { ...config, token: randomUUID(), goalRel: input.goalRel, quantity: quantity.id, rows: selected, before: history.reduce((s, r) => s + r.value, 0), after: selected.reduce((s, r) => s + r.value, 0), overlap: history.length, fingerprint: await fingerprint(store, quantity), createdAt: Date.now() };
    preview.unit = quantity.unit;
    preview.approvedRecords = history.map(quantityRecordSnapshot);
    await store.updateText(PREVIEWS, raw => {
      const prior: SyncPreview[] = raw ? JSON.parse(raw) : [];
      return JSON.stringify([...prior.filter(p => quantitySyncKey(p) !== quantitySyncKey(input) && Date.now() - p.createdAt < 600_000), preview]);
    }, { checked: true });
    return preview;
  });
}

async function project(store: VaultStore, quantity: QuantityDefinition, config: QuantitySyncConfig, rows: SyncRow[], index?: string, approvedRecords: string[] = []) {
  const history = await quantityHistory(store, quantity.id);
  const prefix = `sync:${config.source}:${quantity.id}:`;
  if (history.some(r => r.effective !== false && covered(config, rows, r.date) && !r.id.startsWith(prefix) && !approvedRecords.includes(quantityRecordSnapshot(r)))) throw new FactConflictError("New overlapping facts require preview");
  const dates = new Set([...rows.map(r => r.date), ...history.filter(r => covered(config, rows, r.date)).map(r => r.date)]);
  const pending: Recovery = { quantity, index, files: await Promise.all([...dates].sort().map(async date => { const raw = await store.readTextIfExists(dailyRel(date)); return { rel: dailyRel(date), before: raw ?? DAILY_SKELETON, missing: raw === null }; })) };
  if (hash(await quantityHistory(store, quantity.id)) !== hash(history)) throw new FactConflictError("Facts changed; preview again");
  await store.updateText(RECOVERY, () => JSON.stringify(pending), { checked: true });
  for (const date of [...dates].sort()) {
    const file = pending.files.find(f => f.rel === dailyRel(date))!;
    const transform = async (raw: string, exists: boolean) => {
      const current = (await readQuantityDefs(store)).find(q => q.id === quantity.id);
      if (current?.mode !== "sync" || hash(current.sync) !== hash(config)) throw new FactConflictError("Sync mode changed");
      if (current.unit !== quantity.unit) throw new FactConflictError("Target unit changed; preview again");
      const owner = await readGoal(store, quantity.goalRel!);
      if (!owner || !owns(owner, current)) throw new FactConflictError("Goal owner changed");
      const { data, body } = parseFrontmatter(exists ? raw : DAILY_SKELETON);
      validateDailyFacts(data);
      const entries = quantityEntries(data);
      const totals = dailyMap(data, "quantities");
      const active = entries.filter(r => r.quantity === quantity.id && r.effective !== false);
      const residual = Number(totals[quantity.id] ?? 0) - active.reduce((s, r) => s + r.value, 0);
      const preservedResidual = current.excludedRecordIds?.includes(`legacy:${quantity.id}:${date}`) ? residual : 0;
      if (residual !== 0 && !preservedResidual) entries.push({ id: randomUUID(), quantity: quantity.id, date, value: residual, note: "Historical daily total", kind: "legacy-day", source: "legacy", effective: false });
      const row = rows.find(r => r.date === date);
       const id = `sync:${config.source}:${quantity.id}:${date}`;
      const existing = entries.find(r => r.id === id && r.effective !== false);
      // Keep superseded manual/source versions, but never count them twice.
      for (const entry of entries) if (entry.quantity === quantity.id && entry.effective !== false) {
        entry.effective = false;
        if (entry.id === id && (entry !== existing || existing.value !== row?.value)) entry.id = `${id}:superseded:${randomUUID()}`;
      }
       if (row) {
        if (existing && existing.value === row.value) existing.effective = true;
         else entries.push({ id, quantity: quantity.id, date, value: row.value, note: `BBDC learned ${row.value}, reviewed ${row.reviewed ?? 0}`, ...(existing?.userNote !== undefined ? { userNote: existing.userNote } : {}), kind: "add", source: config.source, effective: true });
      }
      data.quantity_records = entries;
      // A reset excludes the legacy identity, not its source ledger or future same-day facts.
      totals[quantity.id] = preservedResidual + (row?.value ?? 0);
      if (row && config.source === "bbdc") {
        // Preserve the legacy source ledger as an audit trail, not a second additive authority.
        dailyMap(data, "bbdc")[`quantity-sync:${quantity.id}`] = { date, learned: row.value, reviewed: row.reviewed ?? 0, habit: config.habit ?? "", quantity: quantity.id };
        const habits = (await readHabitDefs(store)).filter(h => !h.archived && !h.deleted && (h.quantity === quantity.id || h.id === config.habit));
        for (const habit of habits) sourceCheck(data, habit.id, row.value > 0, "bbdc");
      }
      return serializeFrontmatter(data, body);
    };
    file.after = await transform(file.before, true);
    await store.updateText(RECOVERY, () => JSON.stringify(pending), { checked: true });
    await store.updateTextAsync(file.rel, async (raw, exists) => {
      const owner = await readGoal(store, quantity.goalRel!);
      if (!owner || !owns(owner, quantity)) throw new FactConflictError("Goal owner changed");
      if ((exists ? raw : DAILY_SKELETON) !== file.before) throw new FactConflictError("Daily changed before sync");
      return file.after!;
    }, { checked: true });
  }
  if (index) await refreshFactIndex(store, index);
}

export async function confirmQuantitySync(store: VaultStore, token: string, index?: string) {
  return serial(async () => {
    await recoverIntegrationBatch(store);
    const previews: SyncPreview[] = JSON.parse(await store.readFile(PREVIEWS) || "[]");
    const saved = previews.find(p => p.token === token);
    if (saved?.completed) {
      const current = (await readQuantityDefs(store)).find(q => q.id === saved!.quantity);
      if (!current || current.mode !== "sync" || !current.sync || quantitySyncKey(current.sync) !== quantitySyncKey(saved)) throw new FactConflictError("Binding changed; preview again");
      return current;
    }
    return withMilestones(store, async () => {
    await recover(store);
    const previews: SyncPreview[] = JSON.parse(await store.readFile(PREVIEWS) || "[]");
    const preview = previews.find(p => p.token === token);
    if (!preview || Date.now() - preview.createdAt > 600_000) throw new FactConflictError("Preview expired; preview again");
    const { quantity, config } = await context(store, preview);
    if (quantity.id !== preview.quantity) throw new FactConflictError("Preview owner changed");
    if (await fingerprint(store, quantity) !== preview.fingerprint) throw new FactConflictError("Data changed; preview again");
    await store.updateText(RECOVERY, () => JSON.stringify({ quantity, index, files: [] } satisfies Recovery), { checked: true });
    await upsertQuantityDef(store, { ...quantity, mode: "sync", sync: config });
    // Drain earlier writes by installing the managed-range lock, then check again.
    if (await fingerprint(store, quantity) !== preview.fingerprint) {
      await recover(store);
      throw new FactConflictError("Data changed while confirming; preview again");
    }
    try {
      await project(store, quantity, config, preview.rows, index, preview.approvedRecords);
      await upsertQuantityDef(store, { ...quantity, mode: "sync", sync: { ...config, lastSuccessAt: new Date().toISOString() } });
      await store.updateText(RECOVERY, () => "null", { checked: true });
    } catch (error) {
      try { await recover(store); } catch (rollback) { throw new AggregateError([error, rollback], `Sync rollback failed: ${(rollback as Error).message}`); }
      await upsertQuantityDef(store, { ...quantity, mode: quantity.mode ?? "manual", sync: quantity.sync ? { ...quantity.sync, error: (error as Error).message } : undefined });
      throw error;
    }
    await store.updateText(PREVIEWS, raw => JSON.stringify((JSON.parse(raw) as SyncPreview[]).map(p => p.token === token ? { ...p, completed: true } : p)), { checked: true });
    return (await readQuantityDefs(store)).find(q => q.id === quantity.id)!;
    }, index);
  });
}

export async function fallbackQuantitySync(store: VaultStore, source: SyncSource) {
  return serial(async () => {
    await recover(store);
    const [quantity] = await liveQuantitySyncBindings(store, source);
    if (!quantity) throw new FactInputError("Source not bound");
    return upsertQuantityDef(store, { ...quantity, mode: "manual" });
  });
}

const syncInFlight = new Map<string, Promise<void>>();

export function updateQuantitySync(store: VaultStore, source: SyncSource, load: (config: QuantitySyncConfig) => Promise<SyncRow[]>, index?: string) {
  const appDb = tryAppDbPath();
  const generation = appDb ? peekVaultGeneration(appDb) : "";
  const key = JSON.stringify([store.rootPath, generation, quantitySyncKey({ source })]);
  const running = syncInFlight.get(key);
  if (running) return running;

  const run = sync().finally(() => { syncInFlight.delete(key); });
  syncInFlight.set(key, run);
  return run;

  async function sync() {
    const binding = await serial(async () => {
      await recover(store);
      const [quantity] = await liveQuantitySyncBindings(store, source);
      const goal = quantity?.mode === "sync" && quantity.goalRel ? await readGoal(store, quantity.goalRel) : null;
      if (!goal || !quantity.sync) return;
      return { quantity, config: quantity.sync, goal: JSON.stringify(goal) };
    });
    if (!binding) return;

    const { config } = binding;
    const fetched = await Promise.resolve().then(() => load(config)).then(
      rows => ({ rows }),
      (error: unknown) => ({ error }),
    );

    await serial(async () => {
      if (appDb && peekVaultGeneration(appDb) !== generation) return;
      await recover(store);
      const [quantity] = await liveQuantitySyncBindings(store, source);
      if (!quantity || JSON.stringify(quantity) !== JSON.stringify(binding.quantity)) return;

      await withMilestones(store, async () => {
        const goal = await readGoal(store, quantity.goalRel!);
        if (!goal || JSON.stringify(goal) !== binding.goal) return;
        const current = (await readQuantityDefs(store)).find(q => q.id === quantity.id);
        if (JSON.stringify(current) !== JSON.stringify(quantity)) return;
        try {
          if ("error" in fetched) throw fetched.error;
          await context(store, { ...config, goalRel: quantity.goalRel! });
          const rows = checkedRows(config, fetched.rows);
          await project(store, quantity, config, rows, index);
          await upsertQuantityDef(store, { ...quantity, sync: { ...config, lastSuccessAt: new Date().toISOString(), error: undefined } });
          await store.updateText(RECOVERY, () => "null", { checked: true });
        } catch (error) {
          try { await recover(store); } catch (rollback) { throw new AggregateError([error, rollback], `Sync rollback failed: ${(rollback as Error).message}`); }
          await upsertQuantityDef(store, { ...quantity, sync: { ...config, error: (error as Error).message } });
          throw error;
        }
      }, index);
    });
  }
}

export async function quantitySyncSettings(store: VaultStore, source: SyncSource) {
  return serial(async () => {
  await recover(store);
  const { goals, parseErrors } = await listGoals(store);
  if (parseErrors.length) throw new FactConflictError("Goal ownership preflight failed");
   for (const q of await readQuantityDefs(store)) {
       const owners = goals.filter(g => [g.metric?.source ?? "", ...(g.sources ?? [])].some(s => { const p = parseMetricSource(s); return p.kind === "quantity" && p.terms.some(t => t.name === q.id); }));
       if (owners.length > 1 || owners.length === 1 && (q.goalRel && q.goalRel !== owners[0].rel || q.goalId && q.goalId !== owners[0].taskbookGoalId)) throw new FactConflictError("Conflicting quantity ownership");
   }
   const quantities = await readQuantityDefs(store);
   const binding = (await liveQuantitySyncBindings(store, source))[0] ?? null;
   return { binding,
    history: binding ? (await quantityHistory(store, binding.id)).map(({ payloadHash: _hash, ...record }) => record) : [],
    goals: goals.filter(g => quantities.some(q => owns(g, q))).map(g => ({ rel: g.rel, title: g.title, ...goalPeriod(g), quantity: quantities.find(q => owns(g, q))!.id, eligible: true, reason: undefined as string | undefined })),
    habits: (await readHabitDefs(store)).filter(h => !h.archived && !h.deleted).map(h => ({ id: h.id, name: h.name, quantity: h.quantity })) };
  });
}
