import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import GoalRail from "@/components/taskbook/GoalRail";
import HabitStrip from "@/components/taskbook/HabitStrip";
import HabitsCard from "@/components/dashboard/HabitsCard";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: vi.fn() }) }));
vi.mock("@/lib/hooks/useHabits", () => ({
  useHabits: () => ({ habits: [{ name: "Read", icon: "book", freq: "daily", streak: 0, doneToday: false }], check: vi.fn(), uncheck: vi.fn() }),
}));

it.each(["goals", "pool"] as const)("keeps %s rail buttons visually stable during a task write", (rail) => {
  const props: React.ComponentProps<typeof GoalRail> = {
    rail, onRail: vi.fn(), goals: [], order: { categories: [], goals: {} },
    busy: false, sortMode: false, onToggleSort: vi.fn(), onSelectGoal: vi.fn(),
    onSaveOrder: vi.fn(), onMoveGoal: vi.fn(), onCreateGoal: vi.fn(),
    today: "2026-09-11", onQuickAdd: vi.fn(), onClaim: vi.fn(), onEditPlan: vi.fn(), onRemovePool: vi.fn(),
    poolItems: [{ id: "idea", title: "Idea", notes: "", parentId: null, goal: null, state: "todo", schedule: { precision: "none" }, inPool: true }],
  };
  const idle = renderToStaticMarkup(React.createElement(GoalRail, props));
  const busy = renderToStaticMarkup(React.createElement(GoalRail, { ...props, busy: true }));
  const lockedButtons = busy.match(/<button\b[^>]*disabled=""[^>]*>/g) ?? [];
  expect(lockedButtons.length).toBeGreaterThan(0);
  for (const button of lockedButtons) expect(button).not.toMatch(/disabled:opacity-/);
  expect(busy.replaceAll(' disabled=""', "")).toBe(idle);
});

it("does not tie all homepage circle opacity to the shared disabled lock", () => {
  const html = renderToStaticMarkup(React.createElement(HabitsCard, { date: "2026-09-11", week: [], total: 1 }));
  const circle = html.match(/<button\b[^>]*aria-pressed="false"[^>]*>/)![0];
  expect(circle).not.toMatch(/disabled:opacity-/);
});

it("does not tie all taskbook habit opacity to the shared disabled lock", () => {
  const html = renderToStaticMarkup(React.createElement(HabitStrip, {
    habits: [{ name: "Read", icon: "book", freq: "daily", streak: 0, doneToday: false }] as React.ComponentProps<typeof HabitStrip>["habits"],
    date: "2026-09-11", detailHref: (name: string) => `/habits/${name}`,
  }));
  expect(html.match(/<button\b[^>]*>/)![0]).not.toMatch(/disabled:opacity-/);
});
