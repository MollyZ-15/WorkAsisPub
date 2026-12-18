import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import GoalJournal, { JournalTrend, LegacyGoalJournal } from "@/components/goals/GoalJournal";

const extra = vi.hoisted(() => ({ empty: false, urls: [] as string[], nextOffset: 20 as number | null, entries: [] as unknown[], sourceRecords: [] as unknown[], series: [] as unknown[], progress: { records: [] as unknown[], total: 0, monthTotals: {}, unit: "元", allowNegative: false, mode: "manual" }, values: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useState: (initial: unknown) => {
  const i = extra.cursor++;
  if (!(i in extra.values)) extra.values[i] = typeof initial === "function" ? initial() : initial;
  return [extra.values[i], (value: unknown) => { extra.values[i] = typeof value === "function" ? value(extra.values[i]) : value; }];
} }));
beforeEach(() => { extra.empty = false; extra.urls = []; extra.nextOffset = 20; extra.entries = []; extra.sourceRecords = []; extra.series = []; extra.progress.records = []; extra.values = []; extra.cursor = 0; });
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: vi.fn() }), default: (url: string | null) => { if (url) extra.urls.push(url); return ({ data: url?.includes("quantity-progress") ? extra.progress : url ? {
  entries: [{ source: "Daily/2026/09/2026-09-14.md", date: "2026-09-14", start: 0, excerpt: "handwritten context", measurements: [], editable: false, sourceHref: "obsidian://open?vault=notes&file=Daily%2F2026%2F09%2F2026-09-14.md" }],
   series: extra.series, sourceRecords: extra.sourceRecords, nextOffset: extra.nextOffset,
  ...(extra.entries.length || extra.empty ? { entries: extra.entries } : {}),
} : undefined, mutate: vi.fn() }); } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock("@/components/goals/RecordingForm", () => ({ default: ({ heading }: { heading?: React.ReactNode }) => React.createElement("form", null, heading, "写点什么 记数值 记一笔 选了才计入目标") }));

it("navigates four-entry offsets in the selected global date range and disables the last page", () => {
  const props = { from: "2026-09-14", to: "2026-09-14" };
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  function Click({ label }: { label: string }) {
    extra.cursor = 0;
    const node = elements(GoalJournal(props)).find(n => n.type === "button" && n.props.children === label)!;
    (node.props.onClick as () => void)();
    return null;
  }
  renderToStaticMarkup(React.createElement(Click, { label: "下一页" }));
  extra.cursor = 0; extra.nextOffset = null;
  let html = renderToStaticMarkup(React.createElement(GoalJournal, props));
  expect(extra.urls.at(-1)).toContain("&offset=4&from=2026-09-14&to=2026-09-14");
  expect(html).toContain("第 2 页");
  expect(html).toMatch(/disabled=""[^>]*>下一页/);
  renderToStaticMarkup(React.createElement(Click, { label: "上一页" }));
  extra.cursor = 0; extra.empty = true;
  html = renderToStaticMarkup(React.createElement(GoalJournal, props));
  expect(html).toContain("还没有记录");
  expect(html).toContain("写点什么");
  expect(html).toMatch(/disabled=""[^>]*>上一页/);
});

it("shows source quantities only in trends while retaining manual notes", () => {
  extra.progress.records = [{ id: "legacy", date: "2026-09-13", kind: "legacy-day", value: 55, note: "old evidence", blockedReason: "来源锁定", editable: false }];
  extra.sourceRecords = [{ source: "fire", start: 0, date: "2026-09-17", text: "Public contribution: 12 yuan", excerpt: "Public contribution: 12 yuan", targets: ["goal"], measurements: [], editable: false, automatic: { recordId: "fire-public-september", kind: "fire", label: "FIRE", value: 12, unit: "元", href: "/settings" } }];
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal", metricSource: "quantity:q_saving01" }));
  expect(html).not.toContain("进度与旧记录（保留原账本）");
  expect(html).not.toContain("old evidence");
  expect(html).not.toContain("55 元");
  expect(html).not.toContain('aria-label="记录类型"');
  expect(html).not.toContain("进度与随记");
  expect(html).not.toContain("Public contribution: 12 yuan");
  expect(html).toContain("handwritten context");
  expect(html).toContain("12 元");
  expect(html.match(/<article/g)).toHaveLength(1);
  expect(html).toContain("下一页");
});

