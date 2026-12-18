import { beforeEach, afterEach, expect, it } from "vitest";
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { hostname } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { vaultContext, beginVaultSwitch, cancelVaultSwitch, finishVaultSwitch, acquireAiExecution, releaseAiExecution, bindAiSession, assertAiSession, reclaimRuntimeExecutions, activeAiExecutions, activeSessionWrites } from "@/lib/agent/vault-context";

let dir: string;
let db: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "ai-context-")); db = path.join(dir, "app.db"); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
function setup(root = "one") { const owner = beginVaultSwitch(db); return finishVaultSwitch(db, root, { ready: true, error: null }, owner); }

it("fails closed before setup and serializes execution against switching", () => {
  expect(() => acquireAiExecution(db)).toThrow();
  setup();
  const lease = acquireAiExecution(db);
  expect(() => beginVaultSwitch(db)).toThrow("AI");
  releaseAiExecution(db, lease);
  const owner = beginVaultSwitch(db);
  expect(() => acquireAiExecution(db)).toThrow();
  expect(() => beginVaultSwitch(db)).toThrow();
  finishVaultSwitch(db, "two", { ready: true, error: null }, owner);
  expect(vaultContext(db).root).toBe("two");
});

it("retains old bindings as history but rejects execution after a switch, even switching back", () => {
  const first = setup();
  const lease = acquireAiExecution(db);
  bindAiSession(db, lease, "old");
  releaseAiExecution(db, lease);
  expect(() => assertAiSession(db, "old")).not.toThrow();
  setup("two");
  setup("one");
  expect(vaultContext(db).generation).not.toBe(first.generation);
  expect(() => acquireAiExecution(db, "old")).toThrow("历史");
  expect(() => acquireAiExecution(db, "unknown")).toThrow("历史");
});

it("same-root repair keeps sessions, failed setup disables AI with a concrete error", () => {
  const first = setup();
  expect(setup().generation).toBe(first.generation);
  const owner = beginVaultSwitch(db);
  finishVaultSwitch(db, "one", { ready: false, error: "AGENTS.md: EACCES" }, owner);
  expect(vaultContext(db).error).toBe("AGENTS.md: EACCES");
  expect(() => acquireAiExecution(db)).toThrow("EACCES");
});

it("recovers a switch only when its local owner process is proven dead", async () => {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await once(child, "exit");
  beginVaultSwitch(db);
  const sql = new Database(db);
  const state = vaultContext(db);
  sql.prepare("UPDATE ai_vault_context SET value=? WHERE id=1").run(JSON.stringify({
    ...state, switchOwner: { token: "dead", pid: child.pid, host: hostname() },
  }));
  sql.close();
  expect(() => beginVaultSwitch(db)).not.toThrow();
  expect(() => beginVaultSwitch(db)).toThrow("AI");
});

it("never expires a persisted execution with unknown native outcome", () => {
  setup();
  const sql = new Database(db);
  sql.prepare("INSERT INTO ai_vault_executions VALUES (?, ?)").run("legacy-lease", vaultContext(db).generation);
  sql.close();
  expect(() => beginVaultSwitch(db)).toThrow("AI");
  expect(() => beginVaultSwitch(db)).toThrow("AI");
});

it("does not recover ownerless, remote, or live switches", () => {
  beginVaultSwitch(db);
  for (const switchOwner of [undefined, { token: "remote", pid: process.pid, host: "other-host" }, { token: "live", pid: process.pid, host: hostname() }]) {
    const sql = new Database(db);
    sql.prepare("UPDATE ai_vault_context SET value=? WHERE id=1").run(JSON.stringify({ ...vaultContext(db), switchOwner }));
    sql.close();
    expect(() => beginVaultSwitch(db)).toThrow("AI");
  }
});

it("an obsolete owner cannot finish or cancel a newer switch", () => {
  const first = beginVaultSwitch(db);
  cancelVaultSwitch(db, first);
  const second = beginVaultSwitch(db);
  expect(() => finishVaultSwitch(db, "wrong", { ready: true, error: null }, first)).toThrow();
  cancelVaultSwitch(db, first);
  expect(vaultContext(db).switching).toBe(true);
  finishVaultSwitch(db, "right", { ready: true, error: null }, second);
  expect(vaultContext(db).root).toBe("right");
});

it("draining switch blocks admission immediately but cannot finish until executions release", () => {
  setup();
  const lease = acquireAiExecution(db);
  const owner = beginVaultSwitch(db, { drain: true });
  expect(() => acquireAiExecution(db)).toThrow();
  expect(() => finishVaultSwitch(db, "two", { ready: true, error: null }, owner)).toThrow("执行");
  expect(vaultContext(db).root).toBe("one");
  releaseAiExecution(db, lease);
  finishVaultSwitch(db, "two", { ready: true, error: null }, owner);
  expect(vaultContext(db).root).toBe("two");
});

it("runtime recovery only reclaims matching owned leases after Next writes drain", () => {
  setup();
  acquireAiExecution(db, undefined, "runtime-one");
  acquireAiExecution(db, undefined, "runtime-two");
  const writer = acquireAiExecution(db, undefined, "next-write");
  const owner = beginVaultSwitch(db, { drain: true });
  expect(() => reclaimRuntimeExecutions(db, owner, "runtime-one")).toThrow("写入");
  releaseAiExecution(db, writer);
  reclaimRuntimeExecutions(db, owner, "runtime-one");
  expect(activeAiExecutions(db)).toBe(1);
  expect(() => finishVaultSwitch(db, "two", { ready: true, error: null }, owner)).toThrow();
});

it("window close can observe only its session subtree's admitted callback writes", () => {
  setup();
  const admission = acquireAiExecution(db);
  bindAiSession(db, admission, "window");
  bindAiSession(db, admission, "unrelated");
  releaseAiExecution(db, admission);
  const writer = acquireAiExecution(db, "window", "next-write");
  acquireAiExecution(db, "unrelated", "next-write");
  expect(activeSessionWrites(db, ["window"])).toBe(1);
  releaseAiExecution(db, writer);
  expect(activeSessionWrites(db, ["window"])).toBe(0);
  expect(activeSessionWrites(db, ["unrelated"])).toBe(1);
});
