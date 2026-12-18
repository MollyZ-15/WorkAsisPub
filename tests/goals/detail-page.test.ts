import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, it, expect, vi } from "vitest";
import GoalDetailPage from "@/app/(main)/goals/[title]/page";

const state = vi.hoisted(() => ({ mode: "metric", emptyContributions: false, monthly: [] as Array<{ month: string; count: number }> }));

beforeEach(() => {
  state.mode = "metric";
  state.emptyContributions = false;
  state.monthly = [];
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/",  useParams: () => ({ title: "运动" }),
  useSearchParams: () => new URLSearchParams("year=2026"),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("swr", () => ({
  default: (key: string | null) => key?.startsWith("/api/goals/journal?") ? { data: { entries: [], series: [], nextOffset: 20 } } : key === "/api/habits/definitions" ? { data: { habits: [{ id: "h_exercise", name: "运动" }] } } : key === "/api/quantities/definitions" ? { data: { quantities: [{ id: "q_bodymass", name: "体重" }] } } : ({
    data: {
      goal: { rel: "Personal/Goals/2026/exercise.md", title: "运动", year: 2026, status: "active", mode: state.mode, metric: { source: "habit:h_exercise", target: 120 }, body: "" },
      progress: { value: 0.5, current: 60, target: 120 },
      time: { elapsed: 0.5, delta: 0, label: "持平" },
      monthly: state.monthly,
      contributions: state.emptyContributions ? [] : [
        { source: "habit:h_exercise", kind: "habit", items: [{ date: "2026-09-10", text: "练背" }] },
        { source: "quantity:q_bodymass", kind: "quantity", items: [{ date: "2026-09-09", text: "+70.5" }] },
        { source: "event:race", kind: "event", items: [{ date: "2026-09-01", text: "半马 · 2026-09-01~2026-09-02 · 小张" }] },
      ],
      planItems: [],
    },
    error: undefined,
    isLoading: false,
    mutate: vi.fn(),
  }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));

it("贡献区按来源分块:habit=打卡记录 / quantity=进度记录 / event=事件流", () => {
  state.mode = "metric";
  const html = renderToStaticMarkup(React.createElement(GoalDetailPage));
  expect(html).toContain("记一笔");
  expect(html).toContain(encodeURIComponent("Personal/Goals/2026/exercise.md"));
  expect(html).toContain('id="contributions"');
  expect(html).toContain("打卡记录");
  expect(html).toContain("进度记录");
  expect(html).toContain("事件流");
  expect(html).toContain("运动");
  expect(html).toContain("体重");
  expect(html).not.toContain("quantity:");
  expect(html).not.toContain("h_exercise");
  expect(html).not.toContain("q_bodymass");
  expect(html).toContain("练背");
  expect(html).toContain("+70.5");
  expect(html).toContain("半马 · 2026-09-01~2026-09-02 · 小张");
  // 块顺序 = 给定顺序(主指标优先由服务端保证)
  expect(html.indexOf("打卡记录")).toBeLessThan(html.indexOf("进度记录"));
  expect(html.indexOf("进度记录")).toBeLessThan(html.indexOf("事件流"));
});

it("direction goals show accumulated facts without retained targets or pace comparisons", () => {
  state.mode = "direction";
  state.monthly = [{ month: "2026-09", count: 60 }];
  const html = renderToStaticMarkup(React.createElement(GoalDetailPage));
  expect(html).toContain("累计 60");
  expect(html).not.toContain("60/120");
  expect(html).not.toContain("目标 120");
  expect(html).not.toContain("progress-track");
  expect(html).not.toContain("时间进度");
  expect(html).not.toContain("按月达成");
  expect(html).toContain("练背");
});

it("shows only nonzero actual months while retaining total target and pace", () => {
  state.monthly = [
    { month: "2026-01", count: 0 },
    { month: "2026-05", count: 0 },
    { month: "2026-09", count: -3 },
  ];
  const html = renderToStaticMarkup(React.createElement(GoalDetailPage));
  expect(html).not.toContain(">1月<");
  expect(html).not.toContain(">5月<");
  expect(html).toContain(">9月<");
  expect(html).toContain(">-3<");
  expect(html).toContain("60/120");
  expect(html).toContain("时间进度 50%");
  expect(html).toContain("持平");
});

it("hides the monthly section when all months have no actual", () => {
  state.monthly = [{ month: "2026-01", count: 0 }];
  expect(renderToStaticMarkup(React.createElement(GoalDetailPage))).not.toContain("按月达成");
});

it("keeps the contributions anchor reachable without contributions", () => {
  state.emptyContributions = true;
  expect(renderToStaticMarkup(React.createElement(GoalDetailPage))).toContain('id="contributions"');
});

it("offers older journal paging on the detail page", () => {
  expect(renderToStaticMarkup(React.createElement(GoalDetailPage))).toContain("下一页");
});
