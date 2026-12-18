import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import { goalProgress } from "@/lib/goals/progress";
import { readQuantityProgress } from "@/lib/goals/quantity-progress";
import { readQuantityDefs, upsertQuantityDef } from "@/lib/quantities/definitions";
import { quantityHistory } from "@/lib/quantities/history";
import { previewQuantitySync, confirmQuantitySync } from "@/lib/quantities/sync";
import { goalDetail } from "@/lib/goals/detail";
import { dailyRel } from "@/lib/vault/daily";
import { serializeFrontmatter } from "@/lib/vault/frontmatter";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import type { TaskPlan, TaskbookCommand } from "@/lib/taskbook/types";
vi.mock("node:fs/promises", async original => ({ ...await original<typeof import("node:fs/promises")>() }));
let dir: string, store: VaultStore, rel: string;
const now = "2026-09-16T10:00:00Z";
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "contributions-"));
  store = new VaultStore(dir);
  rel = await createGoal(store, { title: "Manual", year: 2026, status: "active", metric: { source: "quantity:new", target: 100 }, quantity: { unit: "units" } });
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(dir, { recursive: true, force: true }); });
async function plan(id = "root", extra: Partial<TaskPlan> = {}): Promise<TaskPlan> {
  const goal = (await readGoal(store, rel))!;
  return { id, title: id, notes: "", goal: { rel, id: goal.taskbookGoalId }, parentId: null, schedule: { precision: "day", start: "2026-01-01", end: "2026-01-01" }, state: "todo", ...extra };
}
async function write(command: TaskbookCommand, operationId = crypto.randomUUID()) {
  return mutateTaskbook(store, { command, operationId, expectedEtag: (await readTaskbook(store)).etag }, now, new Set(), null);
}
async function total() { return (await goalProgress(store, path.join(dir, "stats.db"), (await readGoal(store, rel))!, "2026-09-16")).current; }
it("preserves legacy 36, adds 5 once, undoes, corrects to 3 and replays without Daily writes", async () => {
  const [q] = await readQuantityDefs(store);
  const legacy = serializeFrontmatter({ quantities: { [q.id]: 36 } }, "preserve");
  await store.updateText(dailyRel("2026-09-01"), () => legacy);
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  const input = { operationId: "done", expectedEtag: (await readTaskbook(store)).etag, command: { kind: "state" as const, id: "root", state: "done" as const } };
  await mutateTaskbook(store, input, now, new Set(), null);
  expect(await total()).toBe(41);
  expect((await readQuantityProgress(store, rel, undefined, "2026-09-16")).total).toBe(41);
  const detail = await goalDetail(store, path.join(dir, "stats.db"), (await readGoal(store, rel))!, "2026-09-16");
  expect(detail.monthly.find(m => m.month === "2026-09")?.count).toBe(41);
  expect(detail.contributions.flatMap(b => b.items).some(r => r.date === "2026-09-16" && r.text.includes("5"))).toBe(true);
  expect((await quantityHistory(store, q.id)).find(r => r.source === "task")).toMatchObject({ id: "task:root", value: 5, date: "2026-09-16", canEditValue: false });
  await write({ kind: "state", id: "root", state: "todo" });
  expect(await total()).toBe(36);
  await write({ kind: "edit", id: "root", patch: { amount: 3 } });
  await write({ kind: "state", id: "root", state: "done" });
  expect(await total()).toBe(39);
  await mutateTaskbook(new VaultStore(dir), input, now, new Set(), null);
  expect(await total()).toBe(39);
  await write({ kind: "edit", id: "root", patch: { amount: 2 } });
  expect(await total()).toBe(38);
  expect(await store.readFile(dailyRel("2026-09-01"))).toBe(legacy);
  expect(await store.readTextIfExists(dailyRel("2026-09-16"))).toBeNull();
});
it.each([undefined, -1, NaN, Infinity, "5"])("rejects invalid creation amount %s atomically", async amount => {
  const before = await readTaskbook(store);
  await expect(write({ kind: "create", plan: await plan("root", { amount } as Partial<TaskPlan>) })).rejects.toThrow();
  expect((await readTaskbook(store)).etag).toBe(before.etag);
});
it("accepts explicit zero and records correction payloads atomically", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 0 }) });
  const done = await write({ kind: "state", id: "root", state: "done" }, "zero");
  expect(done.document.plans[0]).toMatchObject({ state: "done", amount: 0 });
  expect(done.document.receipts.zero).toMatchObject({ at: now, command: { state: "done" } });
});
it("does not activate legacy tasks on reads, edits or completion", async () => {
  const snapshot = await readTaskbook(store);
  const legacy = await plan("root", { amount: 8 });
  await store.updateText("Personal/taskbook.json", () => JSON.stringify({ ...snapshot.document, plans: [legacy] }));
  await write({ kind: "state", id: "root", state: "done" });
  expect(await total()).toBe(0);
});
it("rolls up a quantity branch once and ignores descendant amounts", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  await write({ kind: "create", plan: await plan("child", { parentId: "root", amount: 99 }) });
  await write({ kind: "completeBranch", id: "root" });
  expect(await total()).toBe(5);
  await write({ kind: "reopenBranch", id: "root" });
  expect(await total()).toBe(0);
});
it("counts roots once, not descendants, across rechecks", async () => {
  rel = await createGoal(store, { title: "Count", year: 2026, status: "active", metric: { source: "event:practice", target: 10 } });
  await write({ kind: "create", plan: await plan() });
  await write({ kind: "create", plan: await plan("child", { parentId: "root" }) });
  await write({ kind: "completeBranch", id: "root" });
  expect(await total()).toBe(1);
  const goal = (await readGoal(store, rel))!;
  const detail = await goalDetail(store, path.join(dir, "stats.db"), goal, "2026-09-16");
  expect(detail.contributions.flatMap(b => b.items)).toContainEqual({ date: "2026-09-16", text: "root" });
  await write({ kind: "completeBranch", id: "root" });
  expect(await total()).toBe(1);
  await write({ kind: "reopenBranch", id: "root" });
  expect(await total()).toBe(0);
  await write({ kind: "completeBranch", id: "root" });
  expect(await total()).toBe(1);
});
it("locks synced quantity completion", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  const [q] = await readQuantityDefs(store);
  await upsertQuantityDef(store, { ...q, mode: "sync" });
  await expect(write({ kind: "state", id: "root", state: "done" })).rejects.toThrow(/source|sync/i);
  expect(await total()).toBe(0);
});
it("lets imported events check off locally without contributing, edits stay read-only", async () => {
  const imported = await plan("event", { origin: "apple" });
  await mutateTaskbook(store, { operationId: "import", expectedEtag: (await readTaskbook(store)).etag, command: { kind: "create", plan: imported } }, now, new Set(["event"]), null);
  await write({ kind: "state", id: "event", state: "done" });
  expect(await total()).toBe(0);
  await expect(write({ kind: "edit", id: "event", patch: { title: "overwrite" } })).rejects.toThrow(/read.only|event/i);
});
it("failed rename commits neither contribution nor receipt and retry succeeds once", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  const before = await readTaskbook(store);
  const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk failure"));
  await expect(write({ kind: "state", id: "root", state: "done" }, "retry")).rejects.toThrow("disk failure");
  rename.mockRestore();
  expect((await readTaskbook(store)).etag).toBe(before.etag);
  expect(await total()).toBe(0);
  await write({ kind: "state", id: "root", state: "done" }, "retry");
  expect(await total()).toBe(5);
});
it("rejects removal of a source-locked completed contribution", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5, state: "done" }) });
  const [q] = await readQuantityDefs(store);
  await upsertQuantityDef(store, { ...q, mode: "sync" });
  const before = await readTaskbook(store);
  await expect(write({ kind: "remove", id: "root" })).rejects.toThrow(/source|sync/i);
  expect((await readTaskbook(store)).etag).toBe(before.etag);
});
it("never reuses a deleted task identity", async () => {
  const root = await plan("root", { amount: 5 });
  await write({ kind: "create", plan: root });
  await write({ kind: "remove", id: root.id });
  await expect(write({ kind: "create", plan: root })).rejects.toThrow(/identity/i);
});
it("refuses sync takeover while task contributions remain active", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5, state: "done" }) });
  await expect(previewQuantitySync(store, { source: "bbdc", goalRel: rel }, [{ date: "2026-09-16", value: 20 }])).rejects.toThrow(/task/i);
  expect(await total()).toBe(5);
});
it("serializes concurrent identical receipts and rejects stale competing edits", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  const input = { operationId: "concurrent", expectedEtag: (await readTaskbook(store)).etag, command: { kind: "state" as const, id: "root", state: "done" as const } };
  await Promise.all([store, new VaultStore(dir)].map(s => mutateTaskbook(s, input, now, new Set(), null)));
  expect(await total()).toBe(5);
  await expect(mutateTaskbook(store, { ...input, operationId: "stale", command: { kind: "edit", id: "root", patch: { amount: 9 } } }, now, new Set(), null)).rejects.toThrow();
  expect(await total()).toBe(5);
});
it("projects count completions into legacy goal monthly readers without activating legacy tasks", async () => {
  rel = await createGoal(store, { title: "Legacy count", year: 2026, status: "active", metric: { source: "event:practice", target: 10 } });
  await store.updateText(rel, raw => raw.replace("taskbook_policy: v1\n", ""));
  await write({ kind: "create", plan: await plan("root", { state: "done" }) });
  const goal = (await readGoal(store, rel))!;
  expect((await goalDetail(store, path.join(dir, "stats.db"), goal, "2026-09-16")).monthly.find(m => m.month === "2026-09")?.count).toBe(1);
});
it("rejects new amounts on nonquantity tasks", async () => {
  await expect(write({ kind: "create", plan: await plan("plain", { goal: null, amount: 4 }) })).rejects.toThrow(/quantity/i);
});
it("rejects structural contribution restoration after sync takeover, including retries", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  await write({ kind: "create", plan: await plan("child", { parentId: "root" }) });
  await write({ kind: "completeBranch", id: "root" });
  await write({ kind: "state", id: "child", state: "todo" }, "reopen-child");
  expect(await total()).toBe(0);
  const preview = await previewQuantitySync(store, { source: "bbdc", goalRel: rel }, [{ date: "2026-09-16", value: 40 }]);
  await confirmQuantitySync(store, preview.token);
  const before = await readTaskbook(store);
  const daily = await store.readFile(dailyRel("2026-09-16"));
  const input = { operationId: "complete-child", expectedEtag: before.etag, command: { kind: "state" as const, id: "child", state: "done" as const } };
  for (const s of [store, new VaultStore(dir)]) {
    await expect(mutateTaskbook(s, input, now, new Set(), null)).rejects.toThrow(/source-managed/);
    expect(await readTaskbook(store)).toEqual(before);
    expect(await total()).toBe(40);
    expect(await store.readFile(dailyRel("2026-09-16"))).toBe(daily);
  }
  await write({ kind: "state", id: "child", state: "todo" }, "reopen-child");
  expect(await readTaskbook(store)).toEqual(before);
});
it.each(["sync", "ownership"])("validates ancestors when reopening their only leaf (%s)", async lock => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  await write({ kind: "create", plan: await plan("child", { parentId: "root" }) });
  await write({ kind: "completeBranch", id: "root" });
  const [q] = await readQuantityDefs(store);
  if (lock === "sync") await upsertQuantityDef(store, { ...q, mode: "sync" });
  else await store.updateText("Personal/quantities.json", raw => {
    const data = JSON.parse(raw);
    data.quantities.find((item: { id: string }) => item.id === q.id).goalId = "g_other001";
    return JSON.stringify(data);
  });
  const before = await readTaskbook(store);
  await expect(write({ kind: "state", id: "child", state: "todo" })).rejects.toThrow(/source-managed|ownership/);
  expect(await readTaskbook(store)).toEqual(before);
  expect(await total()).toBe(5);
});
it("structural contribution write failure rolls back and replays once after retry", async () => {
  await write({ kind: "create", plan: await plan("root", { amount: 5 }) });
  await write({ kind: "create", plan: await plan("child", { parentId: "root" }) });
  await write({ kind: "completeBranch", id: "root" });
  await write({ kind: "state", id: "child", state: "todo" });
  const before = await readTaskbook(store);
  const input = { operationId: "complete", expectedEtag: before.etag, command: { kind: "completeBranch" as const, id: "root" } };
  const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk failure"));
  await expect(mutateTaskbook(store, input, now, new Set(), null)).rejects.toThrow("disk failure");
  rename.mockRestore();
  expect(await readTaskbook(store)).toEqual(before);
  expect(await total()).toBe(0);
  const saved = await mutateTaskbook(store, input, now, new Set(), null);
  expect(await mutateTaskbook(new VaultStore(dir), input, now, new Set(), null)).toEqual(saved);
  expect(await total()).toBe(5);
});