it("starts with text-only input, source context and load-more without habit/progress controls", () => {
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "Personal/Goals/2026/actual.md", fullHistory: true }));
  expect(html).toContain("写点什么");
  expect(html).toContain("记数值");
  expect(html).not.toContain('aria-label="数值名称"');
  expect(html).toContain("handwritten context");
  expect(html).toContain('href="/diary?date=2026-09-14"');
  expect(html).toContain("打开源日记");
  expect(html).not.toContain("obsidian://");
  expect(html).toContain("下一页");
  expect(html).not.toContain("删除原文");
  expect(html).not.toContain("打卡");
});

it("uses a compact preview with a contributions link instead of older-page controls", () => {
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "Personal/Goals/2026/actual.md", allHref: "/goals/actual#contributions" }));
  expect(html).toContain("选了才计入目标");
  expect(html).toContain('href="/goals/actual#journal"');
  expect(html).toMatch(/<div[^>]*flex[^>]*><h3[^>]*>历史记录<\/h3><a[^>]*>查看全部<\/a><\/div>/);
  expect(html).not.toContain("加载更早记录");
});

it("preserves the secondary ledger's quantity-only tabs and latest three records", () => {
  extra.progress.records = [
    { id: "one", quantity: "q", source: "manual", date: "2026-09-16", kind: "add", value: 50, note: "quantity-new", editable: true },
    { id: "two", quantity: "q", source: "legacy", date: "2026-09-13", kind: "legacy-day", value: 10, note: "old-total" },
    { id: "three", quantity: "q", source: "manual", date: "2026-09-12", kind: "adjustment", value: -5, note: "older-adjustment" },
  ];
  const html = renderToStaticMarkup(React.createElement(LegacyGoalJournal, { goalRel: "goal", metricSource: "quantity:q_saving01" }));
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>随记/);
  expect(html).toContain("进度"); expect(html).toContain("全部");
  expect(html.match(/<article/g)).toHaveLength(3);
  expect(html.indexOf("quantity-new")).toBeLessThan(html.indexOf("handwritten context"));
  expect(html).toContain("历史日汇总"); expect(html).not.toContain("older-adjustment");
  expect(html).not.toContain("调整该月累计");
  expect(html).toContain(">编辑</button>");
  expect(html).toContain('<select aria-label="历史筛选"');
  expect(html).not.toContain("删除原文");
  extra.cursor = 0;
  const noteOnly = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal", metricSource: "event:travel" }));
  expect(noteOnly).not.toContain('role="tab"'); expect(noteOnly).not.toContain("quantity-new");
});

