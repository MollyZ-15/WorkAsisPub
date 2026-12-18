import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, deleteGoal, readGoal } from "@/lib/goals/goals";
import { saveGoalSetup } from "@/lib/goals/setup";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { readQuantityProgress, writeQuantityProgress } from "@/lib/goals/quantity-progress";
import { dailyRel } from "@/lib/vault/daily";

let root: string, store: VaultStore;
const input = { title: "Savings", year: 2026, status: "active" as const, metric: { source: "quantity:new", target: 100 }, quantity: { unit: "yuan" } };
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "quantity-owner-")); store = new VaultStore(root); });
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

it("same-name recreation gets a new entity and quantity without old history or sync", async () => {
  const rel = await createGoal(store, input);
  const oldGoal = (await readGoal(store, rel))!;
  await writeQuantityProgress(store, { goalRel: rel, date: "2026-01-01", value: 25, mode: "add", operationId: "old" });
  const [old] = await readQuantityDefs(store);
  await upsertQuantityDef(store, { ...old, mode: "sync", sync: { source: "bbdc", start: "2026-01-01", end: "2026-12-31" } });
  const daily = await store.readFile(dailyRel("2026-01-01"));
  const previous = (await readQuantityDefs(store))[0];
  await deleteGoal(store, 2026, input.title);
  await createGoal(store, input);
  const next = (await readGoal(store, rel))!;
  expect(next.taskbookGoalId).not.toBe(oldGoal.taskbookGoalId);
  expect(next.metric?.source).not.toBe(oldGoal.metric?.source);
  expect(await readQuantityProgress(store, rel)).toMatchObject({ total: 0, mode: "manual", records: [], sync: null });
  expect((await readQuantityDefs(store)).find(q => q.id === old.id)).toEqual(previous);
  expect(await store.readFile(dailyRel("2026-01-01"))).toBe(daily);
});

it("cannot explicitly reclaim a deleted entity quantity using the reused path", async () => {
  const rel = await createGoal(store, input);
  const old = (await readGoal(store, rel))!;
  await deleteGoal(store, 2026, input.title);
  await expect(createGoal(store, { ...input, metric: old.metric })).rejects.toThrow(/owner|belong/i);
  expect(await readGoal(store, rel)).toBeNull();
});

it("only the same setup attempt reuses a definition saved before creation intent failed", async () => {
  const setup = { input, editing: false, operationId: randomUUID() };
  const update = store.updateText.bind(store);
  const spy = vi.spyOn(store, "updateText").mockImplementation((rel, transform, options) => {
    if (rel.endsWith(".creation.json")) return Promise.reject(new Error("intent disk failure"));
    return update(rel, transform, options);
  });
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/intent disk/);
  const [reserved] = await readQuantityDefs(store);
  spy.mockRestore();
  const result = await saveGoalSetup(store, setup);
  expect((await readGoal(store, result.rel))?.metric?.source).toBe(`quantity:${reserved.id}`);
  expect(await readQuantityDefs(store)).toHaveLength(1);
  await deleteGoal(store, 2026, input.title);
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/deleted/i);
  const replacement = await saveGoalSetup(store, { ...setup, operationId: randomUUID() });
  expect((await readGoal(store, replacement.rel))?.metric?.source).not.toBe(`quantity:${reserved.id}`);
});

it("a new attempt cannot inherit an abandoned setup reservation", async () => {
  const setup = { input, editing: false, operationId: randomUUID() };
  const update = store.updateText.bind(store);
  const spy = vi.spyOn(store, "updateText").mockImplementation((rel, transform, options) => {
    if (rel.endsWith(".creation.json")) return Promise.reject(new Error("intent disk failure"));
    return update(rel, transform, options);
  });
  await expect(saveGoalSetup(store, setup)).rejects.toThrow(/intent disk/);
  const [reserved] = await readQuantityDefs(store);
  spy.mockRestore();
  const next = await saveGoalSetup(store, { ...setup, operationId: randomUUID() });
  expect((await readGoal(store, next.rel))?.metric?.source).not.toBe(`quantity:${reserved.id}`);
  expect(await readQuantityDefs(store)).toHaveLength(2);
});

it("deletion pins path-only legacy ownership before the path can be reused", async () => {
  const rel = "Personal/Goals/2026/Savings.md";
  const q = await upsertQuantityDef(store, { name: "Legacy", unit: "yuan", goalRel: rel });
  await store.updateText(rel, () => `---\nmetric: {source: 'quantity:${q.id}', target: 100}\n---\n`);
  await deleteGoal(store, 2026, input.title);
  await createGoal(store, input);
  await expect(createGoal(store, { ...input, title: "Other", metric: { source: `quantity:${q.id}`, target: 100 } })).rejects.toThrow(/owner|belong/i);
  expect((await readGoal(store, rel))?.metric?.source).not.toBe(`quantity:${q.id}`);
  expect((await readQuantityDefs(store)).find(d => d.id === q.id)?.goalId).toMatch(/^g_/);
});
