import { describe, expect, it } from "vitest";
import { isOverduePlan } from "@/lib/taskbook/overdue";
import type { TaskPlan } from "@/lib/taskbook/types";

const TODAY = "2026-09-14";

const plan = (over: Partial<TaskPlan>): TaskPlan => ({
  id: "p1",
  goal: null,
  parentId: null,
  title: "事项",
  notes: "",
  schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" },
  state: "todo",
  ...over,
});

describe("isOverduePlan", () => {
  it("昨天未完成的日计划算逾期;今天及以后不算", () => {
    expect(isOverduePlan(plan({}), TODAY)).toBe(true);
    expect(isOverduePlan(plan({ schedule: { precision: "day", start: TODAY, end: TODAY } }), TODAY)).toBe(false);
    expect(isOverduePlan(plan({ schedule: { precision: "day", start: "2026-09-15", end: "2026-09-15" } }), TODAY)).toBe(false);
  });

  it("已完成/无日期的计划不算逾期", () => {
    expect(isOverduePlan(plan({ state: "done" }), TODAY)).toBe(false);
    expect(isOverduePlan(plan({ schedule: { precision: "none" } }), TODAY)).toBe(false);
  });

  it("月计划按月比较:上月逾期,当月不逾期", () => {
    expect(isOverduePlan(plan({ schedule: { precision: "month", start: "2026-08", end: "2026-08" } }), TODAY)).toBe(true);
    expect(isOverduePlan(plan({ schedule: { precision: "month", start: "2026-09", end: "2026-09" } }), TODAY)).toBe(false);
  });

  it("拉取自苹果日历的事件(appleEvents 集合内)永远不算逾期", () => {
    const events = new Set(["p1"]);
    expect(isOverduePlan(plan({}), TODAY, events)).toBe(false);
    expect(isOverduePlan(plan({ id: "p2" }), TODAY, events)).toBe(true);
  });
});
