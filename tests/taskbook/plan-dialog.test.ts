import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import PlanDialog from "@/components/taskbook/PlanDialog";
import type { TaskPlan } from "@/lib/taskbook/types";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate() {} }), default: () => ({ data: undefined, error: undefined, mutate() {} }) }));
vi.mock("@/lib/hooks/useGoals", () => ({ useGoalOptions: () => [] }));

const plan: TaskPlan = { id: "task", title: "Read", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "day", start: "2026-09-16", end: "2026-09-16" } };
function render(schedule = plan.schedule) {
  return renderToStaticMarkup(React.createElement(PlanDialog, { plan: { ...plan, schedule }, onClose() {}, async onSave() {} }));
}
it("uses a one-line notes field and a calendar schedule picker without a completion field", () => {
  const html = render();
  expect(html).toContain('rows="1"');
  expect(html).toContain("排期（可选）");
  expect(html).toContain('aria-label="上个月"');
  expect(html).not.toContain("完成状态");
  expect(html).not.toContain(">放弃草稿</button>");
  expect(html).toContain("取消");
});
it("matches the final shared shell and puts its heading before the compact switch", () => {
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { plan, creating: true, onClose() {}, async onSave() {} }));
  for (const token of ["max-w-[620px]", "max-h-[85dvh]", "sticky top-0", "创建任务"]) expect(html).toContain(token);
  expect(html).not.toContain('aria-label="关闭"');
  expect(html.slice(html.indexOf("<header"), html.indexOf("</header>"))).toContain("创建任务");
  expect(html.indexOf("<header")).toBeLessThan(html.indexOf('aria-label="新增类型"'));
  expect(html).not.toContain("记一笔");
  expect(html).not.toContain("shadow-[0_-8px");
  expect(html).toContain("bg-transparent");
});
it("shows the calendar picker directly before goal without advanced controls", () => {
  const html = render({ precision: "none" });
  expect(html.indexOf("排期（可选）")).toBeLessThan(html.indexOf('aria-label="关联目标"'));
  expect(html).not.toContain("高级选项");
  expect(html).not.toContain("排期精度");
  expect(html).toContain("md:text-xs");
});
it("keeps legacy month precision on month inputs and shows an unscheduled plan as an empty calendar", () => {
  expect(render({ precision: "month", start: "2026-08", end: "2026-10" })).toContain('type="month"');
  const unscheduled = render({ precision: "none" });
  expect(unscheduled).toContain('aria-label="上个月"');
  expect(unscheduled).not.toContain('aria-pressed="true"');
});
it.each([true, false])("omits DDL and internal scheduling explanations when creating=%s", creating => {
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { plan, creating, onClose() {}, async onSave() {} }));
  for (const text of ["高级选项", "排期精度", 'aria-label="DDL"', "层级与日期独立", "不搬移完成历史"]) expect(html).not.toContain(text);
});
it("shows a nonnegative quantity amount only when quantity entry is enabled", () => {
  const html = renderToStaticMarkup(React.createElement(PlanDialog, { plan: { ...plan, amount: 5 }, quantity: true, quantityUnit: "km", onClose() {}, async onSave() {} }));
  expect(html).toContain('aria-label="任务数量"');
  expect(html).toContain('min="0"');
  expect(html).toContain('value="5"');
  expect(html).toContain('class="whitespace-nowrap">km</span>');
  expect(render()).not.toContain('aria-label="任务数量"');
});
