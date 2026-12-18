import { afterEach, expect, it, vi } from "vitest";
import { beginVaultSwitch, finishVaultSwitch } from "@/lib/agent/vault-context";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";

let dir: string;
afterEach(async () => { vi.unstubAllEnvs(); if (dir) await rm(dir, { recursive: true, force: true }); });

it("a write barrier waits for admitted writes and rejects late writes from old stores", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "switch-drain-"));
  const store = new VaultStore(dir);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const write = store.writeTextUnique("kept.md", async () => { await gate; return "completed"; });
  const barrier = VaultStore.pauseWrites(dir);
  let drained = false;
  void barrier.drained.then(() => { drained = true; });
  await expect(new VaultStore(dir).updateText("late.md", () => "no")).rejects.toThrow("切换");
  expect(drained).toBe(false);
  release();
  await write;
  await barrier.drained;
  expect(await readFile(path.join(dir, "kept.md"), "utf8")).toBe("completed");
  barrier.resume();
  await store.updateText("late.md", () => "allowed");
});

it("independent store instances cannot enqueue an old-generation write after switching away and back", async () => {
  dir = await mkdtemp(path.join(tmpdir(), "switch-durable-"));
  const db = path.join(dir, "app.db");
  vi.stubEnv("APP_DB_PATH", db);
  const setup = (root: string) => finishVaultSwitch(db, root, { ready: true, error: null }, beginVaultSwitch(db));
  setup(dir);
  const oldStore = new VaultStore(dir);
  setup(path.join(dir, "other"));
  setup(dir);
  await expect(oldStore.updateText("late.md", () => "unsafe")).rejects.toThrow("切换");
  await new VaultStore(dir).updateText("fresh.md", () => "safe");
  expect(await readFile(path.join(dir, "fresh.md"), "utf8")).toBe("safe");
});
