import { expect, it } from "vitest";
import { archiveSortDate, compareArchiveEntries, displayArchiveMonth } from "@/components/timeline/archive-sort";
import { relForReviewId } from "@/lib/review/period";

it("orders by the final covered day and resolves equal days period-first", () => {
  const entries = [
    { kind: "diary" as const, id: "2026-12-31" },
    { kind: "diary" as const, id: "2026-12-27" },
    { kind: "week" as const, id: "2026-12-W4" },
    { kind: "year" as const, id: "2026" },
    { kind: "month" as const, id: "2026-12" },
    { kind: "week" as const, id: "2026-12-W5" },
  ];
  expect(entries.sort(compareArchiveEntries).map(e => e.id)).toEqual([
    "2026","2026-12","2026-12-W5","2026-12-31","2026-12-W4","2026-12-27"
  ]);
  expect(archiveSortDate("week","2026-12-W4")).toBe("2026-12-27");
  expect(archiveSortDate("month","2024-02")).toBe("2024-02-29");
  expect(archiveSortDate("year","2026")).toBe("2026-12-31");
});

it("uses the end month and year only for display while preserving actual file paths", () => {
  expect(displayArchiveMonth("week","2026-W36")).toBe("2026-09");
  expect(displayArchiveMonth("week","2026-W53")).toBe("2027-01");
  expect(archiveSortDate("week","2026-W53")).toBe("2027-01-03");
  expect(displayArchiveMonth("week","2026-12-W5")).toBe("2026-12");
  expect(displayArchiveMonth("week","2027-01-W1")).toBe("2027-01");
  for (const domain of ["life","work"] as const) {
    expect(relForReviewId("2026-W53",domain)).toBe(`${domain==="work"?"Work":"Personal"}/Reviews/2026/12/2026-W53.md`);
    expect(relForReviewId("2027-01-W1",domain)).toBe(`${domain==="work"?"Work":"Personal"}/Reviews/2027/01/2027-01-W1.md`);
  }
});
