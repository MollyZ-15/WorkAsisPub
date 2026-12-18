import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { createGoal, deleteGoal, readGoal, upsertGoal } from "@/lib/goals/goals";
import { saveGoalSetup } from "@/lib/goals/setup";
import { goalDetail } from "@/lib/goals/detail";
import { mutateTaskbook, readTaskbook } from "@/lib/taskbook/store";
import { taskContributions } from "@/lib/taskbook/contributions";
import type { TaskbookCommand } from "@/lib/taskbook/types";
import { dailyRel } from "@/lib/vault/daily";
import { openDb } from "@/lib/stats/db";

let root: string, store: VaultStore;
const now = "2026-09-16T10:00:00Z";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "goal-task-lifecycle-"));
  store = new VaultStore(root);
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
async function command(command: TaskbookCommand) {
  return mutateTaskbook(store, { command, operationId: crypto.randomUUID(), expectedEtag: (await readTaskbook(store)).etag }, now, new Set(), null);
}
async function boundGoal(source: string, year = 2025, state: "todo" | "done" = "done") {
  const rel = await createGoal(store, { title: "Goal", year, status: "active", metric: { source, target: 10 }, ...(source === "quantity:new" ? { quantity: { unit: "km" } } : {}) });
  const goal = (await readGoal(store, rel))!;
  await command({ kind: "create", plan: { id: "root", title: "Root", notes: "keep", parentId: null, goal: { rel, id: goal.taskbookGoalId }, state, schedule: { precision: "day", start: "2025-01-01", end: "2025-01-01" }, ...(source === "quantity:new" ? { amount: 2.5 } : {}) } });
  return goal;
}

it.each(["event:visit", "quantity:new"])("deleting %s releases retained tasks without changing identity or completion", async source => {
  const goal = await boundGoal(source);
  const before = (await readTaskbook(store)).document.plans[0];
  expect(await deleteGoal(store, goal.year, goal.title)).toBe(true);
  const retained = (await readTaskbook(store)).document.plans[0];
  expect(retained).toEqual({ ...before, goal: { ...before.goal, disconnected: true }, contribution: undefined });
  expect(await taskContributions(store)).toEqual([]);
  await command({ kind: "edit", id: "root", patch: { title: "Retained" } });
  await command({ kind: "state", id: "root", state: "todo" });
  await command({ kind: "schedule", changes: [{ id: "root", schedule: { precision: "none" } }] });
  await command({ kind: "remove", id: "root" });
  expect((await readTaskbook(store)).document.plans).toEqual([]);
});

it.each(["direct", "setup"])("%s source changes reject before writing goal, quantity, receipt or milestone data", async writer => {
  const goal = await boundGoal("event:visit", 2025, "todo");
  const files = await store.listFiles(".");
  const before = await Promise.all(files.map(async rel => [rel, await store.readFile(rel)]));
  const input = { ...goal, metric: { source: "quantity:new", target: 20 }, quantity: { unit: "km" } };
  const operationId = crypto.randomUUID();
  await expect(writer === "direct"
    ? upsertGoal(store, input, { mustExist: true })
    : saveGoalSetup(store, { input, editing: true, operationId })).rejects.toThrow(/bound.*task|task.*bound/i);
  expect(await store.listFiles(".")).toEqual(files);
  expect(await Promise.all(files.map(async rel => [rel, await store.readFile(rel)]))).toEqual(before);
  await command({ kind: "state", id: "root", state: "done" });
  expect(await taskContributions(store)).toEqual([expect.objectContaining({ source: "event:visit", value: 1 })]);
});

it("retries goal deletion after the file delete fails without reconnecting task contributions", async () => {
  const goal = await boundGoal("quantity:new");
  vi.spyOn(store, "deleteFile").mockRejectedValueOnce(new Error("disk failure"));
  await expect(deleteGoal(store, goal.year, goal.title)).rejects.toThrow("disk failure");
  expect((await readTaskbook(store)).document.plans[0].contribution).toBeUndefined();
  await command({ kind: "edit", id: "root", patch: { title: "Retained" } });
  expect(await deleteGoal(store, goal.year, goal.title)).toBe(true);
  expect(await taskContributions(store)).toEqual([]);
  await command({ kind: "remove", id: "root" });
});

