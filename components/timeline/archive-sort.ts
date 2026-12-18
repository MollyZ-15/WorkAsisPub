import { reviewWeekDates } from "@/lib/review/period";

export type ArchiveKind = "diary" | "week" | "month" | "year";

/**
 * 存档列表的排序日期键:周复盘落在当周最后一天
 * (如 10.05–10.11 的周复盘排在 10.11 日记之后),其余按 id 本身。
 */
export function archiveSortDate(kind: ArchiveKind, id: string): string {
  return kind === "week" ? (reviewWeekDates(id).at(-1) ?? id) : id;
}

/** 倒序比较器;排序键相同时按 id 字典序,保证日记排在同日周复盘之前。 */
export function compareArchiveEntries(
  a: { kind: ArchiveKind; id: string },
  b: { kind: ArchiveKind; id: string },
): number {
  return (
    archiveSortDate(b.kind, b.id).localeCompare(archiveSortDate(a.kind, a.id)) ||
    a.id.localeCompare(b.id)
  );
}
