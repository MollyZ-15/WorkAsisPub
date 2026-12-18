import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MonthBoard from "@/components/taskbook/MonthBoard";
import PlanMenu from "@/components/taskbook/PlanMenu";
import PlanDialog from "@/components/taskbook/PlanDialog";
import type { TaskPlan } from "@/lib/taskbook/types";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));

const plan: TaskPlan = { id: "one", title: "Read", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "day", start: "2026-09-16", end: "2026-09-16" } };
it("renders calendar previews instead of interactive task rows", () => {
  const html = renderToStaticMarkup(React.createElement(MonthBoard, { month: "2026-09", today: "2026-09-16", plans: [plan], onPickDate() {}, onDropPlan() {}, renderPlan: () => React.createElement("input", { type: "checkbox" }) }));
  expect(html).not.toContain('type="checkbox"');
  expect(html).toContain("Read");
});
it("offers deletion and schedule clearing but not task cancellation", () => {
  const html = renderToStaticMarkup(React.createElement(PlanMenu, { plan, derived: false, busy: false, compact: true, onWrite() {}, onEdit() {} }));
  expect(html).toContain("删除计划");
  expect(html).toContain("取消排期");
  expect(html).not.toContain("取消计划");
});
it("offers task and record modes in unified creation", () => {
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { plan, creating: true, onClose() {}, async onSave() {} }));
  expect(html).toContain('aria-label="新增类型"');
  expect(html).toContain("记录");
  expect(html).toContain('aria-label="关联目标"');
});
it("keeps ancestry in calendar labels and distinguishes goal markers", () => {
  const parent = { ...plan, id: "parent", title: "Course parent", goal: { rel: "course" } };
  // MonthBoard 是泛型的；createElement 会把泛型组件实例化到约束上，所以这里显式给出 T。
  // 这也正是 Life 真实调用方的形状：颜色键的出处是 goal.rel，由调用方传进去。
  const html = renderToStaticMarkup(React.createElement(MonthBoard<TaskPlan>, { month: "2026-09", today: "2026-09-16", plans: [parent, { ...plan, parentId: "parent", goal: parent.goal }, { ...plan, id: "other", goal: { rel: "running" } }], onPickDate() {}, onDropPlan() {}, renderPlan: () => null, markerKey: (p: TaskPlan) => p.goal?.rel }));
  expect(html).toContain("属于：Course parent");
  const colors = [...html.matchAll(/data-goal-marker="[^"]*"[^>]*style="([^"]*)"/g)].map(m => m[1]);
  expect(new Set(colors).size).toBe(2);
});
