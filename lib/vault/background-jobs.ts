import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { peekVaultGeneration } from "../agent/vault-context";
import { appDbPath, vaultPath } from "../env";
import type { Domain } from "../mode";
import { VaultStore } from "./store";

export type VaultJob = {
  kind: "review-draft" | "review-suggestion" | "knowledge";
  target: string;
  version: string;
  domain: Domain;
};

type StoredJob = VaultJob & { id: string; root: string; generation: string; lease: string; attempts: number };
const leaseMs = 30_000;
const runtime = globalThis as typeof globalThis & { workasisVaultJobTimer?: ReturnType<typeof setInterval> };

export function jobContentVersion(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function query<T>(file: string, fn: (db: Database.Database) => T): T {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS vault_background_jobs (
      id TEXT PRIMARY KEY, root TEXT NOT NULL, generation TEXT NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, next_at INTEGER NOT NULL
    )`);
    return fn(db);
  } finally { db.close(); }
}

function scope(file: string, store: VaultStore) {
  return { root: store.rootPath, generation: peekVaultGeneration(file) };
}

function jobId(file: string, store: VaultStore, job: VaultJob) {
  const { root, generation } = scope(file, store);
  return jobContentVersion(JSON.stringify([root, generation, job.kind, job.domain, job.target, job.version]));
}

export function enqueueVaultJob(file: string, store: VaultStore, job: VaultJob, retryFailed = false): string {
  const id = jobId(file, store, job);
  const { root, generation } = scope(file, store);
  query(file, db => {
    db.prepare(`INSERT OR IGNORE INTO vault_background_jobs (id, root, generation, payload, status, next_at)
      VALUES (?, ?, ?, ?, 'queued', ?)`).run(id, root, generation, JSON.stringify(job), Date.now());
    if (retryFailed) db.prepare(`UPDATE vault_background_jobs SET status='queued', attempts=0, next_at=?
      WHERE id=? AND status='failed'`).run(Date.now(), id);
  });
  return id;
}

export function vaultJobStatus(file: string, store: VaultStore, id: string): "queued" | "running" | "done" | "failed" | undefined {
  const { root, generation } = scope(file, store);
  return query(file, db => (db.prepare(`SELECT status FROM vault_background_jobs
    WHERE id=? AND root=? AND generation=?`).get(id, root, generation) as { status: "queued" | "running" | "done" | "failed" } | undefined)?.status);
}

export function reviewJobStatus(file: string, store: VaultStore, job: VaultJob) {
  return vaultJobStatus(file, store, jobId(file, store, job));
}

export function reviewJobPending(file: string, store: VaultStore, job: VaultJob): boolean {
  const status = reviewJobStatus(file, store, job);
  return status === "queued" || status === "running";
}

function claim(file: string, store: VaultStore): StoredJob | undefined {
  const { root, generation } = scope(file, store);
  const now = Date.now();
  const lease = randomUUID();
  const row = query(file, db => db.prepare(`UPDATE vault_background_jobs SET status='running', attempts=attempts+1, lease=?, next_at=?
    WHERE id=(SELECT id FROM vault_background_jobs WHERE root=? AND generation=? AND status IN ('queued','running') AND next_at<=?
    ORDER BY next_at, id LIMIT 1) RETURNING id, payload, attempts`).get(lease, now + leaseMs, root, generation, now) as
    { id: string; payload: string; attempts: number } | undefined);
  if (row) return { ...(JSON.parse(row.payload) as VaultJob), id: row.id, attempts: row.attempts, root, generation, lease };
}

export async function processVaultJob(file = appDbPath()): Promise<void> {
  const store = new VaultStore(vaultPath());
  const job = claim(file, store);
  if (!job) return;
  const current = () => path.resolve(vaultPath()) === job.root && peekVaultGeneration(file) === job.generation &&
    !!query(file, db => db.prepare("SELECT 1 FROM vault_background_jobs WHERE id=? AND lease=? AND status='running'").get(job.id, job.lease));
  const heartbeat = setInterval(() => {
    try {
      query(file, db => db.prepare("UPDATE vault_background_jobs SET next_at=? WHERE id=? AND lease=?").run(Date.now() + leaseMs, job.id, job.lease));
    } catch { /* The next pulse retries; a crashed worker no longer renews its lease. */ }
  }, 10_000);
  heartbeat.unref();
  let failed = false;
  let cancelled = false;
  try {
    cancelled = !current();
    if (!cancelled) {
      if (job.kind === "knowledge") {
        const { ingest } = await import("../work/learning/wiki");
        cancelled = !await ingest(store, job.target, undefined, { expectedVersion: job.version, canCommit: current });
      } else {
        const { runReviewJob } = await import("../review/background");
        await runReviewJob(store, file, job, current);
      }
    }
  } catch {
    failed = true;
  } finally {
    clearInterval(heartbeat);
    const status = cancelled ? "failed" : failed ? job.attempts >= 3 ? "failed" : "queued" : "done";
    query(file, db => db.prepare("UPDATE vault_background_jobs SET status=?, lease=NULL, next_at=? WHERE id=? AND lease=?")
      .run(status, failed ? Date.now() + 30_000 * job.attempts : 0, job.id, job.lease));
  }
}

export function startVaultJobWorker(): void {
  if (runtime.workasisVaultJobTimer) return;
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    void processVaultJob().catch(() => {}).finally(() => { busy = false; });
  };
  runtime.workasisVaultJobTimer = setInterval(tick, 4000);
  runtime.workasisVaultJobTimer.unref();
  tick();
}
