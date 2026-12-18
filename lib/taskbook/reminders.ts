import type { TaskPlan } from "./types";

export function recentReminders(plans: TaskPlan[], today: string, appleEvents: string[] = []) {
  const last = new Date(`${today}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 6);
  const until = last.toISOString().slice(0, 10);
  const calendars = new Set(appleEvents);
  const unique = new Map(plans.map(plan => [plan.id, plan]));
  return [...unique.values()].flatMap(plan => {
    const s = plan.schedule;
    const calendar = calendars.has(plan.id);
    if (s.precision !== "day" || plan.inPool || (!calendar && plan.state !== "todo")) return [];
    if (calendar ? s.end < today || s.start > until : !plan.ddl || s.end > until) return [];
    return [{ plan, calendar, date: calendar ? (s.start < today ? today : s.start) : s.end }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}
