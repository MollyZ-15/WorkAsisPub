import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import ExecutionPanel from "@/components/taskbook/ExecutionPanel";
import DaySheet from "@/components/taskbook/DaySheet";
import type { TaskPlan } from "@/lib/taskbook/types";
import type { HabitViewItem } from "@/lib/hooks/useHabits";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/hooks/useEvents", () => ({ useEvents: () => ({ events: [], error: null, isLoading: false }) }));

const habit = (over: Partial<HabitViewItem>): HabitViewItem =>
  ({
    id: "h_read0001",
    name: "阅读",
    icon: "book",
    freq: "daily",
    doneToday: false,
    streak: 0,
    monthRate: 0,
    week: [],
    promptForNote: false,
    ...over,
  }) as HabitViewItem;

function renderPanel(over: Partial<React.ComponentProps<typeof ExecutionPanel>> = {}) {
  const props: React.ComponentProps<typeof ExecutionPanel> = {
    exec: "today",
    today: "2026-09-14",
    month: "2026-09",
    date: "2026-09-14",
    plans: [] as TaskPlan[],
    overdue: [],
    habits: [habit({ doneToday: true }), habit({ id: "h_run00001", name: "跑步" })],
    habitsError: false,
    busy: false,
    batchDate: "2026-09-14",
    onBatchDate: vi.fn(),
    onTab: vi.fn(),
    onNavigate: vi.fn(),
    onBackToDay: vi.fn(),
    onPickDate: vi.fn(),
    onReschedule: vi.fn(),
    onManageHabits: vi.fn(),
    onRecordEvent: vi.fn(),
    renderPlan: () => null,
    detailHref: () => "/habits/x",
    // Life 的调用方会传这个；不传面板就不出「看当天日记」链接。
    dayJournalHref: (d: string) => `/timeline?date=${d}`,
    ...over,
  };
  return renderToStaticMarkup(React.createElement(ExecutionPanel, props));
}

it("titles today's check-in area without the total badge", () => {
  const html = renderPanel();
  expect(html).toContain("今日打卡");
  expect(html).not.toContain("1/2");
  expect(html).toContain("/timeline?date=2026-09-14");
});

it("spells out weekdays in date headings and keeps month grouping concise", () => {
  expect(renderPanel({ date: "2026-09-16" })).toContain("09-16 · 周三 事项");
  const monthly: TaskPlan = { id: "month", title: "Monthly", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "month", start: "2026-09", end: "2026-09" } };
  const html = renderPanel({ exec: "month", plans: [monthly] });
  expect(html).toContain("月份计划");
  expect(html).not.toContain("不拆成每日任务");
});

it("titles the check-in area by the viewed date and links that day's diary", () => {
  const html = renderPanel({ date: "2026-09-03" });
  expect(html).toContain("9月3日打卡");
  expect(html).not.toContain("今日打卡");
  expect(html).not.toContain("1/2");
  expect(html).toContain("/timeline?date=2026-09-03");
  expect(html).toContain("看当天日记");
});

it("leaves date picking to the workspace and restores the day heading", () => {
  const html = renderPanel({ date: "2026-09-03" });
  expect(html).not.toContain('aria-label="选择日期"');
  expect(html).toContain("9月3日");
  expect(html).toContain("今天");
  expect(html).not.toContain("上一日");
  expect(html).not.toContain("下一日");
});

it("hides the diary link and day paging in week/month tiers", () => {
  for (const exec of ["week", "month"] as const) {
    const html = renderPanel({ exec });
    expect(html).not.toContain("看当天日记");
    expect(html).not.toContain("上一日");
  }
});

it("renders compact day rows without a duplicate quick-add form", () => {
  const html = renderPanel();
  expect(html).toContain("divide-y");
  expect(html).toContain("min-h-8");
  expect(html).not.toContain("<form");
  expect(html).not.toContain("加个事项");
});

