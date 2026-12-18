import { describe, expect, it } from "vitest";
import { datesOfMonth, datesOfWeek, monthId, weekId } from "@/lib/dates";

describe("browser-safe plan dates", () => {
  it.each([
    ["2026-09-01", "2026-09-W1"],
    ["2026-09-06", "2026-09-W1"],
    ["2026-09-07", "2026-09-W2"],
    ["2026-09-30", "2026-09-W5"],
    ["2026-10-01", "2026-10-W1"],
    ["2027-01-01", "2027-01-W1"],
    ["2024-02-29", "2024-02-W5"],
  ])("maps %s to its month-local week", (date, week) => {
    expect(weekId(date)).toBe(week);
    expect(monthId(date)).toBe(week.slice(0, 7));
    expect(datesOfWeek(week)).toContain(date);
  });

  it("clips partial weeks to their month and preserves date order", () => {
    expect(datesOfWeek("2026-09-W1")).toEqual([
      "2026-09-01", "2026-09-02", "2026-09-03",
      "2026-09-04", "2026-09-05", "2026-09-06",
    ]);
    expect(datesOfWeek("2026-09-W5")).toEqual([
      "2026-09-28", "2026-09-29", "2026-09-30",
    ]);
  });

  it.each(["invalid", "2026-09", "2026-09-W0", "2026-09-W6"])(
    "returns no dates for %s", (id) => {
      expect(datesOfWeek(id)).toEqual([]);
    },
  );
});

describe("datesOfMonth", () => {
  it("返回当月全部日期", () => {
    const dates = datesOfMonth("2026-09");
    expect(dates.length).toBe(30);
    expect(dates[0]).toBe("2026-09-01");
    expect(dates[dates.length - 1]).toBe("2026-09-30");
  });
  it("非法 id 返回空数组", () => {
    expect(datesOfMonth("2026-09-W1")).toEqual([]);
    expect(datesOfMonth("2026-9")).toEqual([]);
  });
});
