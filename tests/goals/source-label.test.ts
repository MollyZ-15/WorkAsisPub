import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SWRConfig } from "swr";
import GoalSourceLabel from "@/components/goals/GoalSourceLabel";
import { metricDescription } from "@/lib/goals/describe";

it("never displays an owned quantity's generated storage name", () => {
  const html = renderToStaticMarkup(React.createElement(SWRConfig, { value: { provider: () => new Map(), fallback: {
    "/api/quantities/definitions": { quantities: [{ id: "q_saving01", name: "Personal/Goals/2026/saving.md#g_12345678", goalRel: "Personal/Goals/2026/saving.md", unit: "万元" }] },
  } } }, React.createElement(GoalSourceLabel, { source: "quantity:q_saving01" })));
  expect(html).toBe("数量进度（万元）");
});

it.each([
  ["habit:h_readboo- + habit:h_readbook", "Archived reading + Reading"],
  ["quantity:q_saving01 + quantity:q_missing1", "Savings + 名称不可用"],
  ["habit:h_missing1", "名称不可用"],
  ["event:h_readbook", "事件记录"],
  ["external:quantity:q_saving01", "尚未接入"],
  ["event:habit:h_readbook", "事件记录"],
  ["habit:q_saving01", "尚未接入"],
  ["habit:h_readbook + quantity:q_saving01", "Reading + Savings"],
  [metricDescription({ source: "event:h_readbook", target: 12 }), "来源 事件记录 · 目标 12"],
  [metricDescription({ source: "external:quantity:q_saving01" }), "来源 尚未接入"],
  [metricDescription({ source: "habit:h_readbook + habit:h_readboo-", target: 12 }), "关联习惯「Reading + Archived reading」 · 目标 12"],
  [metricDescription({ source: "quantity:q_saving01" }), "数量「Savings」累计"],
  [metricDescription({ source: "habit:h_missing1" }), "关联习惯「名称不可用」"],
  ["event:travel", "事件记录"],
  ["external:custom", "尚未接入"],
  ["library", "图书馆"],
  ["plans", "关联计划"],
  [undefined, "手动进度"],
])("resolves only metric references in %s", (source, expected) => {
  const html = renderToStaticMarkup(React.createElement(SWRConfig, {
    value: { provider: () => new Map(), fallback: {
      "/api/habits/definitions": { habits: [
        { id: "h_readboo-", name: "Archived reading", archived: true },
        { id: "h_readbook", name: "Reading" },
      ] },
      "/api/quantities/definitions": { quantities: [{ id: "q_saving01", name: "Savings" }] },
    } },
  }, React.createElement(GoalSourceLabel, { source })));
  expect(html).toBe(expected);
});