it("replays saved source edits after a later bound source change without reverting the goal", async () => {
  const goal = await boundGoal("event:visit");
  await command({ kind: "remove", id: "root" });
  const setup = { operationId: crypto.randomUUID(), editing: true, input: { ...goal, metric: { source: "quantity:new", target: 10 }, quantity: { unit: "km" } } };
  await saveGoalSetup(store, setup);
  await upsertGoal(store, { ...goal, metric: { source: "event:practice", target: 10 } }, { mustExist: true });
  await command({ kind: "create", plan: { id: "new-root", title: "New", notes: "", parentId: null, goal: { rel: goal.rel, id: goal.taskbookGoalId }, state: "todo", schedule: { precision: "none" } } });
  await saveGoalSetup(store, setup);
  expect((await readGoal(store, goal.rel))?.metric?.source).toBe("event:practice");
});

it.each(["event:practice", "plans", undefined])("rejects changing a bound quantity source to %s", async source => {
  const goal = await boundGoal("quantity:new");
  await expect(upsertGoal(store, { ...goal, metric: source ? { source, target: 10 } : undefined }, { mustExist: true })).rejects.toThrow(/bound.*task|task.*bound/i);
  expect((await readGoal(store, goal.rel))?.metric).toEqual(goal.metric);
});

it("allows target edits and retained quantity:new aliases, and source changes after removing the binding", async () => {
  const goal = await boundGoal("quantity:new");
  await saveGoalSetup(store, { operationId: crypto.randomUUID(), editing: true, input: { ...goal, metric: { source: "quantity:new", target: 20 }, quantity: { unit: "km" } } });
  expect((await readGoal(store, goal.rel))?.metric).toEqual({ source: goal.metric!.source, target: 20 });
  await command({ kind: "remove", id: "root" });
  await upsertGoal(store, { ...goal, metric: { source: "plans" } }, { mustExist: true });
  expect((await readGoal(store, goal.rel))?.metric?.source).toBe("plans");
});

it.each(["event:visit", "quantity:new"])("%s detail includes out-of-window roots but keeps legacy facts inside the window", async source => {
  const goal = await boundGoal(source);
  const dbPath = join(root, "stats.db");
  if (source === "quantity:new") {
    const quantity = goal.metric!.source.slice("quantity:".length);
    for (const [date, value] of [["2025-06-01", 3], ["2026-09-16", 100]] as const)
      await store.updateText(dailyRel(date), () => `---\nquantities:\n  ${quantity}: ${value}\n---\n`);
  } else {
    const db = openDb(dbPath);
    db.prepare("INSERT INTO events(id, type, title, start) VALUES (?, ?, ?, ?)").run("legacy-in", "visit", "Legacy in", "2025-06-01");
    db.prepare("INSERT INTO events(id, type, title, start) VALUES (?, ?, ?, ?)").run("legacy-out", "visit", "Legacy out", "2026-09-16");
    db.close();
  }
  const detail = await goalDetail(store, dbPath, goal, "2026-09-16");
  expect(detail.monthly).toEqual([{ month: "2025-06", count: source === "quantity:new" ? 3 : 1 }, { month: "2026-09", count: source === "quantity:new" ? 2.5 : 1 }]);
  expect(detail.contributions[0].items).toEqual(source === "quantity:new"
    ? [{ date: "2026-09-16", text: "+2.5 · Root" }, { date: "2025-06-01", text: "+3" }]
    : [{ date: "2026-09-16", text: "Root" }, { date: "2025-06-01", text: "Legacy in" }]);
  await command({ kind: "state", id: "root", state: "todo" });
  expect((await goalDetail(store, dbPath, goal, "2026-09-16")).monthly).toEqual([{ month: "2025-06", count: source === "quantity:new" ? 3 : 1 }]);
});

it.each(["event:visit", "quantity:new"])("%s detail includes completed roots before a future goal period", async source => {
  const goal = await boundGoal(source, 2027);
  const detail = await goalDetail(store, join(root, "stats.db"), goal, "2026-09-16");
  expect(detail.monthly).toEqual([{ month: "2026-09", count: source === "quantity:new" ? 2.5 : 1 }]);
  expect(detail.contributions[0].items).toEqual([{ date: "2026-09-16", text: source === "quantity:new" ? "+2.5 · Root" : "Root" }]);
});