it("renders one measurement as an independently selectable chart point", () => {
  const html = renderToStaticMarkup(React.createElement(JournalTrend, { series: { name: "weight", unit: "kg", points: [
    { date: "2026-09-01", value: 68.2, source: "a", start: 0 },
  ] } }));
  expect(html).toContain("<svg");
  expect(html.match(/<button[^>]*aria-label="2026-09-01/g)).toHaveLength(1);
  expect(html).toContain("2026-09-01");
  expect(html).toContain("68.2");
});

it("keeps every trend observation plotted with accessible date selectors instead of a visible value list", () => {
  const html = renderToStaticMarkup(React.createElement(JournalTrend, { defaultKind: "line", series: { name: "weight", unit: "kg", points: [
    { date: "2026-09-01", value: 68.2, source: "a", start: 0 },
    { date: "2026-09-01", value: 68.2, source: "a", start: 10 },
    { date: "2026-09-03", value: 67, source: "b", start: 0 },
  ] } }));
  expect(html.match(/<circle\b/g)).toHaveLength(3);
  expect(html.match(/<button[^>]*aria-label="2026-09-0/g)).toHaveLength(3);
  expect(html).toMatch(/<button[^>]*aria-label="2026-09-01[^" ]* .*68.2 kg/);
  expect(html).toMatch(/<button[^>]*aria-label="2026-09-03.*67 kg/);
  expect(html).not.toMatch(/>2026-09-0[13]<\/button>/);
  expect(html).not.toMatch(/<ol\b|<table\b|role="tooltip"|NaN|<text/);
});

it("orders same-day mixed records by creation time rather than type", () => {
  extra.entries = ["09", "08", "07"].map((hour, i) => ({ source: `daily-${i}`, start: i, date: "2026-09-15", createdAt: `2026-09-15T${hour}:00:00.000Z`, excerpt: `note-${hour}`, measurements: [], editable: false }));
  extra.progress.records = [{ id: "p", quantity: "q_saving01", date: "2026-09-15", createdAt: "2026-09-15T10:00:00.000Z", kind: "add", value: 1, source: "manual", note: "new-progress" }];
  const html = renderToStaticMarkup(React.createElement(LegacyGoalJournal, { goalRel: "goal", metricSource: "quantity:q_saving01" }));
  expect(html).toContain("new-progress");
  expect(html.indexOf("new-progress")).toBeLessThan(html.indexOf("note-09"));
  expect(html).not.toContain("note-07");
});

it("does not expose internal ordering explanations", () => {
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal", metricSource: "quantity:q_saving01" }));
  expect(html).not.toContain("旧记录无创建时间");
  expect(html).not.toContain("稳定标识");
});

it("paginates notes four at a time with previous and next controls", () => {
  extra.entries = Array.from({ length: 7 }, (_, i) => ({ source: `note-${i}`, date: "2026-09-15", start: i, excerpt: `entry-${i}`, editable: false }));
  extra.series = ["weight", "fat"].map(name => ({ name, unit: "kg", points: [{ date: "2026-09-15", value: 1, source: "a", start: 0 }] }));
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal" }));
  expect(html.match(/<article/g)).toHaveLength(4);
  expect(html).toContain("entry-3");
  expect(html).not.toContain("entry-4");
  expect(html).toContain("我的碎碎念");
  expect(html).toMatch(/disabled=""[^>]*>上一页/);
  expect(html).toContain("下一页");
  const full = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal", fullHistory: true }));
  expect(full.match(/<article/g)).toHaveLength(4);
  expect(html).toContain("<svg");
  extra.entries = []; extra.series = [];
});

it("keeps multivalue trends collapsed and measurements directly editable beside the saved range", () => {
  extra.entries = [{ source: "daily", date: "2026-09-15", start: 1, excerpt: "Holiday", text: "Holiday", editable: true, blockId: "wa-note-one", measurements: [{ name: "distance", value: 12, unit: "km" }], eventId: "e_12345678", eventStart: "2026-10-01", eventEnd: "2026-10-07" }];
  extra.series = [{ name: "distance", unit: "km", points: [{ date: "2026-09-14", value: 10, source: "a", start: 0 }, { date: "2026-09-15", value: 12, source: "b", start: 0 }] }];
  const html = renderToStaticMarkup(React.createElement(GoalJournal, { goalRel: "goal" }));
  expect(html).toContain("12 km");
  expect(html).toContain("2026-10-01");
  expect(html).toContain("2026-10-07");
  expect(html).toContain("编辑数值");
  expect(html).toMatch(/<details[^>]*><summary[^>]*>数值趋势/);
  expect(html).not.toMatch(/<details[^>]*open/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>更多/);
  expect(html).toMatch(/<header[^>]*flex[^>]*><p[^>]*>2026-09-15.*?<\/p><button[^>]*>编辑数值 \/ 文字<\/button><details/);
  expect(html).toMatch(/更多<\/summary><div class="[^"]*absolute[^"]*"/);
  expect(html).not.toContain("max-h-60");
  extra.entries = []; extra.series = [];
});
