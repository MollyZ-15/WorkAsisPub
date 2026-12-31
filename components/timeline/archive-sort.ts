import dayjs from "dayjs";
import { reviewWeekDates } from "@/lib/review/period";

export type ArchiveKind = "diary" | "week" | "month" | "year";
type ArchiveEntry = { kind: ArchiveKind; id: string };

/** Display order follows the last covered day, not the file's storage directory. */
export function archiveSortDate(kind: ArchiveKind, id: string): string {
  if (kind === "week") return reviewWeekDates(id).at(-1) ?? id;
  if (kind === "month") return dayjs(id + "-01").endOf("month").format("YYYY-MM-DD");
  if (kind === "year") return id + "-12-31";
  return id;
}

/** Display-only grouping; keep relForReviewId and on-disk archive locations unchanged. */
export function displayArchiveMonth(kind: ArchiveKind, id: string): string {
  return archiveSortDate(kind, id).slice(0, 7);
}

const tieOrder: Record<ArchiveKind, number> = { year: 0, month: 1, week: 2, diary: 3 };

export function compareArchiveEntries(a: ArchiveEntry, b: ArchiveEntry): number {
  return archiveSortDate(b.kind, b.id).localeCompare(archiveSortDate(a.kind, a.id)) ||
    tieOrder[a.kind] - tieOrder[b.kind] || a.id.localeCompare(b.id);
}
