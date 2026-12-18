import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { acquireAiExecution, acquireVaultWrite, beginVaultSwitch, finishVaultSwitch, releaseAiExecution, vaultContext } from "@/lib/agent/vault-context";
import { drainVaultExecutions } from "@/lib/agent/vault-switch";
import { getAiEpoch, getAiEnabled, setAiEnabled } from "@/lib/settings/ai";

let dir: string;
afterEach(async () => { vi.unstubAllEnvs(); if (dir) await rm(dir, { recursive: true, force: true }); });
it("switch cancellation drains leases while blocking new work without changing preference or login epoch", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-switch-"));
  const db = path.join(dir, "app.db");
  finishVaultSwitch(db, dir, { ready: true, error: null }, beginVaultSwitch(db));
  setAiEnabled(db, true);
  const epoch = getAiEpoch(db);
  const lease = acquireAiExecution(db);
  beginVaultSwitch(db, { drain: true });
  await drainVaultExecutions(db, async () => {
    expect(() => acquireAiExecution(db)).toThrow();
    setAiEnabled(db, false);
    releaseAiExecution(db, lease);
  }, 50);
  expect(getAiEnabled(db)).toBe(false);
  expect(getAiEpoch(db)).toBe(epoch);
});
it("unknown leases remain retained after bounded drain and keep the old root", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-switch-"));
  const db = path.join(dir, "app.db");
  finishVaultSwitch(db, "old", { ready: true, error: null }, beginVaultSwitch(db));
  acquireAiExecution(db);
  const owner = beginVaultSwitch(db, { drain: true });
  await expect(drainVaultExecutions(db, async () => {}, 10)).rejects.toThrow("未确认");
  expect(() => finishVaultSwitch(db, "new", { ready: true, error: null }, owner)).toThrow();
  expect(vaultContext(db).root).toBe("old");
});

it("an initialized native runtime is drained even with no model leases", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-switch-"));
  const db = path.join(dir, "app.db");
  finishVaultSwitch(db, "old", { ready: true, error: null }, beginVaultSwitch(db));
  vi.stubEnv("AGENT_BACKEND", "dsh");
  setAiEnabled(db, true);
  let calls = 0;
  await drainVaultExecutions(db, async () => { calls++; });
  expect(calls).toBe(2);
});

it.each([false, true])("manual writes drain without native credentials when initialized=%s and AI disabled", async initialized => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-switch-"));
  const db = path.join(dir, "app.db");
  if (initialized) finishVaultSwitch(db, dir, { ready: true, error: null }, beginVaultSwitch(db));
  vi.stubEnv("AGENT_BACKEND", "dsh");
  vi.stubEnv("DSH_INTERNAL_SECRET", "");
  const lease = acquireVaultWrite(db, dir, vaultContext(db).generation);
  beginVaultSwitch(db, { drain: true });
  const cancel = vi.fn(async () => { throw new Error("native must not be called"); });
  const timer = setTimeout(() => releaseAiExecution(db, lease), 20);
  try { await drainVaultExecutions(db, cancel, 100); }
  finally { clearTimeout(timer); releaseAiExecution(db, lease); }
  expect(cancel).not.toHaveBeenCalled();
});
