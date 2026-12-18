import { expect, it } from "vitest";
import { goalPeriodError } from "@/lib/goals/period";

it("accepts valid periods, including cross-year ones", () => {
  expect(goalPeriodError("2026-01-01", "2026-12-31")).toBeNull();
  expect(goalPeriodError("2026-06-01", "2027-05-31")).toBeNull();
  expect(goalPeriodError("2024-02-29", "2024-03-01")).toBeNull();
});

it("rejects nonexistent dates with an explicit message", () => {
  expect(goalPeriodError("2026-04-31", "2026-12-31")).toContain("不存在的日期");
  expect(goalPeriodError("2026-01-01", "2026-02-29")).toContain("不存在的日期");
  expect(goalPeriodError("2026-13-01", "2026-12-31")).toContain("不存在的日期");
});

it("treats browser-swallowed empty dates the same as nonexistent ones", () => {
  expect(goalPeriodError("", "2026-12-31")).toContain("不存在的日期");
  expect(goalPeriodError("2026-01-01", "")).toContain("不存在的日期");
});

it("rejects reversed periods with a distinct message", () => {
  expect(goalPeriodError("2026-12-31", "2026-01-01")).toBe("周期开始不能晚于结束");
});
