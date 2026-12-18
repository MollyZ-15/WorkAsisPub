import { describe, expect, it } from "vitest";
import {
  calendarDays,
  readContext,
  contextHref,
  moveItem,
  shiftSchedule,
  taskbookDayHref,
} from "@/lib/taskbook/context";

describe("taskbook browsing and scheduling", () => {
  it("uses a valid date as the month anchor when a deep link omits month", () => {
    expect(readContext(new URLSearchParams("date=2026-08-03&tier=month"), "2026-09-16"))
      .toMatchObject({ date: "2026-08-03", month: "2026-08", exec: "month" });
  });
  it("does not infer day precision for month-only or unscheduled plans", () => {
    for (const schedule of [{ precision: "none" } as const, { precision: "month", start: "2026-09", end: "2026-10" } as const]) {
      expect(() => shiftSchedule(schedule, "2026-09-10")).toThrow(/editor/i);
    }
  });
  it("round trips goal, branch and calendar context in a safe local URL", () => {
    const context = readContext(
      new URLSearchParams(
        "goal=Personal%2FGoals%2Fg.md&parent=p&month=2026-09&view=week&mode=arrange&workspace=habits",
      ),
      "2026-09-10",
    );
    expect(
      readContext(
        new URL(contextHref(context), "https://local.test").searchParams,
        "2026-09-10",
      ),
    ).toEqual(context);
    expect(context.goal).toBe("Personal/Goals/g.md");
  });
  it("rejects invalid dates and unknown modes", () => {
    const context = readContext(
      new URLSearchParams("month=2026-99&date=2026-02-31&view=bad"),
      "2026-09-10",
    );
    expect(context.month).toBe("2026-09");
    expect(context.date).toBe("2026-09-10");
    expect(context.view).toBe("list");
  });
  it("builds Monday-first month, week and day calendars", () => {
    expect(calendarDays("2026-09-10", "month")).toHaveLength(35);
    expect(calendarDays("2026-09-10", "month")[0]).toBe("2026-08-31");
    expect(calendarDays("2026-09-10", "week")).toEqual([
      "2026-09-07",
      "2026-09-08",
      "2026-09-09",
      "2026-09-10",
      "2026-09-11",
      "2026-09-12",
      "2026-09-13",
    ]);
    expect(calendarDays("2026-09-10", "day")).toEqual(["2026-09-10"]);
  });
  it("moves a date range without mutating its source", () => {
    const schedule = {
      precision: "day" as const,
      start: "2026-09-10",
      end: "2026-09-12",
    };
    expect(shiftSchedule(schedule, "2026-10-01")).toEqual({
      precision: "day",
      start: "2026-10-01",
      end: "2026-10-03",
    });
    expect(schedule.start).toBe("2026-09-10");
  });
  it("reorders without dropping items or mutating priority", () => {
    expect(moveItem(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });
});

describe("tier alias for the day page", () => {
  it("maps tier=day|week|month onto exec", () => {
    const read = (query: string) =>
      readContext(new URLSearchParams(query), "2026-09-14");
    expect(read("date=2026-09-01&tier=day").exec).toBe("today");
    expect(read("date=2026-09-01&tier=week").exec).toBe("week");
    expect(read("date=2026-09-01&tier=month").exec).toBe("month");
    expect(read("date=2026-09-01&tier=week").date).toBe("2026-09-01");
  });
  it("falls back to today+day for invalid or missing tier/date", () => {
    const read = (query: string) =>
      readContext(new URLSearchParams(query), "2026-09-14");
    expect(read("date=2026-02-30&tier=bogus")).toMatchObject({
      date: "2026-09-14",
      exec: "today",
    });
    expect(read("tier=bogus").exec).toBe("today");
    expect(read("").exec).toBe("today");
    expect(read("tier=week").date).toBe("2026-09-14");
  });
  it("prefers an explicit exec over tier and never emits tier in hrefs", () => {
    const context = readContext(
      new URLSearchParams("exec=month&tier=week&date=2026-09-01"),
      "2026-09-14",
    );
    expect(context.exec).toBe("month");
    const roundTrip = readContext(
      new URL(contextHref(context), "https://local.test").searchParams,
      "2026-09-14",
    );
    expect(roundTrip).toEqual(context);
    expect(contextHref(context)).not.toContain("tier=");
  });
  it("builds day-page hrefs with tier=day", () => {
    expect(taskbookDayHref("2026-09-13")).toBe(
      "/taskbook?date=2026-09-13&tier=day",
    );
  });
});
