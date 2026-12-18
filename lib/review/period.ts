import dayjs from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek";
import { datesOfWeek, monthId, weekId } from "@/lib/dates";
import { reviewsRoot } from "@/lib/domain-data";
import type { Domain } from "@/lib/mode";

dayjs.extend(isoWeek);

export type ReviewKind = "week" | "month" | "year";

/** Use one ISO week ID at month boundaries, keeping existing IDs for other weeks. */
export function reviewWeekId(date: string): string {
  const monday = dayjs(date).startOf("isoWeek");
  const sunday = monday.add(6, "day");
  if (monday.month() === sunday.month()) return weekId(date);
  return `${monday.isoWeekYear()}-W${String(monday.isoWeek()).padStart(2, "0")}`;
}

/** A legacy ID still describes exactly the dates its saved review covered. */
export function reviewWeekDates(id: string): string[] {
  const iso = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(id);
  if (!iso) return datesOfWeek(id);
  const monday = dayjs(`${iso[1]}-01-04`).startOf("isoWeek").add(Number(iso[2]) - 1, "week");
  if (reviewWeekId(monday.format("YYYY-MM-DD")) !== id) return [];
  return Array.from({ length: 7 }, (_, i) => monday.add(i, "day").format("YYYY-MM-DD"));
}

export function reviewPeriodId(kind: ReviewKind, date: string): string {
  if (kind === "week") return reviewWeekId(date);
  return kind === "month" ? monthId(date) : date.slice(0, 4);
}

export function fullWeekForFragment(id: string): string | null {
  const days = datesOfWeek(id);
  if (days.length === 0 || days.length === 7) return null;
  return reviewWeekId(days[0]);
}

export function reviewKindOf(id: string): ReviewKind | null {
  if (/^\d{4}$/.test(id)) return "year";
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(id)) return "month";
  return reviewWeekDates(id).length > 0 ? "week" : null;
}

export function reviewArchiveMonth(id: string): string {
  const start = id.startsWith("-W", 4) ? reviewWeekDates(id)[0] ?? id : id;
  return start.slice(0, 7);
}

/** Confirmed review path, using the Monday's directory for a full cross-month week. */
export function relForReviewId(id: string, domain: Domain = "life"): string {
  const kind = reviewKindOf(id);
  if (kind === null) throw new Error(`非法的复盘 id: ${id}`);
  const root = reviewsRoot(domain);
  if (kind === "year") return `${root}/${id}/${id}.md`;
  const month = reviewArchiveMonth(id);
  return `${root}/${month.slice(0, 4)}/${month.slice(5, 7)}/${id}.md`;
}
