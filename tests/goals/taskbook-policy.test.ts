import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, upsertGoal, readGoal, deleteGoal } from "@/lib/goals/goals";
import { goalProgress } from "@/lib/goals/progress";
import { readTaskbook, mutateTaskbook } from "@/lib/taskbook/store";

let root: string;
let store: VaultStore;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "goal-policy-")); store = new VaultStore(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const input = { year: 2026, title: "Read", status: "active" as const, metric: { source: "plans" } };

it("creates immutable identity once and rejects simultaneous duplicate creation", async () => {
  const results = await Promise.allSettled([createGoal(store, input), createGoal(new VaultStore(root), input)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  const rel = "Personal/Goals/2026/Read.md";
  const first = (await readGoal(store, rel))!;
  expect(first.taskbookPolicy).toBe("v1");
  expect(first.taskbookGoalId).toMatch(/^g_[A-Za-z0-9_-]{8}$/);
  await upsertGoal(store, { ...input, reward: "Book" });
  expect((await readGoal(store, rel))?.taskbookGoalId).toBe(first.taskbookGoalId);
});

it("dispatches new direct outcomes without counting legacy checkboxes and isolates recreation", async () => {
  const rel = await createGoal(store, input);
  const goal = (await readGoal(store, rel))!;
  await store.updateText("Personal/Plans/2026.md", () => "- [x] [[Read]]\n");
  const snapshot = await readTaskbook(store);
  await mutateTaskbook(store, { operationId: "p", expectedEtag: snapshot.etag, command: { kind: "create", plan: {
    id: "p", title: "Outcome", notes: "", parentId: null, state: "todo", schedule: { precision: "none" }, goal: { rel, id: goal.taskbookGoalId },
  } } }, "2026-09-10T00:00:00Z");
  expect(await goalProgress(store, "unused", goal, "2026-09-10")).toEqual({ current: 0, target: 1, value: 0 });
  await deleteGoal(store, 2026, "Read");
  await createGoal(store, input);
  expect(await goalProgress(store, "unused", (await readGoal(store, rel))!, "2026-09-10")).toEqual({ current: 0, target: 0, value: 0 });
  expect((await readTaskbook(store)).document.plans).toHaveLength(1);
});

it("disconnects legacy references before deletion and markdown 勾选不再计入", async () => {
  const rel = await upsertGoal(store, input);
  // U12c 后 plans 进度只走 taskbook;markdown checkbox 不再是来源
  await store.updateText("Personal/Plans/2026.md", () => "- [x] [[Read]]\n");
  expect(await goalProgress(store, "unused", (await readGoal(store, rel))!, "2026-09-10")).toEqual({ current: 0, target: 0, value: 0 });
  const snapshot = await readTaskbook(store);
  await mutateTaskbook(store, { operationId: "p", expectedEtag: snapshot.etag, command: { kind: "create", plan: {
    id: "p", title: "Outcome", notes: "", parentId: null, state: "todo", schedule: { precision: "none" }, goal: { rel },
  } } }, "2026-09-10T00:00:00Z");
  await deleteGoal(store, 2026, "Read");
  expect((await readTaskbook(store)).document.plans[0].goal?.disconnected).toBe(true);
});

it("reports unsupported policy instead of silently measuring legacy", async () => {
  const rel = await upsertGoal(store, input);
  await store.updateFrontmatter(rel, d => { d.taskbook_policy = "v2"; });
  await expect(readGoal(store, rel)).rejects.toThrow(/policy/i);
});
