import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { VaultStore } from "@/lib/vault/store";
import { readHabitDefs, upsertHabitDef } from "@/lib/habits/definitions";
import { createEntityId, isEntityId } from "@/lib/identity";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

it("issues a stable habit identity and renames only its display label", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-"));
  roots.push(root);
  const store = new VaultStore(root);
  const saved = await upsertHabitDef(store, { name: "Read" }, { create: true });
  expect(saved).toHaveProperty("id", expect.stringMatching(/^h_[A-Za-z0-9_-]{8}$/));
  const [before] = await readHabitDefs(store);
  await upsertHabitDef(store, { ...before, name: "Read books" }, { mustExist: true });
  expect(await readHabitDefs(store)).toEqual([{ ...before, name: "Read books" }]);
});

it("validates every entity prefix without accepting names or UUIDs", () => {
  for (const prefix of ["h", "q", "g", "e", "t"] as const) {
    const id = createEntityId(prefix);
    expect(isEntityId(id, prefix)).toBe(true);
    expect(isEntityId(id + "a", prefix)).toBe(false);
  }
  expect(isEntityId("Read", "h")).toBe(false);
});

it("retries collisions and fails closed when entropy keeps colliding", () => {
  const random = vi.spyOn(crypto, "getRandomValues");
  try {
    random.mockImplementationOnce(array => { (array as Uint8Array).fill(0); return array; });
    random.mockImplementationOnce(array => { (array as Uint8Array).fill(1); return array; });
    expect(createEntityId("h", new Set(["h_00000000"]))).toBe("h_11111111");
    random.mockImplementation(array => { (array as Uint8Array).fill(0); return array; });
    expect(() => createEntityId("q", new Set(["q_00000000"]))).toThrow(/collision/);
  } finally { random.mockRestore(); }
});

it("persists independent quantity definitions and rejects duplicate labels", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-"));
  roots.push(root);
  const store = new VaultStore(root);
  const quantity = await upsertQuantityDef(store, { name: "Words" });
  expect(quantity.id).toMatch(/^q_[A-Za-z0-9_-]{8}$/);
  await expect(upsertQuantityDef(store, { name: "Words" })).rejects.toThrow(/Duplicate/);
  await upsertQuantityDef(store, { ...quantity, name: "Vocabulary" });
  expect(await readQuantityDefs(store)).toEqual([{ ...quantity, name: "Vocabulary" }]);
});

it("rejects unknown explicit habit IDs rather than creating a different identity", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-")); roots.push(root);
  const store = new VaultStore(root);
  await expect(upsertHabitDef(store, { id: "h_missing1", name: "Read" })).rejects.toThrow(/exist/i);
  expect(await readHabitDefs(store)).toEqual([]);
});
