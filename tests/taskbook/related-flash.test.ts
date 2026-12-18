import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitStrip from "@/components/taskbook/HabitStrip";
import RelatedHabits from "@/components/taskbook/RelatedHabits";
import GoalRail from "@/components/taskbook/GoalRail";
import ClaimForm from "@/components/taskbook/ClaimForm";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import type { TaskPlan } from "@/lib/taskbook/types";

const data = vi.hoisted(() => ({ plans: [] as TaskPlan[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", async (importOriginal) => ({
  ...await importOriginal<typeof import("swr")>(),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ saveDefinition: vi.fn() }) }));
vi.mock("@/lib/hooks/useMedia", () => ({ useDayMedia: () => ({ media: [], upload: vi.fn() }) }));
vi.mock("@/lib/hooks/useTaskbook", () => ({
  useTaskbook: () => ({
    data: { document: { plans: data.plans, order: { categories: [], goals: {} }, receipts: {} }, etag: "e1" },
    error: undefined,
    isLoading: false,
    mutate: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const habits = ["Read", "Walk", "Water"].map((name, index) => ({
  id: `h_habit00${index}`, name, icon: "book", freq: "daily" as const, streak: 0, doneToday: false, promptForNote: false,
  week: [false, false, false, false, false, false, false], monthRate: 0,
  ...(name === "Water" ? { quantity: "ml", quantityTotal: 100 } : {}),
}));

it("renders related habits as linked cadence and current-period rows, not full action cards", () => {
  const html = renderToStaticMarkup(React.createElement(RelatedHabits, {
    habits: [{ ...habits[0], freq: 3, periodKind: "weekly", periodCount: 1, periodTarget: 3 }],
    today: "2026-09-11", source: "habit:h_habit000", detailHref: id => `/habits/${id}?returnTo=taskbook`,
  }));
  expect(html).toContain("每周 3 次 · 本周 1/3");
  expect(html).toContain("计量来源");
  expect(html).toContain('href="/habits/h_habit000?returnTo=taskbook"');
  expect(html).not.toContain("<button");
  expect(html).not.toContain("<input");
});

it.each([
  { schedule: { weekdays: [5] }, today: "2026-09-19", doneToday: false, label: "每周六 · 今日待完成" },
  { schedule: { weekdays: [5] }, today: "2026-09-19", doneToday: true, label: "每周六 · 今日已完成" },
  { schedule: { weekdays: [5] }, today: "2026-09-18", doneToday: false, label: "每周六 · 今日无需打卡" },
  { schedule: { weekdays: [5] }, today: "2026-09-18", doneToday: true, label: "每周六 · 今日额外完成" },
  { schedule: { weekdays: [0, 6] }, today: "2026-09-20", doneToday: false, label: "每周一、日 · 今日待完成" },
  { schedule: { monthdays: [15, 31] }, today: "2026-09-30", doneToday: false, label: "每月15、31号 · 今日待完成" },
  { schedule: { monthdays: [15] }, today: "2026-09-15", doneToday: true, label: "每月15号 · 今日已完成" },
  { schedule: { monthdays: [15] }, today: "2026-09-16", doneToday: false, label: "每月15号 · 今日无需打卡" },
  { schedule: { monthdays: [15] }, today: "2026-09-16", doneToday: true, label: "每月15号 · 今日额外完成" },
])("uses fixed schedule status instead of daily fallback: $label", ({ schedule, today, doneToday, label }) => {
  const html = renderToStaticMarkup(React.createElement(RelatedHabits, {
    habits: [{ ...habits[0], ...schedule, doneToday, periodKind: "daily", periodCount: Number(doneToday), periodTarget: 1 }],
    today, detailHref: id => `/habits/${id}`,
  }));
  expect(html).toContain(label);
  expect(html).not.toContain("每天");
});

it.each([
  { freq: "daily" as const, label: "每天 · 今日 0/1" },
  { freq: { type: "monthly" as const, count: 5 }, label: "每月 5 次 · 本月 0/5" },
])("preserves flexible labels: $label", ({ freq, label }) => {
  const html = renderToStaticMarkup(React.createElement(RelatedHabits, {
    habits: [{ ...habits[0], freq }], today: "2026-09-19", detailHref: id => `/habits/${id}`,
  }));
  expect(html).toContain(label);
});

it.each([
  { name: "HabitStrip", Component: HabitStrip },
  { name: "RelatedHabits", Component: RelatedHabits },
])("keeps each habit tint when completion changes its sorted position ($name)", ({ Component }) => {
  // HabitStrip 用 date、RelatedHabits 用 today;两个都传,各自取用。
  const Strip = Component as React.ComponentType<{
    habits: typeof habits;
    detailHref: (name: string) => string;
  } & Record<string, unknown>>;
  const render = (done: boolean) => renderToStaticMarkup(React.createElement(Strip, {
    habits: habits.map((habit, index) => ({ ...habit, doneToday: index === 0 && done })),
    date: "2026-09-11", today: "2026-09-11", detailHref: (name: string) => `/habits/${name}`,
  }));
  const colors = (html: string) => Object.fromEntries(
    [...html.matchAll(/<span\b[^>]*style="([^"]*background:[^"]*)"[^>]*>[^]*?<\/svg><\/span>(?:<div[^>]*><p[^>]*>)?(Read|Walk|Water)/g)]
      .map((match) => [match[2], match[1]]),
  );
  const idle = render(false);
  const completed = render(true);
  expect(Object.keys(colors(idle))).toHaveLength(3);
  expect(completed.indexOf("Walk")).toBeLessThan(completed.indexOf("Read"));
  expect(colors(completed)).toEqual(colors(idle));
  expect(colors(render(false))).toEqual(colors(idle));
});

it("locks reorder buttons without fading except at list boundaries", () => {
  const props: React.ComponentProps<typeof GoalRail> = {
    rail: "goals", onRail: vi.fn(), goals: ["A", "B", "C"].map((title) => ({
      title, rel: title, year: 2026, status: "active", category: "Work",
      progress: { value: 0, current: 0, target: 1 },
    })), order: { categories: [], goals: {} }, busy: false, sortMode: true,
    onToggleSort: vi.fn(), onSelectGoal: vi.fn(), onSaveOrder: vi.fn(),
    onMoveGoal: vi.fn(), onCreateGoal: vi.fn(), today: "2026-09-11", poolItems: [],
    onQuickAdd: vi.fn(), onClaim: vi.fn(), onEditPlan: vi.fn(), onRemovePool: vi.fn(),
  };
  const buttons = (busy: boolean) => [...renderToStaticMarkup(React.createElement(GoalRail, { ...props, busy }))
    .matchAll(/<button\b[^>]*aria-label="[ABC] [^"]+"[^>]*>/g)].map((match) => match[0]);
  const idle = buttons(false);
  const pending = buttons(true);
  expect(idle).toHaveLength(6);
  pending.forEach((button, index) => {
    expect(button).toContain('disabled=""');
    expect(button).not.toContain("disabled:opacity-");
    expect(button.replace(' disabled=""', "")).toBe(idle[index].replace(' disabled=""', ""));
    expect(button.includes("opacity-30")).toBe(index === 0 || index === 5);
    expect(idle[index].includes('disabled=""')).toBe(index === 0 || index === 5);
  });
});

it("keeps claim confirmation visually stable while busy still locks it", () => {
  const render = (busy: boolean) => renderToStaticMarkup(React.createElement(ClaimForm, {
    today: "2026-09-11", goals: [], busy, onConfirm: vi.fn(), onCancel: vi.fn(),
  }));
  const pending = render(true);
  expect(pending.match(/<button\b[^>]*disabled=""[^>]*>/g)).toHaveLength(1);
  expect(pending).not.toContain("disabled:opacity-");
  expect(pending.replace(' disabled=""', "")).toBe(render(false));
});

function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}

it("preserves dashboard row identity on completion and still refreshes changed content", () => {
  const base: TaskPlan = {
    id: "t_read0001", goal: null, parentId: null, title: "Read", notes: "",
    schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" }, state: "todo",
  };
  const row = (next: TaskPlan) => {
    data.plans = [next];
    let tree: React.ReactNode;
    function Capture() { tree = TodayPlansCard({ date: "2026-09-11" }); return null; }
    renderToStaticMarkup(React.createElement(Capture));
    return elements(tree).find((element) => element.type === "li")!;
  };
  const initial = row(base);
  // 「已完成只留当天」:没有 completedAt 的已完成计划不再显示,当天完成的才留(可撤销)
  const done = row({ ...base, state: "done", completedAt: "2026-09-11T09:00:00.000Z" });
  expect(done.key).toBe(initial.key);
  expect(renderToStaticMarkup(done)).toContain("line-through");
  const renamed = row({ ...base, title: "Updated" });
  expect(renamed.key).toBe(initial.key);
  const html = renderToStaticMarkup(renamed);
  expect(html).toContain("Updated");
  expect(html).not.toContain(">Read<");
});
