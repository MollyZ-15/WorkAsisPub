import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import IconPicker from "@/components/habits/IconPicker";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import HabitCard from "@/components/habits/HabitCard";
import GoalCard from "@/components/goals/GoalCard";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: [], saveDefinition: vi.fn() }) }));

it("marks the preview fallback swatch selected without requiring a saved tint", () => {
  const html = renderToStaticMarkup(React.createElement(IconPicker, {
    value: "star", suggestFor: "", onChange() {}, onTintChange() {},
  }));
  expect(html).toContain('aria-label="紫色" aria-pressed="true"');
});

it("uses saved icon tints instead of list-position colors on habit and goal cards", () => {
  const habit = renderToStaticMarkup(React.createElement(HabitCard, {
    habit: { id: "h_read0001", name: "Read", icon: "book", iconTint: "#eef2ff:#123456", freq: "daily", doneToday: false, streak: 0, monthRate: 0, week: [], promptForNote: false },
    photos: [], onToggle() {}, onEdit() {}, async onSaveNote() {}, async onUploadPhoto() {},
  }));
  const goal = renderToStaticMarkup(React.createElement(GoalCard, {
    goal: { rel: "g", year: 2026, title: "Read", iconTint: "#eef2ff:#123456", status: "active", progress: { value: 0, current: 0, target: 0 } },
    onEdit() {},
  }));
  for (const html of [habit, goal]) expect(html).toContain("background:#eef2ff;color:#123456");
});

it("previews a saved custom tint with only six preset color controls", () => {
  const html = renderToStaticMarkup(React.createElement(IconPicker, {
    value: "star", suggestFor: "", onChange() {}, tint: "#eef2ff:#123456", onTintChange() {},
  }));
  expect(html).toContain("lucide-star");
  expect(html).toContain("background:#eef2ff;color:#123456");
  expect(html.match(/aria-pressed="false"/g)).toHaveLength(6);
  expect(html).not.toContain('type="color"');
  expect(html).not.toContain("自定义图标颜色");
  for (const label of ["橙色", "蓝色", "粉色", "绿色", "紫色", "琥珀色"]) {
    expect(html).toContain(`aria-label="${label}"`);
  }
});

it("keeps the icon browser closed until the preview button is activated", () => {
  const html = renderToStaticMarkup(React.createElement(IconPicker, {
    value: "star", suggestFor: "阅读", onChange() {}, onTintChange() {},
  }));
  expect(html).toContain('aria-label="当前图标预览" aria-haspopup="dialog" aria-expanded="false"');
  expect(html).not.toContain('title="book-open"');
  expect(html).not.toContain('<input');
});

it("reopens both editors with their persisted custom tint preview but no custom input", () => {
  const common = { onClose() {}, async onSave() {} };
  const habit = renderToStaticMarkup(React.createElement(HabitFormDialog, {
    ...common, initial: { id: "h_read0001", name: "Read", iconTint: "#eef2ff:#123456" },
  }));
  const goal = renderToStaticMarkup(React.createElement(GoalFormDialog, {
    ...common, categories: [], initial: { rel: "g", year: 2026, title: "Read", status: "active", iconTint: "#eef2ff:#123456", progress: { value: 0, current: 0, target: 0 } },
  }));
  for (const html of [habit, goal]) {
    expect(html).toContain("background:#eef2ff;color:#123456");
    expect(html).not.toContain('type="color"');
    expect(html).not.toContain("自定义图标颜色");
  }
});
