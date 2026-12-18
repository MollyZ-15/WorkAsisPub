import { expect, it } from "vitest";
import { dueOn, parseHabitFrequency } from "@/lib/habits/frequency";

it("checks Monday-based weekdays and leaves flexible schedules unrestricted", () => {
  expect(dueOn({ weekdays: [0, 4] }, "2026-09-14")).toBe(true);
  expect(dueOn({ weekdays: [0, 4] }, "2026-09-15")).toBe(false);
  expect(dueOn({ weekdays: [6] }, "2026-09-20")).toBe(true);
  expect(dueOn({ freq: 3 }, "2026-09-15")).toBe(true);
  expect(dueOn({ weekdays: [], monthdays: [] }, "2026-09-15")).toBe(true);
});

it("clamps missing monthdays to month end, including leap years", () => {
  for (const date of ["2026-02-28", "2024-02-29", "2026-04-30", "2026-01-31"]) {
    expect(dueOn({ monthdays: [31] }, date)).toBe(true);
  }
  expect(dueOn({ monthdays: [28, 29, 30, 31] }, "2026-02-28")).toBe(true);
  expect(dueOn({ monthdays: [31] }, "2024-02-28")).toBe(false);
  expect(dueOn({ monthdays: [1, 15] }, "2026-09-15")).toBe(true);
  expect(dueOn({ monthdays: [1, 15] }, "2026-09-16")).toBe(false);
});

it("strict mode preserves accepted API shapes and rejects fractional counts", () => {
  expect(parseHabitFrequency(2, "strict")).toBe(2);
  expect(parseHabitFrequency({ type: "weekly" }, "strict")).toEqual({ type: "weekly" });
  expect(parseHabitFrequency(2.4, "strict")).toBeNull();
  expect(parseHabitFrequency({ type: "monthly", count: 0 }, "strict")).toBeNull();
});

it("tolerant mode retains index rounding and daily defaults", () => {
  expect(parseHabitFrequency(2.4, "tolerant")).toEqual({ freqType: "weekly", freqCount: 2 });
  expect(parseHabitFrequency({ type: "monthly", count: -1 }, "tolerant")).toEqual({ freqType: "monthly", freqCount: 1 });
  expect(parseHabitFrequency("broken", "tolerant")).toEqual({ freqType: "daily", freqCount: 1 });
});
