import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import PeriodSummary from "@/components/taskbook/PeriodSummary";
import { periodSummary } from "@/lib/taskbook/summary";

const swr = vi.hoisted(() => ({ state: {} as Record<string, unknown>, key: "" }));
vi.mock("swr", () => ({ default: (key: string) => { swr.key = key; return { ...swr.state, mutate: () => {} }; } }));
const period = { from: "2026-09-28", to: "2026-10-04" };
const render = () => renderToStaticMarkup(React.createElement(PeriodSummary, { summary: periodSummary([], period), view: "week", onPickDate: () => {} }));
beforeEach(() => { swr.state = {}; swr.key = ""; });

it("queries the selected range and renders habit counts and amounts outside task completion", () => {
  swr.state = { data: { ...period, habits: [
    { id: "read", name: "Reading", count: 3, target: 7, targetApproximate: false, quantity: { id: "pages", name: "Pages", total: 12, unit: "页" } },
    { id: "run", name: "Running", count: 0, target: 2, targetApproximate: true, quantity: { id: "km", name: "Distance", total: 0, unit: "km" } },
    { id: "old", name: "Old", count: 1, target: 0, targetApproximate: false, deleted: true, quantity: { id: "unknown", name: "Unknown", total: 4, unit: null } },
  ] } };
  const html = render();
  expect(swr.key).toBe("/api/habits/summary?from=2026-09-28&to=2026-10-04");
  expect(html).toContain('aria-label="本期习惯统计"');
  expect(html).toContain("Reading · 3/7次 · 12 页");
  expect(html).toContain("Running · 0/约2次 · 0 km");
  expect(html).toContain("Old · 1/0次");
  expect(html).toContain("按当前规则");
  expect(html).toContain("4 （单位未知）");
  expect(html).toContain("已删除");
  expect(html).toContain("无安排，不计算完成率");
  expect(html).not.toContain("习惯 · 本期打卡与累计数量");
  expect(html.indexOf("Reading · 3/7次")).toBeLessThan(html.indexOf("本期暂无安排"));
  expect(html).not.toContain("预计");
});

it("shows a dedicated loading state without hiding task summary", () => {
  swr.state = { isLoading: true };
  const html = render();
  expect(html).toContain("习惯统计加载中");
  expect(html).toContain('role="status"');
  expect(html).toContain("无安排，不计算完成率");
});

it("shows retry instead of zero counts on failure, even if stale data exists", () => {
  swr.state = { error: new Error("offline"), data: { ...period, habits: [{ id: "stale", name: "Stale", count: 99 }] } };
  const html = render();
  expect(html).toContain("习惯统计加载失败");
  expect(html).toContain('role="alert"');
  expect(html).toContain("重试");
  expect(html).not.toContain("Stale");
});

it("distinguishes empty history from loading", () => {
  swr.state = { data: { ...period, habits: [] } };
  expect(render()).toContain("本期暂无习惯记录");
});

it("never displays another range's cached history under the selected range", () => {
  swr.state = { data: { from: "2026-08-01", to: "2026-08-31", habits: [{ id: "stale", name: "Stale", count: 99 }] } };
  expect(render()).not.toContain("Stale");
  expect(render()).toContain("习惯统计加载中");
});
