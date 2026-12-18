import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { calendarPlansOnDate, plansOnDate } from "@/lib/taskbook/plans";
import MonthBoard from "@/components/taskbook/MonthBoard";
import CalendarPreview from "@/components/taskbook/CalendarPreview";
import type { TaskPlan } from "@/lib/taskbook/types";

const plan = (id: string, patch: Partial<TaskPlan> = {}): TaskPlan => ({
  id, title: id, goal: null, parentId: null, notes: "", state: "todo",
  schedule: { precision: "day", start: "2026-09-15", end: "2026-09-17" }, ...patch,
});

it("projects actual leaf date ranges, not parent spans or month/undated obligations", () => {
  const plans = [plan("parent"), plan("child", { parentId: "parent" }),
    plan("month", { schedule: { precision: "month", start: "2026-09", end: "2026-10" } }),
    plan("undated", { schedule: { precision: "none" } }), plan("done", { state: "done" })];
  for (const date of ["2026-09-15", "2026-09-16", "2026-09-17"]) {
    expect(calendarPlansOnDate(plans, date).map(p => p.id)).toEqual(["child", "done"]);
  }
  expect(calendarPlansOnDate(plans, "2026-09-14")).toEqual([]);
  expect(calendarPlansOnDate(plans, "2026-09-18")).toEqual([]);
  expect(plansOnDate(plans, "2026-09-16").map(p => p.id)).toEqual(["parent", "child", "done"]);
});

it("keeps a parent out even when its only child is outside the date", () => {
  expect(calendarPlansOnDate([plan("parent"), plan("child", { parentId: "parent", schedule: { precision: "none" } })], "2026-09-16")).toEqual([]);
});

it("month cells cap task previews at three and expose the remaining count", () => {
  const html = renderToStaticMarkup(React.createElement(MonthBoard, {
    month: "2026-09", today: "2026-09-16", plans: [1, 2, 3, 4, 5].map(n => plan(`task-${n}`, { schedule: { precision: "day", start: "2026-09-16", end: "2026-09-16" } })),
    onPickDate: () => {}, onDropPlan: () => {},
    renderPlan: p => React.createElement("article", { key: p.id, "data-plan-id": p.id }, p.title),
  }));
  expect((html.match(/data-plan-id=/g) ?? []).length).toBe(3);
  expect(html).toContain("+2 项");
});

it("renders complete month rows with styled blanks and an empty span lane on every date", () => {
  const html = renderToStaticMarkup(React.createElement(MonthBoard, {
    month: "2026-09", today: "2026-09-16", selectedDate: "2026-09-16", plans: [],
    onPickDate: () => {}, onDropPlan: () => {}, renderPlan: () => null,
  }));
  expect((html.match(/data-calendar-blank/g) ?? []).length).toBe(5);
  expect((html.match(/data-span-lane/g) ?? []).length).toBe(30);
  expect(html.indexOf('data-weekday-labels')).toBeLessThan(html.indexOf('aria-label="月历"'));
  for (const style of ["rounded-[14px]", "border-[#f0edf6]", "gap-[2px]", "md:gap-[3px]", "min-h-[52px]", "bg-[#fcfbfd]", "underline-offset-[5px]", "bg-[#f2eeff]"]) expect(html).toContain(style);
});

it("shows provided event time without inventing a time on all-day previews", () => {
  const event = plan("meeting", { importedEvent: true });
  const props = { plan: event, plans: [event], date: "2026-09-16", onPickDate: () => {} };
  const html = renderToStaticMarkup(React.createElement(CalendarPreview, { ...props, eventTime: "14:30" }));
  expect(html).toContain("14:30 meeting");
  expect(html).toContain("h-[20px]");
  expect(html).toContain("w-[3px]");
  expect(html).toContain('draggable="false"');
  expect(renderToStaticMarkup(React.createElement(CalendarPreview, props))).not.toContain("00:00");
});
