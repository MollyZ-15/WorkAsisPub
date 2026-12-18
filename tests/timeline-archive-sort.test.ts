import { expect, it } from "vitest";
import {
  archiveSortDate,
  compareArchiveEntries,
} from "@/components/timeline/archive-sort";

it("周复盘按当周最后一天参与排序,落在同日日记之后", () => {
  expect(archiveSortDate("week", "2026-10-W2")).toBe("2026-10-11");
  expect(archiveSortDate("week", "2026-10-W1")).toBe("2026-10-04");
  const entries = [
    { kind: "week" as const, id: "2026-10-W2" },
    { kind: "diary" as const, id: "2026-10-10" },
    { kind: "diary" as const, id: "2026-10-11" },
  ];
  expect(entries.sort(compareArchiveEntries).map((e) => e.id)).toEqual([
    "2026-10-11",
    "2026-10-W2",
    "2026-10-10",
  ]);
});

it("日记、月复盘、年复盘的排序键保持 id 本身", () => {
  expect(archiveSortDate("diary", "2026-10-27")).toBe("2026-10-27");
  expect(archiveSortDate("month", "2026-10")).toBe("2026-10");
  expect(archiveSortDate("year", "2026")).toBe("2026");
});
