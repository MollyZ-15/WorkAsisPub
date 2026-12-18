import { describe, expect, it } from "vitest";
import { formatCount } from "@/lib/format";

describe("formatCount", () => {
  it("formats integers with thousands separators", () => {
    expect(formatCount(41000)).toBe("41,000");
    expect(formatCount(7)).toBe("7");
  });

  it("keeps one decimal for fractions", () => {
    expect(formatCount(2.5)).toBe("2.5");
  });
});
