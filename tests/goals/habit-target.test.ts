import { expect, it } from "vitest";
import { habitTarget } from "@/lib/habits/frequency";

it("counts inclusive daily dates and prorates flexible weeks once", () => {
  expect(habitTarget({ freq: "daily" }, "2026-09-01", "2026-09-10")).toBe(10);
  expect(habitTarget({ freq: 3 }, "2026-09-01", "2026-09-10")).toBe(5);
  expect(habitTarget({ freq: 3 }, "2026-09-01", "2026-09-14")).toBe(6);
});

it("prorates each calendar month using its actual length before rounding", () => {
  expect(habitTarget({ freq: { type: "monthly", count: 4 } }, "2026-02-01", "2026-02-28")).toBe(4);
  expect(habitTarget({ freq: { type: "monthly", count: 4 } }, "2026-01-25", "2026-02-07")).toBe(2);
  expect(habitTarget({ freq: "daily" }, "2024-02-01", "2024-02-29")).toBe(29);
});

it("counts fixed due dates, deduplicating clamped month-end dates", () => {
  expect(habitTarget({ weekdays: [0, 2, 4] }, "2026-09-01", "2026-09-10")).toBe(4);
  expect(habitTarget({ monthdays: [28, 30, 31] }, "2026-02-01", "2026-02-28")).toBe(1);
  expect(habitTarget({ weekdays: [0] }, "2026-09-01", "2026-09-01")).toBe(0);
  expect(habitTarget({}, "2026-09-10", "2026-09-01")).toBeNull();
  expect(habitTarget({}, "2026-02-30", "2026-03-10")).toBeNull();
});
