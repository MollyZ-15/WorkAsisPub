import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitCard from "@/components/habits/HabitCard";
import type { HabitViewItem } from "@/lib/hooks/useHabits";

it.each<{ schedule: Partial<HabitViewItem>; label: string }>([
  { schedule: { weekdays: [5] }, label: "每周六" },
  { schedule: { weekdays: [0, 6] }, label: "每周一、日" },
  { schedule: { monthdays: [1, 15, 31] }, label: "每月1、15、31号" },
  { schedule: { freq: "daily" }, label: "每天" },
  { schedule: { freq: 2 }, label: "每周 2 次" },
  { schedule: { freq: { type: "weekly", count: 3 } }, label: "每周 3 次" },
  { schedule: { freq: { type: "monthly", count: 2 } }, label: "每月 2 次" },
  { schedule: { weekdays: [], monthdays: [], freq: 1 }, label: "每周 1 次" },
])("card labels the stored schedule as $label rather than the API fallback", ({ schedule, label }) => {
  const habit: HabitViewItem = {
    id: "h_call0001", name: "Call", icon: "phone", freq: "daily",
    doneToday: false, streak: 0, monthRate: 0, week: [], promptForNote: false,
    ...schedule,
  };
  const html = renderToStaticMarkup(React.createElement(HabitCard, {
    habit, photos: [], onToggle: vi.fn(), onEdit: vi.fn(),
    onSaveNote: vi.fn(), onUploadPhoto: vi.fn(),
  }));
  const heading = html.match(/<a\b[^>]*>([\s\S]*?)<\/a>/)?.[1];
  expect(heading).toContain(label);
  if (label !== "每天") expect(heading).not.toContain("每天");
});
