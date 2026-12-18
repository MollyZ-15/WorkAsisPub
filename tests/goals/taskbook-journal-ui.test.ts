import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import GoalJournal, { JournalTrend } from "@/components/goals/GoalJournal";

const state = vi.hoisted(() => ({ entries: [] as unknown[], series: [] as unknown[], values: [] as unknown[], cursor: 0, error: null as Error | null, loading: false, urls: [] as string[] }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useState: (initial: unknown) => {
  const index = state.cursor++;
  if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
  return [state.values[index], (value: unknown) => { state.values[index] = typeof value === "function" ? value(state.values[index]) : value; }];
} }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: vi.fn() }), default: (url: string | null) => {
  if (url) state.urls.push(url);
  return { data: url && !state.loading ? { entries: state.entries, series: state.series, nextOffset: 4 } : undefined, error: state.error, mutate: vi.fn() };
} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
const series = { name: "体重", unit: "kg", points: [{ date: "2026-09-15", value: 60, source: "daily", start: 0 }] };
const entry = { source: "daily", start: 0, date: "2026-09-15", excerpt: "记录文字", text: "完整记录文字", targets: ["Personal/Goals/a.md"], measurements: [], editable: true, blockId: "wa-note-one", snapshot: "original", sourceHref: "obsidian://open" };
const props = { presentation: "taskbook" as const, goalTargets: { "Personal/Goals/a.md": { id: "goal-a", title: "读书" } }, onGoalNavigate: vi.fn() };
beforeEach(() => { state.entries = [entry]; state.series = [series]; state.values = []; state.cursor = 0; state.error = null; state.loading = false; state.urls = []; props.onGoalNavigate.mockClear(); });
function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function act(label: string) {
  function Action() {
    state.cursor = 0;
    const node = elements(GoalJournal(props)).find(n => n.type === "button" && n.props.children === label);
    expect(node, label).toBeDefined();
    (node!.props.onClick as () => void)();
    return null;
  }
  renderToStaticMarkup(React.createElement(Action));
}
function render() { state.cursor = 0; return renderToStaticMarkup(React.createElement(GoalJournal, props)); }

it("shows trend only for a selected goal; global view keeps history without trends", () => {
  const html = render();
  expect(html).not.toContain("<form");
  expect(html).not.toMatch(/<section[^>]*aria-label="数值趋势"/);
  expect(html).not.toContain('aria-label="指标"');
  expect(html).toMatch(/<section[^>]*aria-label="我的碎碎念"/);
  expect(html).not.toContain(">历史记录<");
  expect(html).toContain("查看 / 编辑");
  state.cursor = 0;
  const scoped = renderToStaticMarkup(React.createElement(GoalJournal, { ...props, goalRel: "Personal/Goals/a.md" }));
  expect(scoped).toMatch(/<section[^>]*aria-label="数值趋势"/);
  expect(scoped).toContain('aria-label="指标"');
  expect(scoped).not.toMatch(/<summary[^>]*>数值趋势/);
});
it("omits empty history but retains canonical task trends and truthful loading/errors", () => {
  state.entries = []; state.series = [];
  let html = render();
  expect(html).not.toContain("我的碎碎念");
  state.cursor = 0;
  html = renderToStaticMarkup(React.createElement(GoalJournal, { ...props, goalRel: "Personal/Goals/a.md", taskSeries: series }));
  expect(html).toContain("数值趋势");
  expect(html).not.toContain("我的碎碎念");
  state.cursor = 0;
  expect(renderToStaticMarkup(React.createElement(GoalJournal, { ...props, taskSeries: series }))).not.toContain("数值趋势");
  state.loading = true;
  expect(render()).toContain("加载中");
  state.error = new Error("offline");
  expect(render()).toContain("重新加载");
});
it("navigates associated goals by mapped stable identity", () => {
  act("读书");
  expect(props.onGoalNavigate).toHaveBeenCalledWith("goal-a");
});
it("opens editable records with date and scoped association correction controls", () => {
  act("查看 / 编辑");
  const html = render();
  expect(html).toMatch(/<dialog[\s\S]*<form/);
  expect(html).toContain("完整记录文字");
  expect(html).not.toMatch(/aria-label="随记日期"[^>]*disabled/);
  expect(html).not.toMatch(/aria-label="关联目标"[^>]*disabled/);
  expect(html).toContain('<select aria-label="关联目标"');
  expect(html).toContain("保存修改");
  expect(html).toContain("其他目标关联保留");
});
it("allows viewing locked records without exposing edit or delete controls", () => {
  state.entries = [{ ...entry, editable: false }];
  act("查看 / 编辑");
  const html = render();
  expect(html).toContain("<dialog");
  expect(html).toContain("完整记录文字");
  expect(html).not.toContain("保存修改");
  expect(html).not.toContain("删除原文");
});
it("retains four-record API pagination", () => {
  state.entries = Array.from({ length: 5 }, (_, start) => ({ ...entry, start }));
  expect(render().match(/<article/g)).toHaveLength(4);
  act("下一页");
  expect(render()).toContain("第 2 页");
  expect(state.urls.at(-1)).toContain("limit=4&offset=4");
});
it("renders taskbook chart axes and responsive reference sizing", () => {
  const twoPoints = { ...series, points: [...series.points, { date: "2026-09-20", value: 61, source: "daily", start: 1 }] };
  const html = renderToStaticMarkup(React.createElement(JournalTrend, { series: twoPoints, presentation: "taskbook" }));
  expect(html).toContain("<path");
  expect(html).toContain("md:h-[190px]");
  expect(html).toContain("min-h-[120px]");
  expect(html).not.toContain("sm:");
  expect(html).not.toContain("<text");
  expect(html).toContain('aria-label="图型"');
});

it("reuses saved metric names and units from chips in the record editor", () => {
  state.entries = [{ ...entry, measurements: [{ name: "体重", value: 53.4, unit: "kg" }] }];
  act("查看 / 编辑");
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  function Click() {
    state.cursor = 0;
    const reuse = elements(GoalJournal(props)).find(n => typeof n.type === "function" && (n.type as { name?: string }).name === "ReuseChips");
    expect(reuse, "复用 chips 组件").toBeDefined();
    (reuse!.props.onPick as (s: { name: string; unit: string; points: Array<{ date: string; value: number }> }) => void)({ name: "体重", unit: "kg", points: [{ date: "2026-09-15", value: 60 }] });
    return null;
  }
  renderToStaticMarkup(React.createElement(Click));
  const html = render();
  expect(html).toContain('aria-label="复用历史指标"');
  expect((html.match(/value="体重"/g) ?? []).length).toBe(2); // 原行 + 复用行
  expect(html).toContain('placeholder="上次 60"'); // series 夹具末次值
  expect(html).not.toContain("复用已有名称与单位");
});
