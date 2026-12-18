import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enqueueVaultJob, jobContentVersion, processVaultJob, vaultJobStatus, type VaultJob } from "@/lib/vault/background-jobs";
import { VaultStore } from "@/lib/vault/store";

const { ingest } = vi.hoisted(() => ({ ingest: vi.fn() }));
vi.mock("@/lib/work/learning/wiki", () => ({ ingest }));

let root: string;
let dbFile: string;
let store: VaultStore;
const job: VaultJob = {
  kind: "knowledge",
  target: "Work/raw/capture.md",
  domain: "work",
  version: jobContentVersion("captured"),
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "workasis-vault-jobs-"));
  dbFile = path.join(root, "app.db");
  vi.stubEnv("APP_DB_PATH", dbFile);
  vi.stubEnv("VAULT_PATH", root);
  store = new VaultStore(root);
  ingest.mockReset();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("deduplicates the same captured version and resumes an expired lease", async () => {
  const id = enqueueVaultJob(dbFile, store, job);
  expect(enqueueVaultJob(dbFile, new VaultStore(root), job)).toBe(id);
  const db = new Database(dbFile);
  try {
    db.prepare("UPDATE vault_background_jobs SET status='running', lease='old-process', next_at=? WHERE id=?")
      .run(Date.now() - 1, id);
  } finally { db.close(); }

  ingest.mockImplementation(async (_store, _target, _gateway, options) => {
    expect(options.canCommit()).toBe(true);
    expect(options.expectedVersion).toBe(job.version);
    return { summary: "ok" };
  });
  await Promise.all([processVaultJob(), processVaultJob()]);
  expect(ingest).toHaveBeenCalledTimes(1);
  expect(vaultJobStatus(dbFile, store, id)).toBe("done");
});

it("rejects publication when the vault switches during generation", async () => {
  const id = enqueueVaultJob(dbFile, store, job);
  ingest.mockImplementation(async (_store, _target, _gateway, options) => {
    expect(options.canCommit()).toBe(true);
    vi.stubEnv("VAULT_PATH", path.join(root, "another-vault"));
    expect(options.canCommit()).toBe(false);
  });
  await processVaultJob();
  expect(vaultJobStatus(dbFile, new VaultStore(path.join(root, "another-vault")), id)).toBeUndefined();
  expect(vaultJobStatus(dbFile, store, id)).toBe("failed");
});
