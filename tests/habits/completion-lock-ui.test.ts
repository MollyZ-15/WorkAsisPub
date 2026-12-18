import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import dayjs from "dayjs";
import HabitCard from "@/components/habits/HabitCard";
import CheckInCalendar from "@/components/habits/detail/CheckInCalendar";
import HabitStrip from "@/components/taskbook/HabitStrip";
import HabitsCard from "@/components/dashboard/HabitsCard";

const { habits } = vi.hoisted(() => ({ habits: [{ id: "h_read0001", name: "Read", icon: "book", freq: "daily", doneToday: true, completionSources: ["health"], streak: 1, monthRate: 1, week: [], promptForNote: false }] }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits, check: vi.fn(), uncheck: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));

it.each(["card", "strip", "dashboard"])("%s renders a locked toggle with a visible source and explanation", kind => {
  const habit = { ...habits[0], freq: "daily" as const };
  const element = kind === "card" ? React.createElement(HabitCard, { habit, photos: [], onToggle: vi.fn(), onEdit: vi.fn(), onSaveNote: vi.fn(), onUploadPhoto: vi.fn() })
    : kind === "strip" ? React.createElement(HabitStrip, { habits: [habit], date: "2026-01-10", detailHref: () => "/habits/Read" })
    : React.createElement(HabitsCard, { date: "2026-01-10", week: [], total: 0 });
  const html = renderToStaticMarkup(element);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>/);
  expect(html).toContain("Apple 健康");
  expect(html).toContain("不可手动取消");
  // 首页卡片压缩后不再展示来源文字，仅 aria/title 保留；详情卡与 taskbook 条仍可见
  if (kind !== "dashboard") expect(html.replace(/<[^>]*>/g, "")).toContain("Apple 健康");
  if (kind === "card") expect(html).toContain("补一句备注");
});

it("calendar locks only sourced days, labels the source, and keeps manual days cancellable", () => {
  const today = dayjs().format("YYYY-MM-DD");
  const html = renderToStaticMarkup(React.createElement(CheckInCalendar, {
    history: [{ date: today, done: true, note: "" }], completionSourcesByDate: { [today]: ["health"] }, onToggle: vi.fn(),
  }));
  const cell = html.match(new RegExp(`<button[^>]*aria-label="${today}[^>]*>`))?.[0];
  expect(cell).toContain('disabled=""');
  expect(cell).toContain("Apple 健康");
  expect(cell).toContain("不可手动取消");
  const manual = renderToStaticMarkup(React.createElement(CheckInCalendar, { history: [{ date: today, done: true, note: "" }], onToggle: vi.fn() }));
  expect(manual.match(new RegExp(`<button[^>]*aria-label="${today}[^>]*>`))?.[0]).not.toContain('disabled=""');
});

it.each([true, false])("manual-only card stays actionable (done=%s)", doneToday => {
  const html = renderToStaticMarkup(React.createElement(HabitCard, { habit: { ...habits[0], freq: "daily", doneToday, completionSources: [] }, photos: [], onToggle: vi.fn(), onEdit: vi.fn(), onSaveNote: vi.fn(), onUploadPhoto: vi.fn() }));
  const toggle = html.match(/<button[^>]*aria-pressed="(?:true|false)"[^>]*>/)?.[0];
  expect(toggle).toBeDefined();
  expect(toggle).not.toContain('disabled=""');
  expect(html).not.toContain("不可手动取消");
});
