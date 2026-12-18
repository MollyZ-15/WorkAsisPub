import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import GoalTaskTree from "@/components/taskbook/GoalTaskTree";
import PlanMenu from "@/components/taskbook/PlanMenu";
import type { TaskPlan } from "@/lib/taskbook/types";

it("labels folds with completed eligible leaves, not immediate children or parents", () => {
  const plans: TaskPlan[] = [
    { id: "root", parentId: null, state: "todo" },
    { id: "nested", parentId: "root", state: "done" },
    { id: "done", parentId: "nested", state: "done" },
    { id: "todo", parentId: "nested", state: "todo" },
    { id: "other", parentId: "root", state: "done" },
    { id: "event", parentId: "root", state: "done", importedEvent: true },
  ].map(p => ({ title: p.id, notes: "", goal: null, schedule: { precision: "none" }, ...p } as TaskPlan));
  const html = renderToStaticMarkup(React.createElement(GoalTaskTree, { plans, renderPlan: p => p.title }));
  expect(html).toMatch(/aria-label="root 子计划"[^>]*>子计划 2\/3/);
  expect(html).toMatch(/aria-label="nested 子计划"[^>]*>子计划 1\/2/);
  // 2026-10-09:折叠行收紧到 11px/24px,不再占掉一整行高度
  expect(html).toMatch(/aria-label="root 子计划"[^>]*min-h-6[^>]*text-\[11px\]/);
  expect(html.match(/<ul[^>]*>/g)?.slice(1).join("")).not.toContain("divide-y");
});

it("keeps sheet menus in flow and desktop row triggers discoverable by focus", () => {
  const plan: TaskPlan = { id: "p", title: "Task", goal: null, parentId: null, notes: "", state: "todo", schedule: { precision: "none" } };
  const html = renderToStaticMarkup(React.createElement(PlanMenu, { plan, derived: false, busy: false, compact: "row", inline: true, onWrite() {}, onEdit() {} }));
  expect(html).toContain("static");
  expect(html).not.toContain("w-44");
  expect(html).toContain("md:group-hover:opacity-100");
  expect(html).toContain("md:focus-within:opacity-100");
});
