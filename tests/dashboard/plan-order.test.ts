import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyDashboardPlanOrder,
  dashboardPlanOrderKey,
  readDashboardPlanOrder,
  reorderDashboardPlanIds,
  sortCompletedLast,
  writeDashboardPlanOrder,
} from "@/lib/dashboard/plan-order";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dashboard plan order", () => {
  it("applies saved ids and appends new plans in taskbook order", () => {
    const plans = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(applyDashboardPlanOrder(plans, ["c", "a"]).map((plan) => plan.id))
      .toEqual(["c", "a", "b"]);
  });

  it("moves only visible todo slots, preserving hidden plans", () => {
    const next = reorderDashboardPlanIds(
      ["overdue", "a", "done", "b", "other-day"],
      ["a", "b"],
      "b",
      "a",
      "before",
    );
    expect(next).toEqual(["overdue", "b", "done", "a", "other-day"]);
  });

  it("sinks completed plans while keeping each group's relative order", () => {
    const plans = [
      { id: "done-1", state: "done" as const },
      { id: "todo-1", state: "todo" as const },
      { id: "done-2", state: "done" as const },
      { id: "todo-2", state: "todo" as const },
    ];
    expect(sortCompletedLast(plans).map((plan) => plan.id))
      .toEqual(["todo-1", "todo-2", "done-1", "done-2"]);
  });

  it("stores a separate preference per domain", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
    writeDashboardPlanOrder("work", ["b", "a"]);
    expect(store.get(dashboardPlanOrderKey("work"))).toBe('["b","a"]');
    expect(readDashboardPlanOrder("work")).toEqual(["b", "a"]);
    expect(readDashboardPlanOrder("life")).toEqual([]);
  });
});
