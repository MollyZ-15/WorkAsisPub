import { expect, it } from "vitest";
import {
  branchPlans,
  branchProgress,
  directOutcomeProgress,
  rollupPlans,
} from "@/lib/taskbook/tree";
import type { TaskPlan, TaskState } from "@/lib/taskbook/types";
const goal = { rel: "Personal/Goals/2026/Read.md", id: "goal-1" };
const now = "2026-09-10T12:00:00Z";
const plan = (
  id: string,
  parentId: string | null = null,
  state: TaskState = "todo",
): TaskPlan => ({
  id,
  parentId,
  state,
  goal,
  title: "Same title",
  notes: "keep",
  schedule: { precision: "none" },
});
it("counts equal leaves, never their structural ancestors", () => {
  const plans = [
    plan("a"),
    plan("b"),
    ...Array.from({ length: 10 }, (_, i) => plan(`c${i}`, "a", "done")),
  ];
  const rolled = rollupPlans(plans, now);
  expect(directOutcomeProgress(rolled, goal)).toEqual({
    current: 10,
    target: 11,
    value: 10 / 11,
  });
  expect(rolled[0].completedAt).toBe(now);
  expect(plans[0].state).toBe("todo");
});
it("excludes pool, disconnected and imported subtrees without inventing leaves", () => {
  const plans = [
    plan("root"), plan("nested", "root"), plan("done", "nested", "done"),
    plan("todo", "root"), { ...plan("event", "root"), importedEvent: true },
    plan("hidden", "event", "done"), plan("empty", "root", "done"),
    { ...plan("event-only", "empty"), importedEvent: true },
    { ...plan("pool", null, "done"), inPool: true },
    { ...plan("disconnected", null, "done"), goal: { ...goal, disconnected: true } },
  ];
  expect(directOutcomeProgress(plans, goal)).toEqual({ current: 1, target: 2, value: 0.5 });
  expect(branchProgress(plans, "root")).toEqual({ current: 1, target: 2, value: 0.5 });
  expect(branchProgress(plans, "hidden")).toEqual({ current: 0, target: 0, value: 0 });
  expect(branchProgress(plans, "empty")).toEqual({ current: 0, target: 0, value: 0 });
});
it("excludes known Apple events but not Apple reminders", () => {
  const plans = [plan("root"), { ...plan("event", "root", "done"), origin: "apple" as const }, { ...plan("reminder", "root", "done"), origin: "apple" as const }];
  const events = new Set(["event"]);
  expect(directOutcomeProgress(plans, goal, events)).toEqual({ current: 1, target: 1, value: 1 });
  expect(branchProgress(plans, "root", events)).toEqual({ current: 1, target: 1, value: 1 });
});
it("rolls up from eligible leaves rather than stale empty-container states", () => {
  const plans = [plan("root"), plan("empty", "root"), { ...plan("event", "empty"), importedEvent: true }, plan("done", "root", "done")];
  expect(rollupPlans(plans, now).map(p => p.state)).toEqual(["done", "todo", "todo", "done"]);
  expect(branchProgress(plans, "root")).toEqual({ current: 1, target: 1, value: 1 });
});
it("rolls up bottom-up, reopens ancestors and only timestamps real transitions", () => {
  const plans = [plan("a"), plan("b", "a"), plan("c", "b", "done")];
  const rolled = rollupPlans(plans, now);
  expect(rolled.map((p) => p.state)).toEqual(["done", "done", "done"]);
  expect(rollupPlans(rolled, "2026-09-11T00:00:00Z")).toEqual(rolled);
  rolled[2].state = "todo";
  const reopened = rollupPlans(rolled, now);
  expect(reopened.map((p) => p.state)).toEqual(["todo", "todo", "todo"]);
  expect(reopened[0].completedAt).toBeUndefined();
});
it("does not activate imported parents or complete empty sets", () => {
  const plans = [
    { ...plan("a"), importedEvent: true },
    plan("b", "a", "done"),
    plan("c"),
    { ...plan("d", "c"), importedEvent: true },
  ];
  expect(rollupPlans(plans, now).map((p) => p.state)).toEqual([
    "todo",
    "done",
    "todo",
    "todo",
  ]);
  expect(directOutcomeProgress([{ ...plan("a"), importedEvent: true }], goal)).toEqual({
    current: 0,
    target: 0,
    value: 0,
  });
  expect(
    rollupPlans([plan("a", null, "done"), { ...plan("b", "a"), importedEvent: true }], now)[0]
      .state,
  ).toBe("done");
});
it("matches the entire goal identity and excludes disconnected outcomes", () => {
  const plans = [
    plan("a", null, "done"),
    { ...plan("b"), goal: { ...goal, id: "other" } },
    { ...plan("c"), goal: { ...goal, disconnected: true } },
  ];
  expect(directOutcomeProgress(plans, goal)).toEqual({
    current: 1,
    target: 1,
    value: 1,
  });
  expect(directOutcomeProgress(plans, { rel: goal.rel })).toEqual({
    current: 0,
    target: 0,
    value: 0,
  });
});
it("filters one level using inclusive month ranges and descendant paths", () => {
  const plans: TaskPlan[] = [
    {
      ...plan("a"),
      schedule: { precision: "month", start: "2026-08", end: "2026-08" },
    },
    {
      ...plan("b", "a"),
      schedule: { precision: "day", start: "2026-09-30", end: "2026-10-01" },
    },
    plan("unscheduled"),
    {
      ...plan("outside"),
      schedule: { precision: "month", start: "2026-11", end: "2026-11" },
    },
  ];
  expect(
    branchPlans(plans, goal, null, "2026-09").map((row) => [
      row.plan.id,
      row.descendantInMonth,
    ]),
  ).toEqual([
    ["a", true],
    ["unscheduled", false],
  ]);
  expect(branchPlans(plans, goal, "a", "2026-09")[0].plan.id).toBe("b");
  expect(branchPlans(plans, goal, "a", "2026-10")[0].plan.id).toBe("b");
  expect(
    branchPlans(plans, goal, null, null).map((row) => row.plan.id),
  ).toEqual(["a", "unscheduled", "outside"]);
});
it("keeps a path to an unscheduled descendant outside its ancestor's month", () => {
  const plans: TaskPlan[] = [
    {
      ...plan("a"),
      schedule: { precision: "month", start: "2026-08", end: "2026-08" },
    },
    plan("b", "a"),
  ];
  expect(
    branchPlans(plans, goal, null, "2026-09").map((row) => row.plan.id),
  ).toEqual(["a"]);
});
it.each(
  [
    [plan("a", "b"), plan("b", "a")],
    [plan("a"), plan("a")],
    [plan("a", "missing")],
    [plan("a"), { ...plan("b", "a"), goal: null }],
  ].map((plans) => ({ plans })),
)(
  "rejects invalid trees instead of recursing or silently dropping data",
  ({ plans }) => {
    expect(() => rollupPlans(plans, now)).toThrow();
    expect(() => branchPlans(plans, goal, null, null)).toThrow();
  },
);
