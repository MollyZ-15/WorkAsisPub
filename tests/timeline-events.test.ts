import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventItem } from "@/lib/hooks/useEvents";
import WeekEvents from "@/components/timeline/WeekEvents";

const state = vi.hoisted(() => ({
  events: [] as Array<Partial<EventItem>>,
  error: undefined as Error | undefined,
}));
beforeEach(() => {
  state.events = [];
  state.error = undefined;
});

vi.mock("@/lib/hooks/useEvents", () => ({
  useEvents: () => ({ events: state.events, error: state.error, isLoading: false, refresh: vi.fn() }),
}));

// 2026-09-07(周一) ~ 2026-09-13(周日)
const WEEK = [
  "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10",
  "2026-09-11", "2026-09-12", "2026-09-13",
];

const ev = (partial: Partial<EventItem>): Partial<EventItem> => ({
  type: "travel", people: null, note: null, days: 1, ongoing: false, ...partial,
});

describe("WeekEvents 时间轴长条", () => {
  it("周内多日事件渲染为跨天长条,条上文字=title", () => {
    state.events = [ev({ id: "a", title: "团建", start: "2026-09-08", end: "2026-09-10" })];
    const html = renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }));
    expect(html).toContain("本周事件");
    expect(html).toContain("grid-column:2 / span 3");
    expect(html).toContain("团建");
  });

  it("跨周事件截断到可见区间:开始早于周一 → 从第 1 列起", () => {
    state.events = [ev({ id: "a", title: "川西自驾", start: "2026-09-05", end: "2026-09-09" })];
    const html = renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }));
    expect(html).toContain("grid-column:1 / span 3");
  });

  it("跨周事件截断到可见区间:结束晚于周日 → 到第 7 列止", () => {
    state.events = [ev({ id: "a", title: "长途", start: "2026-09-12", end: "2026-09-20" })];
    const html = renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }));
    expect(html).toContain("grid-column:6 / span 2");
  });

  it("单日事件 = start 日标记(span 1)", () => {
    state.events = [ev({ id: "a", title: "火锅", start: "2026-09-10", end: null })];
    const html = renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }));
    expect(html).toContain("grid-column:4 / span 1");
    expect(html).toContain("火锅");
  });

  it("无事件时不渲染区块;加载失败时提示", () => {
    expect(renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }))).toBe("");
    state.error = new Error("boom");
    const html = renderToStaticMarkup(React.createElement(WeekEvents, { days: WEEK }));
    expect(html).toContain("role=\"alert\"");
  });
});
