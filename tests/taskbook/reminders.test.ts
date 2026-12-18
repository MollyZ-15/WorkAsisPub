import { expect, it } from "vitest";
import { recentReminders } from "@/lib/taskbook/reminders";
import type { TaskPlan } from "@/lib/taskbook/types";

const plan = (id: string, start: string, end = start, extra: Partial<TaskPlan> = {}): TaskPlan => ({ id, title: id, notes: "", parentId: null, goal: null, state: "todo", schedule: { precision: "day", start, end }, ...extra });
it("selects overdue DDL and seven inclusive days, keeps ongoing calendar, deduplicates IDs", () => {
  const plans = [plan("overdue", "2026-09-01", undefined, { ddl: true }), plan("today", "2026-09-15", undefined, { ddl: true }), plan("last", "2026-09-21", undefined, { ddl: true }), plan("later", "2026-09-22", undefined, { ddl: true }), plan("ordinary", "2026-09-15"), plan("ongoing", "2026-09-01", "2026-09-17"), plan("past", "2026-09-14"), plan("done", "2026-09-15", undefined, { ddl: true, state: "done" })];
  expect(recentReminders([...plans, plans[1]], "2026-09-15", ["ongoing", "past"]).map(x => x.plan.id)).toEqual(["overdue", "today", "ongoing", "last"]);
});
it("uses range end for local deadlines and calendar start for upcoming window", () => {
  expect(recentReminders([plan("range", "2026-09-15", "2026-10-01", { ddl: true }), plan("calendar", "2026-09-20", "2026-10-01")], "2026-09-15", ["calendar"]).map(x => [x.plan.id, x.calendar])).toEqual([["calendar", true]]);
});
it("calendar event reminders do not inherit task completion semantics", () => {
  expect(recentReminders([plan("calendar", "2026-09-15", undefined, { state: "done" })], "2026-09-15", ["calendar"]).map(x => x.plan.id)).toEqual(["calendar"]);
});
