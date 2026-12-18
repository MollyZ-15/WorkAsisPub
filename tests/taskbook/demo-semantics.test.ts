import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, readGoal } from "@/lib/goals/goals";
import { goalProgress } from "@/lib/goals/progress";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import { taskContributions } from "@/lib/taskbook/contributions";
import { periodSummary } from "@/lib/taskbook/summary";
import { readQuantityProgress } from "@/lib/goals/quantity-progress";
import { writeGoalJournal } from "@/lib/goals/journal";
import { eligibleTaskContributions } from "@/lib/taskbook/contribution-projection";
import type { TaskbookCommand, TaskPlan } from "@/lib/taskbook/types";

let dir: string, store: VaultStore;
const now = "2026-09-16T10:00:00Z";
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "taskbook-demo-"));
  store = new VaultStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));
const plan = (extra: Partial<TaskPlan> = {}): TaskPlan => ({ id: "root", title: "Root", notes: "", parentId: null, goal: null, schedule: { precision: "none" }, state: "todo", ...extra });
async function write(command: TaskbookCommand, time = now) {
  return mutateTaskbook(store, { operationId: crypto.randomUUID(), expectedEtag: (await readTaskbook(store)).etag, command }, time, new Set(), null);
}
async function goal(source: string) {
  const rel = await createGoal(store, { title: source, year: 2025, status: "active", metric: { source, target: 10 }, ...(source === "quantity:new" ? { quantity: { unit: "km" } } : {}) });
  return (await readGoal(store, rel))!;
}

it.each(["event:visit", "quantity:new"])("counts completed roots outside goal dates for %s and withdraws them on reopening", async source => {
  const g = await goal(source);
  const ref = { rel: g.rel, id: g.taskbookGoalId };
  await write({ kind: "create", plan: plan({ goal: ref, ...(source === "quantity:new" ? { amount: 2.5 } : {}) }) });
  await write({ kind: "create", plan: plan({ id: "child", parentId: "root", goal: ref }) });
  const done = await write({ kind: "completeBranch", id: "root" });
  const expected = source === "quantity:new" ? 2.5 : 1;
  expect((await goalProgress(store, path.join(dir, "stats.db"), g, "2026-09-16")).current).toBe(expected);
  expect(await taskContributions(store)).toEqual([expect.objectContaining({ id: "task:root", date: "2026-09-16", value: expected })]);
  expect(periodSummary(done.document.plans, { from: "2026-09-01", to: "2026-09-30" })).toMatchObject({ actual: 1, gains: [expect.objectContaining({ value: expected })] });
  expect(periodSummary(done.document.plans, { from: "2025-01-01", to: "2025-12-31" }).gains).toEqual([]);
  await write({ kind: "reopenBranch", id: "root" });
  expect((await goalProgress(store, path.join(dir, "stats.db"), g, "2026-09-16")).current).toBe(0);
  await write({ kind: "completeBranch", id: "root" }, "2026-10-01T12:00:00Z");
  expect(await taskContributions(store)).toEqual([expect.objectContaining({ date: "2026-10-01" })]);
});

it.each([undefined, -1, null, "", "2"])("requires a nonnegative root quantity amount at creation: %s", async amount => {
  const g = await goal("quantity:new");
  const before = await readTaskbook(store);
  await expect(write({ kind: "create", plan: plan({ goal: { rel: g.rel, id: g.taskbookGoalId }, amount } as Partial<TaskPlan>) })).rejects.toThrow(/amount/i);
  expect(await readTaskbook(store)).toEqual(before);
});

it("accepts zero at creation and updates completed root contributions by editing amount", async () => {
  const g = await goal("quantity:new");
  await write({ kind: "create", plan: plan({ goal: { rel: g.rel, id: g.taskbookGoalId }, amount: 0 }) });
  await write({ kind: "state", id: "root", state: "done" });
  expect(await taskContributions(store)).toEqual([expect.objectContaining({ value: 0 })]);
  await write({ kind: "edit", id: "root", patch: { amount: 3.25 } });
  expect((await goalProgress(store, path.join(dir, "stats.db"), g, "2026-09-16")).current).toBe(3.25);
  expect(await readQuantityProgress(store, g.rel, undefined, "2026-09-16")).toMatchObject({ total: 3.25, records: [expect.objectContaining({ value: 3.25, date: "2026-09-16" })], monthTotals: { "2026-09": 3.25 } });
  await expect(write({ kind: "edit", id: "root", patch: { amount: null } } as unknown as TaskbookCommand)).rejects.toThrow(/amount/i);
});

it("rejects completion-time amount payloads rather than retaining the old command", async () => {
  const g = await goal("quantity:new");
  await write({ kind: "create", plan: plan({ goal: { rel: g.rel, id: g.taskbookGoalId }, amount: 0 }) });
  await expect(write({ kind: "state", id: "root", state: "done", amount: 2 } as unknown as TaskbookCommand)).rejects.toThrow();
});

it.each(["plans", "event:visit", "quantity:new"])("journal measurements do not contribute to %s", async source => {
  const g = await goal(source);
  await writeGoalJournal(store, { action: "create", goalRel: g.rel, date: "2025-09-01", operationId: "note", text: "Observation", measurements: [{ name: "Distance", value: 12, unit: "km" }] });
  expect((await goalProgress(store, path.join(dir, "stats.db"), g, "2026-09-16")).current).toBe(0);
  expect(await taskContributions(store)).toEqual([]);
});

it("does not project stale done parents with unfinished eligible descendants", () => {
  const goal = { rel: "g", id: "g_test" };
  const plans = [plan({ goal, state: "done", completedAt: now, contribution: { source: "event:visit" } }), plan({ id: "child", goal, parentId: "root" })];
  expect(eligibleTaskContributions(plans)).toEqual([]);
  expect(periodSummary(plans, { from: "2026-09-01", to: "2026-09-30" }).gains).toEqual([]);
});

it("rejects cancelled creation, state commands and persisted state without conversion", async () => {
  await expect(write({ kind: "create", plan: { ...plan(), state: "cancelled" } } as unknown as TaskbookCommand)).rejects.toThrow();
  await write({ kind: "create", plan: plan() });
  const before = await readTaskbook(store);
  await expect(write({ kind: "state", id: "root", state: "cancelled" } as unknown as TaskbookCommand)).rejects.toThrow();
  expect(await readTaskbook(store)).toEqual(before);
  await store.updateText("Personal/taskbook.json", () => JSON.stringify({ ...before.document, plans: [{ ...plan(), state: "cancelled" }] }));
  await expect(readTaskbook(store)).rejects.toThrow();
});

it("clears a DDL schedule without losing completion or identity", async () => {
  await write({ kind: "create", plan: plan({ ddl: true, schedule: { precision: "day", start: "2026-09-01", end: "2026-09-01" }, state: "done" }) });
  const cleared = await write({ kind: "schedule", changes: [{ id: "root", schedule: { precision: "none" } }] });
  expect(cleared.document.plans[0]).toMatchObject({ id: "root", schedule: { precision: "none" }, state: "done", completedAt: now });
  expect(cleared.document.plans[0].ddl).toBeFalsy();
});
