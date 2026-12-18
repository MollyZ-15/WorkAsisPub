import { describe, expect, it } from "vitest";
import { periodSummary } from "@/lib/taskbook/summary";
import type { TaskPlan } from "@/lib/taskbook/types";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PeriodSummary from "@/components/taskbook/PeriodSummary";

const plan = (id: string, extra: Partial<TaskPlan> = {}): TaskPlan => ({
  id, title: id, notes: "", goal: null, parentId: null, state: "todo",
  schedule: { precision: "day", start: "2026-09-01", end: "2026-09-30" }, ...extra,
});
const period = { from: "2026-09-28", to: "2026-10-04" };

describe("period summary", () => {
  it("separates actual completion dates from current scheduled progress across months", () => {
    const result = periodSummary([
      plan("early", { state: "done", completedAt: "2026-09-27T23:59:59Z" }),
      plan("start", { state: "done", completedAt: "2026-09-28T00:00:00+08:00" }),
      plan("end", { state: "done", completedAt: "2026-10-04T23:59:59Z", schedule: { precision: "none" } }),
      plan("late", { state: "done", completedAt: "2026-10-05T00:00:00Z", schedule: { precision: "none" } }),
      plan("range"),
    ], period);
    expect(result).toMatchObject({ actual: 2, planned: 3, completed: 2, remaining: 1, ratio: 2 / 3 });
    expect(result.next).toMatchObject({ plan: { id: "range" }, date: "2026-09-28" });
  });

  it("excludes imported subtrees, disconnected goals and pool", () => {
    const result = periodSummary([
      plan("event", { importedEvent: true }), plan("child", { parentId: "event", state: "done", completedAt: "2026-09-28T00:00:00Z" }),
      plan("pool", { inPool: true }), plan("disconnected", { goal: { rel: "gone", disconnected: true } }),
      plan("import", { importedEvent: true }), plan("mapped"), plan("valid"),
    ], period, new Set(["mapped"]));
    expect(result).toMatchObject({ actual: 0, planned: 1, completed: 0, remaining: 1 });
    expect(result.next?.plan.id).toBe("valid");
  });

  it("never turns parent windows into obligations or duplicates spanning leaves", () => {
    const result = periodSummary([
      plan("parent"), plan("unscheduled", { parentId: "parent", schedule: { precision: "none" } }),
      plan("range"), plan("month", { schedule: { precision: "month", start: "2026-09", end: "2026-10" } }),
    ], period);
    expect(result.planned).toBe(2);
    expect(result.next?.plan.id).toBe("range");
    expect(periodSummary([plan("month", { schedule: { precision: "month", start: "2026-09", end: "2026-10" } })], period).next).toBeNull();
  });

  it("keeps undated done history honest and excludes reopened completions", () => {
    const result = periodSummary([plan("old", { state: "done" }), plan("reopened", { completedAt: "2026-09-28T12:00:00Z" })], period);
    expect(result).toMatchObject({ actual: 0, unknownCompletionDates: 1, planned: 2, completed: 1, remaining: 1 });
    expect(periodSummary([], period)).toMatchObject({ actual: 0, planned: 0, remaining: 0, ratio: null, next: null });
  });

  it("retains root contribution identities, dates, types and incompatible units without summing", () => {
    const done = { state: "done" as const, completedAt: "2026-10-01T12:00:00Z", goal: { rel: "goal" } };
    const plans = [
      plan("count", { ...done, contribution: { source: "event:practice" } }),
      plan("steps", { ...done, parentId: "count" }),
      plan("pages", { ...done, amount: 5, contribution: { source: "quantity:pages" } }),
      plan("km", { ...done, amount: 3, contribution: { source: "quantity:km" } }),
      plan("legacy", { ...done, amount: 99 }),
      plan("undated", { ...done, completedAt: undefined, amount: 99, contribution: { source: "quantity:pages" } }),
      plan("outside", { ...done, completedAt: "2026-09-27T12:00:00Z", contribution: { source: "event:practice" } }),
    ];
    const quantities = [{ id: "pages", name: "Reading", unit: "pages" }, { id: "km", name: "Running", unit: "km" }];
    const result = periodSummary(plans, period, new Set(), quantities);
    expect(result.gains).toMatchObject([
      { id: "task:count", taskId: "count", kind: "count", value: 1, unit: "次", date: "2026-10-01" },
      { id: "task:pages", taskId: "pages", kind: "quantity", value: 5, unit: "pages" },
      { id: "task:km", taskId: "km", kind: "quantity", value: 3, unit: "km" },
    ]);
    expect(result.gains).toHaveLength(3);
    plans[2].amount = 2;
    expect(periodSummary(plans, period, new Set(), quantities).gains[1].value).toBe(2);
    plans[2].state = "todo";
    expect(periodSummary(plans, period, new Set(), quantities).gains).toHaveLength(2);
  });

  it("does not invent a unit when quantity definitions are unavailable", () => {
    const result = periodSummary([plan("q", { goal: { rel: "g" }, state: "done", completedAt: "2026-09-28T00:00:00Z", amount: 0, contribution: { source: "quantity:q" } })], period);
    expect(result.gains[0]).toMatchObject({ value: 0, unit: null });
  });

  it("aggregates display gains per goal and source while retaining canonical contributions", () => {
    const done = { state: "done" as const, completedAt: "2026-10-01T12:00:00Z", goal: { rel: "reading" }, contribution: { source: "quantity:pages" } };
    const result = periodSummary([plan("one", { ...done, amount: 0.1 }), plan("two", { ...done, amount: 0.2 }), plan("other", { ...done, goal: { rel: "other" }, amount: 5 }), plan("count", { ...done, contribution: { source: "event:practice" } })], period, new Set(), [{ id: "pages", name: "Pages", unit: "页" }]);
    expect(result.gains).toHaveLength(4);
    expect(result.goalGains).toMatchObject([
      { goalRel: "reading", source: "quantity:pages", value: 0.3, unit: "页" },
      { goalRel: "other", source: "quantity:pages", value: 5, unit: "页" },
      { goalRel: "reading", source: "event:practice", value: 1, unit: "次" },
    ]);
    const html = renderToStaticMarkup(React.createElement(PeriodSummary, { summary: result, view: "week", onPickDate: () => {}, goalNames: { reading: "阅读", other: "其他" } }));
    expect(html).toContain("阅读 +0.3页");
    expect(html).toContain("周 · 9/28–10/4");
    expect(html).not.toContain("数量贡献");
    expect(html).toContain("md:grid-cols-2");
    expect(html).toContain("md:max-w-[220px]");
    expect(html).toContain("h-[5px]");
  });
});