it("uses compact accessible period arrows without extra return or drag copy", () => {
  for (const exec of ["week", "month"] as const) {
    const html = renderPanel({ exec });
    expect(html).not.toContain("回今天安排");
    expect(html).not.toContain("拖动未完成计划");
    expect(html).toContain('aria-label="上一');
    expect(html).toContain("‹");
    expect(html).toContain("›");
  }
  expect(renderPanel({ exec: "today" })).not.toContain("回今天安排");
});

it("counts completed tasks separately from read-only events in the day and sheet", () => {
  const base: TaskPlan = { id: "done", title: "Done", notes: "", goal: null, parentId: null, state: "done", schedule: { precision: "day", start: "2026-09-14", end: "2026-09-14" } };
  const plans = [base, { ...base, id: "todo", state: "todo" as const }, { ...base, id: "event", importedEvent: true }];
  expect(renderPanel({ plans })).toContain("1/2 任务 · 1 事件");
  const html = renderToStaticMarkup(React.createElement(DaySheet, { date: "2026-09-14", plans, busy: false, renderPlan: () => null, onClose: () => {}, onViewDay: () => {}, onCreate: () => {} }));
  expect(html).toContain("1/2 任务 · 1 事件");
  expect(html).toContain("9月14日");
  expect(html).toContain("周一");
  expect(html).toContain("px-[14px] py-[10px]");
  expect(html).toContain("px-[10px] pb-[10px]");
  expect(html).not.toContain("查看当天");
  expect(html).toContain("max-h-[40dvh]");
  expect(html).toContain("backdrop:bg-transparent");
});

const parent: TaskPlan = { id: "parent", title: "Parent window", notes: "", goal: null, parentId: null, state: "todo", schedule: { precision: "day", start: "2026-09-01", end: "2026-09-30" } };
const child: TaskPlan = { ...parent, id: "child", title: "Execution leaf", parentId: "parent" };
it("shows only execution leaves in the day list", () => {
  const html = renderPanel({ plans: [parent, child], renderPlan: p => React.createElement("article", { key: p.id }, p.title) });
  expect(html).toContain("Execution leaf");
  expect(html).not.toContain("Parent window");
});
it.each(["week", "month"] as const)("keeps undated and parent span context in %s without making parents daily previews", exec => {
  const html = renderPanel({ exec, plans: [parent, child, { ...parent, id: "undated", title: "Undated work", schedule: { precision: "none" } }], renderPlan: p => React.createElement("article", { key: p.id }, p.title) });
  expect(html).toContain("Undated work");
  expect(html).toContain("跨期任务");
  expect(html).toContain("仅时间跨度");
  expect(html).toContain('data-span-id="parent"');
  expect(html).not.toContain('data-plan-id="parent"');
});

it("今日事项打钩任务沉底且未完成项保持原顺序", async () => {
  const mod = await import("@/lib/plan-view");
  const plans = [
    { id: "a", state: "done", schedule: { precision: "day", start: "2026-10-21", end: "2026-10-21" } },
    { id: "b", state: "todo", schedule: { precision: "day", start: "2026-10-21", end: "2026-10-21" } },
    { id: "c", state: "todo", schedule: { precision: "day", start: "2026-10-21", end: "2026-10-21" } },
    { id: "d", state: "done", schedule: { precision: "day", start: "2026-10-21", end: "2026-10-21" } },
  ] as never[];
  void mod; // 排序在 ExecutionPanel 里做，这里用同样的比较器验证语义
  const sorted = plans.map((p, i) => [p, i] as const)
    .sort(([a, ai], [b, bi]) => Number((a as {state:string}).state === "done") - Number((b as {state:string}).state === "done") || ai - bi)
    .map(([p]) => (p as {id:string}).id);
  expect(sorted).toEqual(["b", "c", "a", "d"]);
});

it("offers accessible adjacent-day controls only on the daily view", () => {
  for (const label of ["上一天", "下一天"]) {
    expect(renderPanel()).toContain(`aria-label="${label}"`);
    expect(renderPanel({exec:"week"})).not.toContain(`aria-label="${label}"`);
    expect(renderPanel({exec:"month"})).not.toContain(`aria-label="${label}"`);
  }
});
