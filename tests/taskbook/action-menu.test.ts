import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import PlanMenu from "@/components/taskbook/PlanMenu";
import PlanDialog from "@/components/taskbook/PlanDialog";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import type { TaskPlan } from "@/lib/taskbook/types";

const plan: TaskPlan = { id: "leaf", title: "Read", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "day", start: "2026-09-15", end: "2026-09-17" } };
it("offers reopening rather than recompleting a completed parent", () => {
  const html = renderToStaticMarkup(React.createElement(PlanMenu, { plan: { ...plan, state: "done" }, derived: true, busy: false, compact: "row", onWrite() {}, onEdit() {} }));
  expect(html).toContain("重新打开整支");
  expect(html).not.toContain("批量完成整支");
});
vi.mock("@/lib/hooks/useTaskbook", () => ({ useTaskbook: () => ({ data: { document: { plans: [plan] } }, mutate: async () => {}, refresh: async () => {} }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

it("exposes one accessible ASCII more trigger on today's plan instead of remove-today", () => {
  const html = renderToStaticMarkup(React.createElement(TodayPlansCard, { date: "2026-09-15" }));
  expect(html.match(/aria-label="更多操作"/g)).toHaveLength(1);
  expect(html).toMatch(/>\.\.\.<\//);
  expect(html).not.toContain("移出今天");
});

it("offers whole-plan unscheduling and non-cascading deletion in the shared menu", () => {
  const html = renderToStaticMarkup(React.createElement(PlanMenu, { plan, derived: false, busy: false, compact: false, onWrite() {}, onEdit() {} }));
  expect(html).toContain("取消排期");
  expect(html).toContain("删除计划");
});

it("only offers deletion in a persisted plan dialog and explains child protection", () => {
  const props = { plan, onClose() {}, async onSave() {} };
  expect(renderToStaticMarkup(React.createElement(PlanDialog, props))).not.toContain("删除计划");
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { ...props, onDelete: async () => {}, hasChildren: true }));
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>删除计划<\/button>/);
  expect(html).toContain("包含子计划");
});
