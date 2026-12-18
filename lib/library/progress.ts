import { createHash, randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import dayjs from "dayjs";
import type { VaultStore } from "../vault/store";
import { parseFrontmatter, serializeFrontmatter } from "../vault/frontmatter";
import { FactConflictError } from "../vault/records";
import { LIBRARY_ROOT, isSyncConflictCopy, parseBook } from "./library";
import { publishIntegrationBatch, recoverIntegrationBatch, assertIntegrationBatchReadable, type CheckedChange } from "../integrations/checked-batch";
import { integrationGoalCandidates, prepareGoalMigration } from "../integrations/goal-selection";
import { goalPeriod, readGoal } from "../goals/goals";
import { isEntityId } from "../identity";
import { withMilestones } from "../achievements/milestones";

export interface LibraryFact { bookId: string; rel: string; title: string; date: string; fingerprint: string }
export interface LibrarySkip { rel: string; reason: "undated" | "invalid-date" | "future" | "pending" | "not-done" | "outside-period" }
export interface LibrarySnapshot {
  facts: LibraryFact[]; skipped: LibrarySkip[]; fingerprint: string;
  identities: CheckedChange[]; files: Array<{ rel: string; raw: string }>;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export async function readLibrarySnapshot(store: VaultStore, today: string): Promise<LibrarySnapshot> {
  if (!(await stat(path.join(store.rootPath, LIBRARY_ROOT))).isDirectory()) throw new FactConflictError("Library unavailable");
  const inventory = async () => (await store.listDir(LIBRARY_ROOT)).filter(n => n.endsWith(".md") && !isSyncConflictCopy(n)).sort();
  const names = await inventory(), files: LibrarySnapshot["files"] = [], facts: LibraryFact[] = [], skipped: LibrarySkip[] = [], identities: CheckedChange[] = [];
  const ids = new Set<string>(), remoteIds = new Set<string>();
  for (const name of names) {
    const rel = `${LIBRARY_ROOT}/${name}`, raw = await store.readTextIfExists(rel);
    if (raw === null) throw new FactConflictError("Library source changed");
    const { data, body } = parseFrontmatter(raw), book = parseBook(rel, raw);
    if (data.workasisBookId !== undefined && (typeof data.workasisBookId !== "string" || !uuid.test(data.workasisBookId))) throw new FactConflictError("Invalid book identity");
    const bookId = typeof data.workasisBookId === "string" ? data.workasisBookId : randomUUID();
    if (ids.has(bookId) || book.wereadBookId && remoteIds.has(book.wereadBookId)) throw new FactConflictError("Duplicate book identity");
    ids.add(bookId); if (book.wereadBookId) remoteIds.add(book.wereadBookId);
    files.push({ rel, raw });
    if (!data.workasisBookId) identities.push({ rel, before: raw, after: serializeFrontmatter({ ...data, workasisBookId: bookId }, body) });
    const reason = book.wereadPending ? "pending" : book.status !== "done" ? "not-done" : data.finished === undefined ? "undated" : !validDate(data.finished) ? "invalid-date" : data.finished > today ? "future" : undefined;
    if (reason) skipped.push({ rel, reason });
    else facts.push({ bookId, rel, title: book.title, date: data.finished as string, fingerprint: hash(raw) });
  }
  if (hash(await inventory()) !== hash(names)) throw new FactConflictError("Library inventory changed");
  for (const file of files) if (await store.readTextIfExists(file.rel) !== file.raw) throw new FactConflictError("Library source changed");
  return { facts, skipped, identities, files, fingerprint: hash(files) };
}

export interface LibraryBinding {
  goalRel: string; goalId: string; start: string; end: string;
  mode: "sync" | "paused"; lastSuccessAt?: string; error?: string;
}
export interface LibraryProgressRecord extends LibraryFact {
  id: string; value: 1; effective: boolean;
  revisions: Array<{ date: string; title: string; effective: boolean }>;
}
export interface LibraryProgressState {
  version: 1; binding: LibraryBinding | null; records: LibraryProgressRecord[];
  skipped: LibrarySkip[]; pending: number; error?: string; completedToken?: string;
}
export interface LibraryPreview {
  token: string; createdAt: number; fingerprint: string; goalRel: string;
  before: number; after: number; additions: LibraryProgressRecord[];
  updates: LibraryProgressRecord[]; retirements: LibraryProgressRecord[];
  skipped: LibrarySkip[]; changes: CheckedChange[]; start: string; end: string;
  beforeSource: string; afterSource: string;
}
const STATE = "Personal/library-progress.json", PREVIEWS = "Personal/library-progress-previews.json";
const queues = new Map<string, Promise<unknown>>();
function serial<T>(store: VaultStore, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(store.rootPath) ?? Promise.resolve()).catch(() => {}).then(() => store.withWriteLease(job));
  queues.set(store.rootPath, next);
  void next.finally(() => { if (queues.get(store.rootPath) === next) queues.delete(store.rootPath); }).catch(() => {});
  return next;
}
export async function readLibraryProgress(store: VaultStore): Promise<LibraryProgressState> {
  await assertIntegrationBatchReadable(store, [STATE]);
  const raw = await store.readTextIfExists(STATE);
  if (raw === null) return { version: 1, binding: null, records: [], skipped: [], pending: 0 };
  const s: LibraryProgressState = JSON.parse(raw);
  if (!s || s.version !== 1 || !Array.isArray(s.records) || !Array.isArray(s.skipped) || !Number.isInteger(s.pending) || s.pending < 0) throw new FactConflictError("Invalid Library progress state");
  const b = s.binding;
  if (b !== null && (!b || !isEntityId(b.goalId, "g") || !/^Personal\/Goals\/\d{4}\/[^/\\]+\.md$/.test(b.goalRel) || !validDate(b.start) || !validDate(b.end) || b.start > b.end || !["sync", "paused"].includes(b.mode))) throw new FactConflictError("Invalid Library binding");
  const ids = new Set<string>();
  for (const r of s.records) {
    if (!b || !r || !uuid.test(r.bookId) || r.id !== `library:${b.goalId}:${r.bookId}` || ids.has(r.id) || !validDate(r.date) || r.value !== 1 || typeof r.effective !== "boolean" || typeof r.title !== "string" || typeof r.rel !== "string" || !r.rel.startsWith(`${LIBRARY_ROOT}/`) || typeof r.fingerprint !== "string" || !Array.isArray(r.revisions)) throw new FactConflictError("Invalid Library completion record");
    ids.add(r.id);
    if (r.revisions.some(v => !v || !validDate(v.date) || typeof v.title !== "string" || typeof v.effective !== "boolean")) throw new FactConflictError("Invalid Library revision");
  }
  if (s.skipped.some(v => !v || typeof v.rel !== "string" || !["undated", "invalid-date", "future", "pending", "not-done", "outside-period"].includes(v.reason))) throw new FactConflictError("Invalid Library diagnostics");
  return s;
}
async function fingerprint(store: VaultStore, goalRel: string, snapshot: LibrarySnapshot) {
  return hash([store.rootPath, snapshot.fingerprint, await store.readTextIfExists(goalRel), await store.readTextIfExists(STATE), await store.readTextIfExists("Personal/quantities.json"), await store.readTextIfExists("Personal/taskbook.json")]);
}
async function checkOwner(store: VaultStore, binding: LibraryBinding, allowPeriodChange = false) {
  const goal = await readGoal(store, binding.goalRel);
  if (!goal || goal.taskbookGoalId !== binding.goalId || goal.libraryProgressBinding !== binding.goalId || goal.metric?.source !== "library" || goal.status !== "active") throw new FactConflictError("Managed Library ownership unavailable; records retained");
  const period = goalPeriod(goal);
  if (!allowPeriodChange && (period.start !== binding.start || period.end !== binding.end)) throw new FactConflictError("Goal period changed; preview required");
  return goal;
}
function proposed(state: LibraryProgressState, binding: LibraryBinding, snapshot: LibrarySnapshot, confirmed: boolean) {
  const additions: LibraryProgressRecord[] = [], updates: LibraryProgressRecord[] = [], retirements: LibraryProgressRecord[] = [];
  const skipped = [...snapshot.skipped];
  const eligible = snapshot.facts.filter(f => {
    if (f.date >= binding.start && f.date <= binding.end) return true;
    skipped.push({ rel: f.rel, reason: "outside-period" }); return false;
  });
  const records = state.records.map(previous => {
    const fact = eligible.find(f => f.bookId === previous.bookId);
    // Incomplete imports have no authority to correct or retire a known completion.
    if (snapshot.skipped.some(s => s.reason === "pending" && snapshot.files.some(f => f.rel === s.rel && parseFrontmatter(f.raw).data.workasisBookId === previous.bookId))) return previous;
    const changed = fact ? fact.date !== previous.date || !previous.effective : previous.effective;
    if (changed) {
      const next: LibraryProgressRecord = { ...previous, ...(fact ?? {}), effective: !!fact, revisions: [...previous.revisions, { date: previous.date, title: previous.title, effective: previous.effective }] };
      (fact ? updates : retirements).push(next);
      return confirmed ? next : previous;
    }
    return fact && (fact.title !== previous.title || fact.rel !== previous.rel || fact.fingerprint !== previous.fingerprint) ? { ...previous, ...fact } : previous;
  });
  for (const fact of eligible) if (!records.some(r => r.bookId === fact.bookId)) {
    const record: LibraryProgressRecord = { ...fact, id: `library:${binding.goalId}:${fact.bookId}`, value: 1, effective: true, revisions: [] };
    records.push(record); additions.push(record);
  }
  return { records, additions, updates, retirements, skipped, pending: confirmed ? 0 : updates.length + retirements.length };
}
export async function previewLibraryProgress(store: VaultStore, goalRel: string, today = dayjs().format("YYYY-MM-DD")): Promise<LibraryPreview> {
  return serial(store, async () => {
    await recoverIntegrationBatch(store);
    const state = await readLibraryProgress(store);
    if (!state.binding && (await readGoal(store, goalRel))?.libraryProgressBinding) throw new FactConflictError("Managed Library ledger missing; restore existing records before binding");
    if (state.binding) {
      if (state.binding.goalRel !== goalRel) throw new FactConflictError("Library rebinding is not supported");
      await checkOwner(store, state.binding, true);
    }
    const migration = await prepareGoalMigration(store, "library", goalRel);
    const goal = (await readGoal(store, goalRel))!, period = goalPeriod(goal);
    const binding: LibraryBinding = { goalRel, goalId: migration.goalId, ...period, mode: "sync", lastSuccessAt: new Date().toISOString() };
    const snapshot = await readLibrarySnapshot(store, today), diff = proposed(state, binding, snapshot, true);
    const token = randomUUID();
    const next: LibraryProgressState = { version: 1, binding, records: diff.records, skipped: diff.skipped, pending: 0, completedToken: token };
    const changes = [...snapshot.identities, { rel: STATE, before: await store.readTextIfExists(STATE), after: JSON.stringify(next) }, ...migration.changes];
    const before = state.binding ? state.records.filter(r => r.effective).length : snapshot.files.filter(f => {
      const b = parseBook(f.rel, f.raw); return b.status === "done" && (!b.finished || b.finished >= period.start && b.finished <= period.end);
    }).length;
    const preview: LibraryPreview = { token, createdAt: Date.now(), fingerprint: await fingerprint(store, goalRel, snapshot), goalRel, before, after: diff.records.filter(r => r.effective).length, additions: diff.additions, updates: diff.updates, retirements: diff.retirements, skipped: diff.skipped, changes, ...period, beforeSource: migration.beforeSource, afterSource: migration.afterSource };
    await store.updateText(PREVIEWS, () => JSON.stringify(preview), { checked: true });
    return preview;
  });
}
export async function confirmLibraryProgress(store: VaultStore, token: string, today = dayjs().format("YYYY-MM-DD")): Promise<LibraryProgressState> {
  return serial(store, async () => {
    await recoverIntegrationBatch(store);
    const state = await readLibraryProgress(store);
    if (state.completedToken === token) return state;
    const raw = await store.readTextIfExists(PREVIEWS), preview: LibraryPreview | null = raw ? JSON.parse(raw) : null;
    if (!preview || preview.token !== token || Date.now() - preview.createdAt > 600_000) throw new FactConflictError("Preview expired; preview again");
    const snapshot = await readLibrarySnapshot(store, today);
    if (await fingerprint(store, preview.goalRel, snapshot) !== preview.fingerprint) throw new FactConflictError("Source or goal changed; preview again");
    await prepareGoalMigration(store, "library", preview.goalRel);
    // First binding changes authority, so establish its milestone baseline after publication.
    // Subsequent corrections observe the existing managed ledger before publishing.
    if (state.binding && state.binding.start === preview.start && state.binding.end === preview.end) await withMilestones(store, async () => {
      if (await fingerprint(store, preview.goalRel, await readLibrarySnapshot(store, today)) !== preview.fingerprint) throw new FactConflictError("Source changed before publication");
      await publishIntegrationBatch(store, preview.changes, token);
    });
    else { await publishIntegrationBatch(store, preview.changes, token); await withMilestones(store, async () => {}, undefined, true); }
    return readLibraryProgress(store);
  });
}
export async function reconcileLibraryProgress(store: VaultStore, today = dayjs().format("YYYY-MM-DD")): Promise<LibraryProgressState> {
  return serial(store, async () => {
    await recoverIntegrationBatch(store);
    const state = await readLibraryProgress(store);
    if (!state.binding || state.binding.mode === "paused") return state;
    const before = await store.readTextIfExists(STATE);
    try {
      await checkOwner(store, state.binding);
      const candidate = (await integrationGoalCandidates(store, "library")).find(g => g.rel === state.binding!.goalRel);
      if (!candidate?.eligible) throw new FactConflictError(candidate?.reason ?? "Goal unavailable");
      const snapshot = await readLibrarySnapshot(store, today), sourceFingerprint = await fingerprint(store, state.binding.goalRel, snapshot);
      const diff = proposed(state, state.binding, snapshot, false);
      const next: LibraryProgressState = { ...state, records: diff.records, skipped: diff.skipped, pending: diff.pending, error: undefined, binding: { ...state.binding, error: undefined, lastSuccessAt: new Date().toISOString() } };
      if (await fingerprint(store, state.binding.goalRel, await readLibrarySnapshot(store, today)) !== sourceFingerprint) throw new FactConflictError("Source changed during reconciliation");
      const effective = (records: LibraryProgressRecord[]) => records.filter(r => r.effective).map(r => [r.id, r.date]);
      const changedProgress = hash(effective(state.records)) !== hash(effective(next.records));
      await withMilestones(store, async () => {
        await checkOwner(store, state.binding!);
        if (await fingerprint(store, state.binding!.goalRel, await readLibrarySnapshot(store, today)) !== sourceFingerprint) throw new FactConflictError("Source changed before publication");
        // A heartbeat still updates the settings UI, but has no ledger change to recover.
        const after = JSON.stringify(next);
        const heartbeat = { ...state, binding: { ...state.binding, lastSuccessAt: next.binding!.lastSuccessAt } };
        if (!snapshot.identities.length && JSON.stringify(heartbeat) === after && before === JSON.stringify(state)) {
          await store.updateText(STATE, () => after, { checked: true, expectedText: before });
        } else {
          await publishIntegrationBatch(store, [...snapshot.identities, { rel: STATE, before, after }], randomUUID());
        }
      }, undefined, false, undefined, () => changedProgress);
      return next;
    } catch (error) {
      // A published batch may have succeeded before a downstream milestone failed.
      // Never roll the ledger back over that successful publication.
      if (await store.readTextIfExists(STATE) === before) await store.updateText(STATE, () => JSON.stringify({ ...state, error: error instanceof Error ? error.message : "Library reconciliation failed" }), { checked: true, expectedText: before });
      throw error;
    }
  });
}
export async function pauseLibraryProgress(store: VaultStore): Promise<LibraryProgressState> {
  return serial(store, async () => {
    await recoverIntegrationBatch(store);
    const state = await readLibraryProgress(store), before = await store.readTextIfExists(STATE);
    if (state.binding) state.binding.mode = "paused";
    await store.updateText(STATE, () => JSON.stringify(state), { checked: true, expectedText: before });
    return state;
  });
}
export async function libraryProgressSettings(store: VaultStore) {
  return serial(store, async () => {
    // Finish only an already-published intent; loading settings must not reconcile new facts.
    await recoverIntegrationBatch(store);
    const state = await readLibraryProgress(store);
    if (state.binding) {
      try { await checkOwner(store, state.binding); }
      catch (error) { state.error = error instanceof Error ? error.message : "Library ownership conflict"; }
    }
    return { state, goals: await integrationGoalCandidates(store, "library") };
  });
}
