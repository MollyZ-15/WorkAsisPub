import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import GoalRail from "@/components/taskbook/GoalRail";

vi.mock("next/navigation", () => ({ usePathname: () => "/work/taskbook" }));

it("links from the work taskbook to the work goal overview", () => {
  const html = renderToStaticMarkup(React.createElement(GoalRail, {
    rail: "goals",
    onRail: vi.fn(),
    goals: [],
    order: { categories: [], goals: {} },
    busy: false,
    sortMode: false,
    onToggleSort: vi.fn(),
    onSelectGoal: vi.fn(),
    onSaveOrder: vi.fn(),
    onMoveGoal: vi.fn(),
    onCreateGoal: vi.fn(),
    today: "2026-10-18",
    poolItems: [],
    onQuickAdd: vi.fn(),
    onClaim: vi.fn(),
    onEditPlan: vi.fn(),
    onRemovePool: vi.fn(),
  }));

  expect(html).toContain("所有目标与归档");
  expect(html).toContain('href="/work/goals?returnTo=%2Fwork%2Ftaskbook"');
});
