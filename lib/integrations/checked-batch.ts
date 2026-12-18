import path from "node:path";
import type { VaultStore } from "../vault/store";
import { FactConflictError } from "../vault/records";

export interface CheckedChange { rel: string; before: string | null; after: string }
interface Intent { version: 1; operationId: string; changes: CheckedChange[] }
const RECOVERY = "Personal/integration-progress-recovery.json";
const queues = new Map<string, Promise<unknown>>();
function serial<T>(store: VaultStore, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(store.rootPath) ?? Promise.resolve()).catch(() => {}).then(() => store.withWriteLease(job));
  queues.set(store.rootPath, next);
  void next.finally(() => { if (queues.get(store.rootPath) === next) queues.delete(store.rootPath); }).catch(() => {});
  return next;
}
function validate(intent: Intent) {
  if (!intent || intent.version !== 1 || typeof intent.operationId !== "string" || !intent.operationId || !Array.isArray(intent.changes)) throw new FactConflictError("Invalid integration recovery intent");
  const seen = new Set<string>();
  for (const c of intent.changes) {
    if (!c || typeof c.rel !== "string" || !c.rel || path.isAbsolute(c.rel) || c.rel.includes("\\") || c.rel.split("/").some(p => !p || p === "." || p === "..") || c.rel === RECOVERY || seen.has(c.rel) || (c.before !== null && typeof c.before !== "string") || typeof c.after !== "string") throw new FactConflictError("Invalid integration recovery change");
    seen.add(c.rel);
  }
}
async function readIntent(store: VaultStore): Promise<Intent | null> {
  const raw = await store.readTextIfExists(RECOVERY);
  if (raw === null || raw === "null") return null;
  const intent = JSON.parse(raw) as Intent;
  validate(intent);
  return intent;
}
async function apply(store: VaultStore, intent: Intent) {
  // Check the whole batch before rolling forward, including already published files.
  for (const c of intent.changes) {
    const current = await store.readTextIfExists(c.rel);
    if (current !== c.before && current !== c.after) throw new FactConflictError(`Integration recovery conflict: ${c.rel}`);
  }
  for (const c of intent.changes) await store.updateText(c.rel, (raw, exists) => {
    const current = exists ? raw : null;
    if (current === c.after) return raw;
    if (current !== c.before) throw new FactConflictError(`Integration recovery conflict: ${c.rel}`);
    return c.after;
  }, { checked: true, backup: true });
  await store.updateText(RECOVERY, () => "null", { checked: true, expectedText: JSON.stringify(intent) });
}
export async function recoverIntegrationBatch(store: VaultStore): Promise<void> {
  return serial(store, async () => { const intent = await readIntent(store); if (intent) await apply(store, intent); });
}
export async function publishIntegrationBatch(store: VaultStore, changes: CheckedChange[], operationId: string): Promise<void> {
  return serial(store, async () => {
    const intent: Intent = { version: 1, operationId, changes };
    validate(intent);
    const pending = await readIntent(store);
    if (pending) await apply(store, pending);
    if ((await Promise.all(changes.map(c => store.readTextIfExists(c.rel)))).every((raw, i) => raw === changes[i].after)) return;
    for (const c of changes) if (await store.readTextIfExists(c.rel) !== c.before) throw new FactConflictError(`Integration publication conflict: ${c.rel}`);
    await store.updateText(RECOVERY, () => JSON.stringify(intent), { checked: true });
    await apply(store, intent);
  });
}
export async function assertIntegrationBatchReadable(store: VaultStore, rels: string[]): Promise<void> {
  const intent = await readIntent(store);
  if (intent?.changes.some(c => rels.includes(c.rel))) throw new FactConflictError("Integration publication pending recovery");
}
