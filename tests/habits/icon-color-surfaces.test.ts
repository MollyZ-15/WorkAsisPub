import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitCard from "@/components/habits/HabitCard";
import GoalCard from "@/components/goals/GoalCard";
import GoalsCard from "@/components/dashboard/GoalsCard";
import HabitStrip from "@/components/taskbook/HabitStrip";
import RelatedHabits from "@/components/taskbook/RelatedHabits";
import WeekBoard from "@/components/taskbook/WeekBoard";
import GoalRail from "@/components/taskbook/GoalRail";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import type { GoalItem } from "@/lib/hooks/useGoals";
import type { VaultStore } from "@/lib/vault/store";

const data = vi.hoisted(() => ({ habits: [] as HabitViewItem[], goals: [] as GoalItem[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: data.habits, saveDefinition: vi.fn() }) }));
vi.mock("@/lib/goals/progress", () => ({ listGoalsWithProgress: async () => data.goals.map(goal => ({ goal, progress: goal.progress })) }));

const today = "2026-09-14";
const detailHref = (id: string) => `/habits/${id}`;
const render = renderToStaticMarkup;

it.each([
  [undefined, "#F3E8FF", "#8B5CF6"],
  ["green", "#DCF5E5", "#2F9E63"],
  ["#eef2ff:#123456", "#eef2ff", "#123456"],
])("renders saved tint %s or violet consistently across goal and habit surfaces", async (iconTint, bg, fg) => {
  const habit: HabitViewItem = { id: "h_read0001", name: "Read", icon: "book", iconTint, freq: "daily", doneToday: true, streak: 0, monthRate: 0, week: [], promptForNote: false };
  const goal: GoalItem = { rel: "g", year: 2026, title: "Read", icon: "target", iconTint, category: "Work", status: "active", progress: { value: 0.5, current: 1, target: 2 } };
  data.habits = [habit];
  data.goals = [goal];
  const surfaces = {
    management: render(React.createElement(HabitCard, { habit, photos: [], onToggle() {}, onEdit() {}, async onSaveNote() {}, async onUploadPhoto() {} })),
    allGoals: render(React.createElement(GoalCard, { goal })),
    dashboard: render(await GoalsCard({ store: {} as VaultStore, db: "unused", today, year: 2026 })),
    day: render(React.createElement(HabitStrip, { habits: [habit, { ...habit, id: "h_water001", quantity: "q_water001" }], date: today, detailHref })),
    related: render(React.createElement(RelatedHabits, { habits: [habit], today, detailHref })),
    week: render(React.createElement(WeekBoard, { days: [today, "2026-09-15"], today, plans: [], busy: false, onPickDate() {}, onDropPlan() {}, renderPlan: () => null })),
    rail: render(React.createElement(GoalRail, {
      rail: "goals", onRail() {}, goals: [goal], order: { categories: [], goals: {} }, busy: false,
      sortMode: false, onToggleSort() {}, onSelectGoal() {}, onSaveOrder() {}, onMoveGoal() {}, onCreateGoal() {},
      today, poolItems: [], onQuickAdd() {}, onClaim() {}, onEditPlan() {}, onRemovePool() {},
    })),
  };
  for (const [surface, html] of Object.entries(surfaces)) {
    const chips = [...html.matchAll(/<span[^>]*style="[^"]*background:([^;]+);color:([^";]+)"[^>]*><svg/g)];
    expect(chips.length, surface).toBe(surface === "week" ? 0 : surface === "day" ? 2 : 1);
    for (const chip of chips) expect.soft([chip[1], chip[2]], surface).toEqual([bg, fg]);
  }
  expect(surfaces.dashboard).toContain('style="color:#28456C;background:#D3E5FF"');
  expect(surfaces.allGoals).toContain('style="width:50%"');
  expect(surfaces.management).toContain("bg-[var(--primary)] text-white");
  expect(surfaces.week).not.toContain("Read 打卡");
});
