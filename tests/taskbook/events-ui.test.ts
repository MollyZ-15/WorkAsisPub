import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildEventFactRequest, parseEventTypes, type EventFormState } from "@/components/events/event-form";
import EventDialog from "@/components/events/EventDialog";
import OngoingEvents from "@/components/events/OngoingEvents";

const goalsState = { goals: [] as Array<Record<string, unknown>> };
const eventsState = { events: [] as Array<Record<string, unknown>> };
vi.mock("@/lib/hooks/useGoals", () => ({ useGoals: () => ({ goals: goalsState.goals }) }));
vi.mock("@/lib/hooks/useEvents", () => ({
  useEvents: () => ({ events: eventsState.events, error: undefined, isLoading: false, refresh: vi.fn() }),
  createEventFactWriter: () => vi.fn(),
}));

const base: EventFormState = {
  type: "travel",
  title: "川西自驾",
  start: "2026-10-01",
  multiDay: false,
  end: "",
  peopleText: "",
  note: "",
};

describe("buildEventFactRequest", () => {
  it("add 单日事件:省略 end/people/note", () => {
    const r = buildEventFactRequest({ ...base, id: "ev_1" });
    expect(r).toEqual({
      action: "add", id: "ev_1", date: "2026-10-01",
      type: "travel", title: "川西自驾", start: "2026-10-01",
    });
  });

  it("add 多日事件 + people 逗号/顿号分隔 + note", () => {
    const r = buildEventFactRequest({
      ...base, id: "ev_2", multiDay: true, end: "2026-10-05",
      peopleText: "张三，李四、 王五 ", note: "  带上帐篷  ",
    });
    expect(r).toEqual({
      action: "add", id: "ev_2", date: "2026-10-01",
      type: "travel", title: "川西自驾", start: "2026-10-01",
      end: "2026-10-05", people: ["张三", "李四", "王五"], note: "带上帐篷",
    });
  });

  it("update 未改 start:不带 fromDate;空字段省略(全量替换即删除)", () => {
    const r = buildEventFactRequest({ ...base, id: "ev_3", originalStart: "2026-10-01" });
    expect(r).toEqual({
      action: "update", id: "ev_3", date: "2026-10-01",
      type: "travel", title: "川西自驾", start: "2026-10-01",
    });
  });

  it("update 改 start = 移动:fromDate 为原 start", () => {
    const r = buildEventFactRequest({ ...base, id: "ev_4", start: "2026-10-02", originalStart: "2026-10-01" });
    expect(r).toMatchObject({ action: "update", fromDate: "2026-10-01", date: "2026-10-02", start: "2026-10-02" });
  });

  it("非法输入:title 空 / start 非法 / 多日 end 早于 start / type 空", () => {
    expect(buildEventFactRequest({ ...base, id: "x", title: "  " })).toHaveProperty("error");
    expect(buildEventFactRequest({ ...base, id: "x", start: "2026/10/01" })).toHaveProperty("error");
    expect(buildEventFactRequest({ ...base, id: "x", multiDay: true, end: "2026-09-30" })).toHaveProperty("error");
    expect(buildEventFactRequest({ ...base, id: "x", multiDay: true, end: "" })).toHaveProperty("error");
    expect(buildEventFactRequest({ ...base, id: "x", type: " " })).toHaveProperty("error");
  });
});

describe("parseEventTypes", () => {
  it("从目标主指标与 sources 提取 event 类型并按分类分组", () => {
    const groups = parseEventTypes([
      { category: "生活", metric: { source: "event:travel" } },
      { category: "成长", metric: { source: "habit:阅读" }, sources: ["event:talk", "habit:冥想"] },
      { metric: { source: "manual" }, sources: ["event:social", "event:travel"] },
    ]);
    expect(groups).toEqual([
      { category: "生活", types: ["travel"] },
      { category: "成长", types: ["talk"] },
      { category: "未分类", types: ["social"] },
    ]);
  });
});

describe("EventDialog 渲染", () => {
  it("全局入口:渲染类型下拉(按分类分组),开始日期默认今天", () => {
    goalsState.goals = [{ title: "旅行", category: "生活", metric: { source: "event:travel" } }];
    const html = renderToStaticMarkup(
      React.createElement(EventDialog, { today: "2026-09-11", onClose() {}, async onSaved() {} }),
    );
    expect(html).toContain("事件类型");
    expect(html).toContain('label="生活"');
    expect(html).toContain('value="travel"');
    expect(html).toContain('value="2026-09-11"');
  });

  it("presetType(目标详情「记一笔」):不渲染类型选择器", () => {
    const html = renderToStaticMarkup(
      React.createElement(EventDialog, { presetType: "travel", today: "2026-09-11", onClose() {}, async onSaved() {} }),
    );
    expect(html).not.toContain("<select");
  });

  it("编辑模式:回显原值并提供删除入口", () => {
    const html = renderToStaticMarkup(
      React.createElement(EventDialog, {
        event: {
          id: "ev_1", type: "travel", title: "川西自驾", start: "2026-10-01", end: "2026-10-05",
          people: ["张三"], note: "带帐篷", days: 5, ongoing: false,
        },
        today: "2026-09-11", onClose() {}, async onSaved() {},
      }),
    );
    expect(html).toContain('value="川西自驾"');
    expect(html).toContain('value="2026-10-01"');
    expect(html).toContain('value="2026-10-05"');
    expect(html).toContain('value="张三"');
    expect(html).toContain(">删除<");
  });
});

describe("OngoingEvents 渲染", () => {
  it("只显示 ongoing 事件,多日显示第 N 天/共 M 天", () => {
    eventsState.events = [
      { id: "a", type: "travel", title: "川西自驾", start: "2026-09-10", end: "2026-09-12", people: null, note: null, days: 1, ongoing: true },
      { id: "b", type: "social", title: "火锅", start: "2026-09-01", end: null, people: null, note: null, days: 1, ongoing: false },
    ];
    const html = renderToStaticMarkup(
      React.createElement(OngoingEvents, { today: "2026-09-11", onEdit() {} }),
    );
    expect(html).toContain("进行中事件");
    expect(html).toContain("「川西自驾」");
    expect(html).toContain("第 2 天/共 3 天");
    expect(html).not.toContain("火锅");
  });

  it("无进行中事件时不渲染区块", () => {
    eventsState.events = [];
    const html = renderToStaticMarkup(
      React.createElement(OngoingEvents, { today: "2026-09-11", onEdit() {} }),
    );
    expect(html).toBe("");
  });
});
