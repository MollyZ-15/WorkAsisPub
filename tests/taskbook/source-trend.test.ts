import { expect, it } from "vitest";
import { sourceProgressSeries } from "@/lib/taskbook/source-progress";
import type { JournalEntry, JournalSeries } from "@/lib/goals/journal";

function record(id: string, kind: "bbdc" | "library", date: string, value: number): JournalEntry {
  return { date, source: id, text: id, excerpt: id, start: 0, end: 0, snapshot: "", targets: ["goal"], links: [], measurements: [], simpleList: false, revisions: [], editable: false,
    automatic: { recordId: id, kind, factDate: date, value, unit: kind === "library" ? "本" : "词", label: kind, href: "/library" } };
}
it.each(["bbdc", "library"] as const)("groups %s by day and includes all seven records, not a journal page", kind => {
  const rows = Array.from({ length: 7 }, (_, i) => record(`r${i}`, kind, i < 2 ? "2026-09-10" : `2026-09-${10 + i}`, 1));
  const series = sourceProgressSeries(rows);
  expect(series[0].points).toHaveLength(6);
  expect(series[0].points[0]).toMatchObject({ date: "2026-09-10", value: 2 });
  expect(series[0].points.reduce((sum, p) => sum + p.value, 0)).toBe(7);
});
it("keeps unrelated goals separate even when their units match", () => {
  const a = record("a", "bbdc", "2026-09-10", 2), b = record("b", "bbdc", "2026-09-10", 3);
  b.targets = ["other"];
  expect(sourceProgressSeries([a, b])).toHaveLength(2);
});
it("merges global task contributions only with their own goal and unit", () => {
  const a = record("a", "bbdc", "2026-09-10", 2), b = record("b", "bbdc", "2026-09-10", 3);
  b.targets = ["other"];
  const tasks = [{ goalRel: "goal", name: "tasks", unit: "词", points: [{ date: "2026-09-10", value: 5, source: "task:a", start: 0 }] }];
  expect(sourceProgressSeries([a, b], tasks).map(s => s.points[0].value)).toEqual([7, 3]);
});
