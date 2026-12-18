import dayjs from "dayjs";

// Shared by client editors and server-side storage. Keep this module browser-safe.
export function monthId(date: string): string {
  return date.slice(0, 7);
}

/** Weeks start on Monday; W1 contains the first day of the month. */
export function weekId(date: string): string {
  const d = dayjs(date);
  const first = d.startOf("month");
  const offset = (first.day() + 6) % 7;
  const w = Math.floor((d.date() - 1 + offset) / 7) + 1;
  return `${d.format("YYYY-MM")}-W${w}`;
}

/** Dates in a month-local week, in order. Invalid IDs return an empty array. */
export function datesOfWeek(id: string): string[] {
  const match = /^(\d{4}-(?:0[1-9]|1[0-2]))-W([1-6])$/.exec(id);
  if (!match) return [];
  const [, month, week] = match;
  const first = dayjs(`${month}-01`);
  const offset = (first.day() + 6) % 7;
  const monday = 1 + (Number(week) - 1) * 7 - offset;
  const from = Math.max(1, monday);
  const to = Math.min(first.daysInMonth(), monday + 6);
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) =>
    `${month}-${String(from + i).padStart(2, "0")}`,
  );
}

/** 月 id 覆盖的全部日期。非法 id 返回空数组。 */
export function datesOfMonth(id: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(id)) return [];
  const daysInMonth = dayjs(`${id}-01`).daysInMonth();
  const out: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    out.push(`${id}-${String(d).padStart(2, "0")}`);
  }
  return out;
}
