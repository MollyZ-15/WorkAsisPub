import { describe, expect, it } from "vitest";
import { goalPace } from "@/lib/goals/pace";

// 2026 全年:01-01 → 07-02 恰好 182/364 = 0.5;01-01 → 09-15 为 257/364 ≈ 0.706
const YEAR = { start: "2026-01-01", end: "2026-12-31" };

describe("goalPace", () => {
  it("computes time progress within the period", () => {
    expect(goalPace(0.5, YEAR, "2026-07-02").time).toBeCloseTo(0.5, 5);
  });

  it("flags ahead when progress beats time by >=5pp", () => {
    expect(goalPace(0.8, YEAR, "2026-07-02").badge).toEqual({ direction: "ahead", pp: 30 });
  });

  it("flags behind when progress trails time by >=5pp", () => {
    expect(goalPace(0.2, YEAR, "2026-07-02").badge).toEqual({ direction: "behind", pp: 30 });
  });

  it("stays quiet within ±5pp, threshold inclusive at 5pp", () => {
    expect(goalPace(0.54, YEAR, "2026-07-02").badge).toBeNull();
    expect(goalPace(0.45, YEAR, "2026-07-02").badge).toEqual({ direction: "behind", pp: 5 });
  });

  it("caps over-achievement at 100% for the diff", () => {
    expect(goalPace(1.4, YEAR, "2026-07-02").badge).toEqual({ direction: "ahead", pp: 50 });
  });

  it("shows no badge before the period starts", () => {
    const pace = goalPace(0.9, YEAR, "2025-12-01");
    expect(pace.time).toBe(0);
    expect(pace.badge).toBeNull();
  });

  it("clamps time to 1 after the period ends", () => {
    expect(goalPace(0.3, YEAR, "2027-02-01").time).toBe(1);
  });
});
