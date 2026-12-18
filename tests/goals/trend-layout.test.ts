import { expect, it } from "vitest";
import { areaPath, barPath, formatTick, linePath, niceDomain, smoothPath, thinIndices, yTicks } from "@/lib/goals/trend-layout";

it("pads a flat domain so identical values still plot", () => {
  const d = niceDomain(0, 0);
  expect(d.lo).toBeLessThan(0);
  expect(d.hi).toBeGreaterThan(0);
  expect(d.step).toBeGreaterThan(0);
  const d2 = niceDomain(54.2, 54.2);
  expect(d2.lo).toBeLessThan(54.2);
  expect(d2.hi).toBeGreaterThan(54.2);
});

it("snaps the domain to clean steps covering the data", () => {
  const d = niceDomain(53.4, 54.2);
  expect(d.lo).toBeLessThanOrEqual(53.4);
  expect(d.hi).toBeGreaterThanOrEqual(54.2);
  const ticks = yTicks(d.lo, d.hi, d.step);
  expect(ticks.length).toBeGreaterThanOrEqual(3);
  expect(ticks.length).toBeLessThanOrEqual(8);
  expect(ticks[0]).toBe(d.lo);
  expect(ticks[ticks.length - 1]).toBe(d.hi);
  for (const t of ticks) expect(Number.isFinite(t)).toBe(true);
});

it("handles negative-spanning and large domains without fp noise", () => {
  const d = niceDomain(-3, 7);
  expect(d.lo).toBeLessThanOrEqual(-3);
  expect(d.hi).toBeGreaterThanOrEqual(7);
  expect(String(d.lo)).not.toContain("e");
  const big = niceDomain(1_970_000, 2_180_000);
  expect(big.lo).toBeLessThanOrEqual(1_970_000);
  expect(big.hi).toBeGreaterThanOrEqual(2_180_000);
});

it("formats ticks compactly", () => {
  expect(formatTick(53.5)).toBe("53.5");
  expect(formatTick(197)).toBe("197");
  expect(formatTick(2180000)).toBe("218万");
  expect(formatTick(20500)).toBe("2.05万");
  expect(formatTick(123000000)).toBe("1.23亿");
  expect(formatTick(-5000)).toBe("-5000");
});

it("thins label indices but always keeps both ends", () => {
  expect(thinIndices(3)).toEqual([0, 1, 2]);
  expect(thinIndices(1)).toEqual([0]);
  const idx = thinIndices(40);
  expect(idx.length).toBeLessThanOrEqual(6);
  expect(idx[0]).toBe(0);
  expect(idx[idx.length - 1]).toBe(39);
  expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  expect(new Set(idx).size).toBe(idx.length);
});

it("builds smooth, line and area paths", () => {
  const pts = [{ x: 0, y: 100 }, { x: 50, y: 40 }, { x: 100, y: 60 }];
  expect(smoothPath([])).toBe("");
  expect(smoothPath([pts[0]])).toBe("M0,100");
  const s = smoothPath(pts);
  expect(s).toMatch(/^M0,100C/);
  expect(s).not.toContain("NaN");
  expect(linePath(pts)).toBe("M0,100L50,40L100,60");
  const a = areaPath(pts, 160);
  expect(a).toContain("L100,160L0,160Z");
  expect(a).not.toContain("NaN");
});

it("builds top-rounded bars with a minimum visible height", () => {
  const d = barPath(10, 40, 160, 20);
  expect(d).toContain("Q");
  expect(d.endsWith("Z")).toBe(true);
  expect(d).not.toContain("NaN");
  const flat = barPath(10, 160, 160, 20);
  expect(flat).not.toContain("NaN");
  expect(flat).toContain("158"); // 最小 2px 高度
});
