import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as context from "@/lib/agent/vault-context";

let dir: string;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
it("persistent close barrier rejects session admission after cancellation and leaves other sessions usable", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fences-"));
  const db = path.join(dir, "app.db");
  context.finishVaultSwitch(db, dir, { ready: true, error: null }, context.beginVaultSwitch(db));
  const lease = context.acquireAiExecution(db);
  context.bindAiSession(db, lease, "closed");
  context.bindAiSession(db, lease, "other");
  context.blockAiSessions(db, ["closed"]);
  expect(() => context.acquireAiExecution(db, "closed")).toThrow("关闭");
  expect(() => context.acquireAiExecution(db, "other")).not.toThrow();
});
it("durable write admission drains across connections and rejects stale generations", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fences-"));
  const db = path.join(dir, "app.db");
  const initial = context.finishVaultSwitch(db, dir, { ready: true, error: null }, context.beginVaultSwitch(db));
  const lease = context.acquireVaultWrite(db, dir, initial.generation);
  const owner = context.beginVaultSwitch(db, { drain: true });
  expect(() => context.acquireVaultWrite(db, dir, initial.generation)).toThrow();
  expect(() => context.finishVaultSwitch(db, "new", { ready: true, error: null }, owner)).toThrow();
  context.releaseAiExecution(db, lease);
  context.finishVaultSwitch(db, "new", { ready: true, error: null }, owner);
  expect(() => context.acquireVaultWrite(db, dir, initial.generation)).toThrow();
});
