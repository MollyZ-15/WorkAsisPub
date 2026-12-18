import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "esbuild";
import { beforeEach, expect, it, vi } from "vitest";
import type { TaskPlan } from "@/lib/taskbook/types";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";
import type { GoalDetail } from "@/lib/goals/detail";
import type ExecutionPanel from "@/components/taskbook/ExecutionPanel";
import type { JournalEntry } from "@/lib/goals/journal";

const state = vi.hoisted(() => ({
  query: "",
  sourceRecords: [] as JournalEntry[],
  execution: undefined as React.ComponentProps<typeof ExecutionPanel> | undefined,
  plans: [] as TaskPlan[],
  goalMode: undefined as "metric" | "direction" | undefined,
  goalMetric: undefined as string | undefined,
  goalIcon: undefined as string | undefined,
  goalIconTint: undefined as string | undefined,
  goalSources: [] as string[],
  habits: [] as Array<{ id: string; name: string; quantity?: string }>,
  detail: undefined as GoalDetail | undefined,
  habitsError: false,
  quantities: [] as Array<{ id: string; name: string; unit?: string }>,
}));
beforeEach(() => {
  state.query = "";
  state.sourceRecords = [];
  state.execution = undefined;
  state.plans = [];
  state.goalMode = undefined;
  state.goalMetric = undefined;
  state.goalIcon = undefined;
  state.goalIconTint = undefined;
  state.goalSources = [];
  state.habits = [];
  state.detail = undefined;
  state.habitsError = false;
  state.quantities = [];
});
it("keeps goal overview free of internal calculation explanations", () => {
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("完整目标总览");
  expect(html).not.toContain("父任务不重复计数");
  expect(html).toContain('aria-label="目标进度"');
});

it("shows the goal note inline as small muted text instead of behind a fold", () => {
  state.query = "goal=g";
  state.detail = {
    goal: { rel: "g", body: "111\n第二行", title: "学习", year: 2026, status: "active", taskbookPolicy: "v1", metric: { source: "manual", target: 2 } },
    progress: { value: .5, current: 1, target: 2 },
    time: { elapsed: .5, delta: 0, label: "持平" },
    monthly: [], contributions: [], planItems: [],
  };
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("目标备注");
  const note = html.match(/<p[^>]*>111[^<]*<\/p>/)?.[0];
  expect(note).toBeDefined();
  expect(note).toContain("text-xs");
  expect(note).toContain("text-[var(--muted-foreground)]");
  expect(note).toContain("whitespace-pre-wrap");
});

it("uses theme purple for goal statistics regardless of icon tint", () => {
  state.query = "goal=g";
  state.goalIconTint = "green";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html.match(/<p[^>]*>1 \/ 2 项/)?.[0]).toContain("text-[var(--primary)]");
  expect(html.match(/role="progressbar"[^]*?<\/div>/)?.[0]).not.toContain("background-color:");
});

it.each([
  ["green", "#2F9E63", "#DCF5E5"],
  ["#eef2ff:#123456", "#123456", "#eef2ff"],
  [undefined, "#8B5CF6", "#F3E8FF"],
])("matches task goal labels to icon tint %s", (tint, fg, bg) => {
  state.query = "goal=g";
  state.goalIconTint = tint;
  state.plans = [{ id: "tagged", title: "Tagged", goal: { rel: "g" }, parentId: null, notes: "", schedule: { precision: "none" }, state: "todo" }];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  const tag = html.match(/<button[^>]*data-goal-tag="g"[^>]*>/)?.[0];
  expect(tag).toContain(`color:${fg}`);
  expect(tag).toContain(`background:${bg}`);
});
it("renders readonly amounts after the title with definition units and shows notes as gray small text", () => {
  state.query = "goal=g&exec=month";
  state.quantities = [{ id: "q_test0001", name: "Pages", unit: "页" }];
  state.plans = [
    { id: "quantity", title: "Quantity", goal: { rel: "g" }, parentId: null, notes: "Visible note", schedule: { precision: "none" }, state: "todo", contribution: { source: "quantity:q_test0001" }, amount: 5 },
    { id: "count", title: "Count", goal: { rel: "g" }, parentId: null, notes: "", schedule: { precision: "none" }, state: "todo", contribution: { source: "event:test" } },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('aria-label="Quantity 数量"');
  expect(html).not.toContain('aria-label="Count 数量"');
  expect(html).not.toContain('type="number"');
  expect(html).toContain("5 页");
  expect(html).toContain("Visible note");
  const row = html.match(/<article[^>]*data-plan-id="quantity"[^]*?<\/article>/)![0];
  expect(row.indexOf('aria-label="Quantity 数量"')).toBeGreaterThan(row.indexOf("Quantity</button>"));
  const notes = row.match(/<p[^>]*>Visible note<\/p>/)![0];
  expect(notes).toContain("text-[var(--muted-foreground)]");
  expect(row.match(/<button[^>]*aria-label="编辑 Quantity 日期"[^>]*>/)![0]).not.toContain("border");
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn(), replace: (href: string) => {
    state.query = href.split("?")[1] ?? "";
  } }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock("@/components/taskbook/ExecutionPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/taskbook/ExecutionPanel")>();
  return { default: (props: React.ComponentProps<typeof ExecutionPanel>) => {
    state.execution = props;
    return React.createElement(actual.default, props);
  } };
});
vi.mock("swr", () => ({
  default: (key: string) => key?.startsWith("/api/goals/journal?") && state.sourceRecords.length ? { data: { entries: [], series: [], sourceRecords: state.sourceRecords, nextOffset: null } } : key === "/api/quantities/definitions" ? { data: { quantities: state.quantities } } : key === "/api/habits/definitions" ? { data: { habits: state.habits } } : key?.startsWith("/api/goals/学习") || key?.startsWith("/api/goals/%") ? { data: state.detail } : {},
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/lib/hooks/useTaskbook", () => ({
  useTaskbook: () => ({
    data: {
      document: { plans: state.plans, order: { categories: [], goals: {} } },
    },
    mutate: vi.fn(),
    refresh: vi.fn(),
  }),
}));
vi.mock("@/lib/hooks/useGoals", () => ({
  useGoals: () => ({
    goals: [
      {
        rel: "g",
        title: "学习",
        icon: state.goalIcon,
        iconTint: state.goalIconTint,
        year: 2026,
        status: "active",
        ...(state.goalMode ? { mode: state.goalMode } : {}),
        ...(state.goalMetric ? { metric: { source: state.goalMetric, target: 10 } } : {}),
        ...(state.goalSources.length > 0 ? { sources: state.goalSources } : {}),
        progress: { value: 0.5, current: 1, target: 2 },
      },
    ],
    save: vi.fn(),
  }),
}));
vi.mock("@/lib/hooks/useHabits", () => ({
  useHabits: () => ({
    error: state.habitsError,
    habits: state.habits.map((h) => ({
      icon: "book",
      freq: "daily",
      doneToday: false,
      streak: 0,
      monthRate: 0,
      week: [false, false, false, false, false, false, false],
      promptForNote: false,
      ...h,
    })),
  }),
}));
vi.mock("@/lib/hooks/useMedia", () => ({ useDayMedia: () => ({ media: [] }) }));

it.each(["bbdc", "library"] as const)("shows %s as a readonly source row in all tasks, not in journal notes", kind => {
  state.query = "goal=g";
  state.sourceRecords = [{ date: "2026-09-16", source: "source", text: "Source title", excerpt: "Source title", start: 0, end: 0, snapshot: "", targets: ["g"], links: [], measurements: [], simpleList: false, revisions: [], editable: false,
    automatic: { kind, recordId: "source-id", factDate: "2026-09-16", label: kind === "library" ? "微信读书" : kind, value: 12, unit: "本", href: "/library/A%20%26%20B" } }];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  const tasks = html.match(/<section aria-label="全部任务"[^]*?<\/section>/)![0];
  expect(tasks).toContain("Source title");
  expect(tasks).toContain("2026-09-16");
  expect(tasks).toContain("12 本");
  expect(tasks).toContain("只读");
  expect(tasks).toContain('href="/library/A%20%26%20B"');
  expect(tasks).not.toMatch(/type="checkbox"|编辑|draggable|暂无任务/);
  expect(html.match(/data-source-record-id="source-id"/g)).toHaveLength(1);
  expect(html).toContain('aria-label="数值趋势"');
  expect(html).not.toContain("进度与随记");
});

it.each(["today", "week", "month"])("keeps source records accessible outside completion counts in global %s view", exec => {
  state.query = `exec=${exec}&date=2026-09-16&month=2026-09`;
  state.sourceRecords = [{ date: "2026-09-16", source: "source", text: "Synced words", excerpt: "Synced words", start: 0, end: 0, snapshot: "", targets: ["g"], links: [], measurements: [], simpleList: false, revisions: [], editable: false,
    automatic: { kind: "bbdc", recordId: "words", factDate: "2026-09-16", label: "不背单词", value: 20, unit: "词", href: "/diary?date=2026-09-16" } }];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('aria-label="来源记录"');
  expect(html).toContain("Synced words");
  expect(html).toContain("来源记录 · 1");
  expect(state.execution?.plans).toEqual([]);
});

it.each(["week", "month"] as const)("returns to actual today after a date jump and switching to %s", (exec) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 8, 15, 12));
  try {
    const render = () => renderToStaticMarkup(React.createElement(TaskbookWorkspace));
    render();
    state.execution!.onNavigate({ date: "2026-08-03", month: "2026-08" });
    render();
    state.execution!.onTab(exec);
    render();
    expect(state.execution!.exec).toBe(exec);
    expect(state.execution!.date).toBe("2026-08-03");
    state.execution!.onBackToDay();
    render();
    expect(state.execution!.exec).toBe("today");
    expect(state.execution!.date).toBe("2026-09-15");
    expect(state.execution!.month).toBe("2026-09");
  } finally {
    vi.useRealTimers();
  }
});

it("switches to day without resetting a historical date and date selection does not navigate behind the sheet", () => {
  state.query = "exec=month&date=2026-08-03&month=2026-08";
  const render = () => renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  render();
  state.execution!.onTab("today");
  render();
  expect(state.execution!.date).toBe("2026-08-03");
  state.execution!.onPickDate("2026-07-17");
  render();
  expect(state.execution).toMatchObject({ exec: "today", date: "2026-08-03", month: "2026-08" });
});

it.each([
  ["metric", 0], ["metric", 2],
  ["metric", -1], ["direction", 1],
] as const)("keeps ordinary overview focused on overall progress (%s %s)", (mode, count) => {
  state.query = "goal=g&month=2026-09";
  state.goalMode = mode;
  state.goalMetric = "event:旅行";
  state.detail = {
    goal: { rel: "g", body: "", title: "学习", year: 2026, status: "active", mode, taskbookPolicy: "v1", metric: { source: "event:旅行", target: 2 } },
    progress: { value: .5, current: 1, target: 2 },
    time: { elapsed: .7, delta: -.2, label: "落后" },
    monthly: [{ month: "2026-09", count }],
    contributions: [{ source: "event:旅行", kind: "event", items: [{ date: "2026-09-01", text: "old contribution preview" }] }], planItems: [],
  };
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("本月指标");
  expect(html).not.toContain("old contribution preview");
  expect(html).not.toContain("更多与归档");
  expect(html).toContain("查看全部");
  expect(html).toContain('href="/goals/%E5%AD%A6%E4%B9%A0?year=2026"');
  expect(html).not.toContain("配额");
  expect(html).not.toContain("本月目标");
  expect(html).not.toContain("相关习惯");
  expect(html).toContain('aria-label="我的碎碎念"');
  expect(html).not.toContain('aria-label="随记文字"');
  if (mode !== "direction") {
    expect(html).toContain("1 / 2 次");
    expect(html).toContain("50%");
    expect(html).not.toContain("时间进度参考");
  }
  state.query += "&mode=arrange";
  const arranged = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(arranged).not.toContain("配额");
});

it("labels quantity headline with the definition unit rather than extra monthly metrics", () => {
  state.query = "goal=g&month=2026-09";
  state.goalMetric = "quantity:q_savings1";
  state.quantities = [{ id: "q_savings1", name: "Personal/Goals/2026/公共年攒48.md#g_savings1", unit: "万元" }];
  state.detail = {
    goal: { rel: "g", body: "", title: "学习", year: 2026, status: "active", taskbookPolicy: "v1", metric: { source: state.goalMetric, target: 48 } },
    progress: { value: 1, current: 48, target: 48 },
    time: { elapsed: .7, delta: .3, label: "超前" },
    monthly: [{ month: "2026-08", count: 12 }, { month: "2026-09", count: 36 }],
    contributions: [], planItems: [],
  };
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("1 / 2 万元");
  expect(html).not.toContain("本月指标");
  expect(html).not.toContain("时间进度参考");
  state.quantities = [];
  const unavailable = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(unavailable).toContain("单位未知");
});

it.each(["habit:h_read0001", "event:旅行"])("unifies goal overview but preserves scheduling for non-habit primary goals (%s)", source => {
  state.query = "goal=g&mode=arrange&month=2026-09";
  state.goalMode = "metric";
  state.goalMetric = source;
  state.goalSources = ["habit:h_read0001"];
  state.habits = [{ id: "h_read0001", name: "Read" }];
  state.detail = {
    goal: { rel: "g", title: "学习", year: 2026, status: "active", body: "", taskbookPolicy: "v1", metric: { source, target: 10 }, sources: state.goalSources },
    progress: { current: 0, target: 10, value: 0 }, time: { elapsed: 0, delta: 0, label: "持平" },
    monthly: [], contributions: [], planItems: [],
  };
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("清单</button>");
  expect(html).not.toContain("排期</button>");
  expect(html).not.toContain('aria-label="周期范围"');
  expect(html).not.toContain('aria-label="计划视图"');
  expect(html).not.toContain("配额");
});

it("gives the goal journal a goal-scoped key", () => {
  const source = readFileSync("components/taskbook/TaskbookWorkspace.tsx", "utf8");
  const journalKey = [...source.matchAll(/<GoalJournal[^>]*key=\{([^}]+)\}/g)].map(match => match[1]).find(key => key.includes("selected.rel"));
  expect(journalKey).toContain("selected.rel");
});

it("keeps related habit loading errors visible without empty placeholders", () => {
  state.query = "goal=g";
  state.habitsError = true;
  expect(renderToStaticMarkup(React.createElement(TaskbookWorkspace))).toContain("习惯加载失败");
});

it("renders goal plan lists as compact rows in a divide-y container", () => {
  state.query = "goal=g";
  state.plans = [
    {
      id: "row-1",
      goal: { rel: "g" },
      parentId: null,
      title: "行化条目",
      notes: "",
      schedule: { precision: "none" },
      state: "todo",
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("divide-y");
  expect(html).toContain('data-plan-id="row-1"');
  expect(html).toContain("行化条目");
});

it("shows the goal journal inline (not collapsible) in the taskbook", () => {
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('aria-label="我的碎碎念"');
});

it("compacts the goal detail header and toolbar", () => {
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('bg-[var(--card)] p-3"'); // panel 收紧（原为 p-4）
  expect(html).toContain("min-h-8"); // 工具控件降高
  expect(html).toContain("编辑目标");
  expect(html).toContain("← 返回全局安排");
});

it.each([
  [undefined, undefined, "lucide-target", undefined],
  ["book-open", "#123456:#abcdef", "lucide-book-open", "background:#123456;color:#abcdef"],
])("renders the saved or default goal icon in both rail and detail (%s)", (icon, tint, iconClass, colors) => {
  state.query = "goal=g";
  state.goalIcon = icon;
  state.goalIconTint = tint;
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  const railGoal = html.match(/<button[^>]*title="学习"[^>]*>[\s\S]*?<\/button>/)?.[0];
  const heading = html.match(/<h2[^>]*>[\s\S]*?学习[\s\S]*?<\/h2>/)?.[0];
  for (const region of [railGoal, heading]) {
    expect(region).toContain(iconClass);
    if (colors) expect(region).toContain(colors);
  }
});

it("places return navigation before the goal header rather than beside its title", () => {
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toMatch(/← 返回全局安排<\/button><header\b/);
});

it("lets the goals rail grow with the page", () => {
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("md:sticky md:top-6");
  expect(html).toContain('aria-label="目标列表" class="space-y-0.5"');
  expect(html).not.toContain("var(--rail-h");
});

it("sizes the sticky adventure pool to the room below the page header", () => {
  state.query = "rail=pool";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("md:sticky md:top-6");
  expect(html).toContain("md:h-[min(36rem,var(--rail-h,calc(100dvh_-_3rem)))]");
  expect(html).toContain("lg:h-[var(--rail-h,calc(100dvh_-_3rem))]");
});

it("shows a date picker for the selected day instead of day navigation buttons", () => {
  state.query = "date=2026-09-13";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toMatch(/<input[^>]*type="date"[^>]*aria-label="选择日期"[^>]*value="2026-09-13"/);
  expect(html).not.toContain("上一日");
  expect(html).not.toContain("下一日");
  expect(html).toContain(">今天</button>");
});

it("renders the execution home with rail tabs and no legacy plans link", () => {
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toMatch(/^<div class="w-full space-y-3 md:space-y-5"/);
  for (const text of [
    "目标与计划",
    "习惯管理",
    "新建目标",
    "冒险池",
    "今日",
    ">周</button>",
    ">月</button>",
    "今日打卡",
    "今日事项",
    'aria-label="新增"',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('href="/plans"');
  expect(html).not.toContain("统计页签");
});

it.each(["metric", "direction"] as const)("resolves the selected %s goal source label", (mode) => {
  state.query = "goal=g";
  state.goalMode = mode;
  state.goalMetric = "habit:h_readbook";
  state.habits = [{ id: "h_readbook", name: "Reading" }];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("Reading");
  expect(html).not.toContain("habit:Reading");
  expect(html).not.toContain("habit:h_readbook");
});

it("places the occasional goal journal below related habits", () => {
  state.query = "goal=g";
  state.goalMetric = "habit:h_readbook";
  state.habits = [{ id: "h_readbook", name: "Reading" }];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("相关习惯");
  expect(html).toContain('aria-label="我的碎碎念"');
  expect(html.indexOf("相关习惯")).toBeLessThan(html.indexOf('aria-label="我的碎碎念"'));
});

it.each(["goals", "pool"])("shows only the %s creation entry below the rail tabs", (rail) => {
  state.query = `rail=${rail}`;
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  const sidebar = html.match(/<aside\b[^>]*aria-label="目标与冒险池"[\s\S]*?<\/aside>/)?.[0] ?? "";
  const entry = rail === "goals" ? "新建目标" : "丢个想法进池";
  const other = rail === "goals" ? "丢个想法进池" : "新建目标";
  expect(sidebar).toContain(entry);
  expect(sidebar).not.toContain(other);
  expect(sidebar.indexOf(entry)).toBeGreaterThan(sidebar.indexOf('</nav>'));
  if (rail === "goals") expect(sidebar.match(/新建目标/g)).toHaveLength(1);
});

it("renders the pool tab with quick-add, items and claim flow entry", () => {
  state.query = "rail=pool";
  state.plans = [
    {
      id: "pool-1",
      title: "想试试做陶艺",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
      origin: "quick",
      inPool: true,
    },
    {
      id: "tree-1",
      title: "树里的计划",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("丢个想法进池");
  expect(html).toContain("冒险池 · 1");
  expect(html).toContain("想试试做陶艺");
  expect(html).toContain("抽一个");
  expect(html).toContain("领取");
  expect(html).toContain("删除");
  expect(html).not.toContain("树里的计划");
});

it("keeps pool items out of execution lists and badges claimed ones", () => {
  state.query = "exec=month&month=2026-09";
  state.plans = [
    {
      id: "pool-1",
      title: "池里的灵感",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
      origin: "quick",
      inPool: true,
    },
    {
      id: "claimed-1",
      title: "已领取的灵感",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
      origin: "quick",
      fromPool: true,
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).not.toContain("池里的灵感");
  expect(html).toContain("已领取的灵感");
  expect(html).toContain("来自冒险池");
  expect(html).toContain("放回池里");
});

it("does not badge or offer return-to-pool for dashboard quick-added plans", () => {
  state.query = "exec=month&month=2026-09";
  state.plans = [
    {
      id: "quick-1",
      title: "仪表盘加的今日事项",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
      origin: "quick",
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("仪表盘加的今日事项");
  expect(html).not.toContain("来自冒险池");
  expect(html).not.toContain("放回池里");
});

it("folds overdue items quietly into a batch-reschedule group", () => {
  state.query = "";
  state.plans = [
    {
      id: "late-1",
      title: "昨天的事",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "day", start: "2020-01-01", end: "2020-01-01" },
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("之前没做的 (1)");
  expect(html).toContain("重新安排全部");
  expect(html).not.toContain("逾期");
});

it("lists overdue items inside the goal-view batch-reschedule fold", () => {
  state.query = "goal=g";
  state.plans = [
    {
      id: "late-g",
      title: "拖到现在的事",
      notes: "",
      parentId: null,
      goal: { rel: "g" },
      state: "todo",
      schedule: { precision: "day", start: "2020-01-01", end: "2020-01-01" },
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("之前没做的 (1)");
  // 任务树一次 + 折叠区内一次：折叠区不再是空的
  expect(html.match(/拖到现在的事/g)?.length).toBeGreaterThanOrEqual(2);
});

it("renders direction goals without target framing", () => {
  state.goalMode = "direction";
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("方向目标");
  expect(html).toContain("已积累 1");
  expect(html).not.toContain("目标进度");
  expect(html).not.toContain("50%");
});

it("shows pending pool items attached to the selected goal", () => {
  state.query = "goal=g";
  state.plans = [
    {
      id: "pool-g",
      title: "挂在学习上的灵感",
      notes: "",
      parentId: null,
      goal: { rel: "g" },
      state: "todo",
      schedule: { precision: "none" },
      origin: "quick",
      inPool: true,
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("待领取");
  expect(html).toContain("挂在学习上的灵感");
  expect(html).toContain("领取");
});

it("guides empty goals toward first tasks", () => {
  state.query = "goal=g";
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("暂无任务");
  expect(html).toContain("去冒险池看看");
});

it("相关习惯 = 主指标 habit ∪ sources habit;标签只有计量来源/贡献来源", () => {
  state.query = "goal=g";
  state.goalMetric = "habit:h_read0001";
  state.goalSources = ["habit:h_medit001"];
  state.habits = [
    { id: "h_read0001", name: "阅读" },
    { id: "h_medit001", name: "冥想" },
    { id: "h_other001", name: "无关习惯" },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("相关习惯");
  expect(html).toContain("计量来源");
  expect(html).toContain("关联");
  expect(html).not.toContain("支持习惯");
  expect(html).not.toContain("无关习惯");
});

it("quantity 主指标经 h.quantity 反查相关习惯并标计量来源", () => {
  state.query = "goal=g";
  state.goalMetric = "quantity:q_words001";
  state.habits = [
    { id: "h_words001", name: "背单词", quantity: "q_words001" },
    { id: "h_other001", name: "无关习惯" },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain("计量来源");
  expect(html).not.toContain("无关习惯");
});

it("bundles the actual workspace for browsers without server dependencies", async () => {
  const result = await build({
    entryPoints: ["components/taskbook/TaskbookWorkspace.tsx", "components/habits/HabitsWorkspace.tsx", "app/(main)/habits/[name]/page.tsx", "app/(main)/plans/page.tsx"],
    outdir: "/tmp/workasis-bundle-check",
    bundle: true,
    platform: "browser",
    write: false,
    metafile: true,
    jsx: "automatic",
  });
  expect(
    Object.keys(result.metafile!.inputs).some((path) =>
      /better-sqlite3|lib\/vault\/store|lib\/stats\/db/.test(path),
    ),
  ).toBe(false);
});

it("renders month-only plans once and unscheduled plans outside day cells", () => {
  state.query = "goal=all&mode=arrange&view=month&month=2026-09";
  state.plans = [
    {
      id: "month-plan",
      title: "月份成果",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "month", start: "2026-09", end: "2026-10" },
    },
    {
      id: "unscheduled",
      title: "自由行动",
      notes: "",
      parentId: null,
      goal: null,
      state: "todo",
      schedule: { precision: "none" },
    },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html.match(/data-plan-id="month-plan"/g)).toHaveLength(1);
  expect(html.match(/data-plan-id="unscheduled"/g)).toHaveLength(1);
  // 月历只画当月日期,不出邻月格
  expect(html).not.toContain("2026-08-31");
  expect(html).not.toContain("2026-10-01");
  expect(html).toContain('title="查看当日安排"');
  expect(html).toContain("月份计划");
  expect(html).toContain('data-plan-id="month-plan" draggable="false"');
  expect(html).toContain('data-plan-id="unscheduled" draggable="false"');
});

it.each(["mode=decompose&period=month", "mode=arrange&view=week&filter=today"])("shows the complete recursive tree despite legacy filters (%s)", query => {
  state.query = `goal=g&parent=child&date=2026-09-11&month=2026-09&${query}`;
  state.plans = [
    {
      id: "parent",
      title: "直属成果",
      notes: "",
      parentId: null,
      goal: { rel: "g" },
      state: "todo",
      schedule: { precision: "none" },
    },
    {
      id: "child",
      title: "下级行动",
      notes: "",
      parentId: "parent",
      goal: { rel: "g" },
      state: "todo",
      schedule: { precision: "none" },
    },
    { id: "grandchild", title: "Outside month", notes: "kept notes", parentId: "child", goal: { rel: "g" }, state: "done", schedule: { precision: "day", start: "2026-12-01", end: "2026-12-01" }, origin: "apple" },
    { id: "finished", title: "Finished child", notes: "", parentId: "parent", goal: { rel: "g" }, state: "done", schedule: { precision: "none" } },
    { id: "other", title: "Other goal", notes: "", parentId: null, goal: { rel: "other" }, state: "todo", schedule: { precision: "none" } },
    { id: "overdue-child", title: "Earlier action", notes: "", parentId: "child", goal: { rel: "g" }, state: "todo", schedule: { precision: "day", start: "2020-01-01", end: "2020-01-01" } },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('data-plan-id="parent"');
  for (const id of ["parent", "child", "grandchild", "finished"]) {
    expect(html.match(new RegExp(`data-plan-id="${id}"`, "g"))).toHaveLength(1);
  }
  // 逾期任务:任务树一次 + 「之前没做的」折叠区一次
  expect(html.match(/data-plan-id="overdue-child"/g)).toHaveLength(2);
  expect(html).not.toContain('data-plan-id="other"');
  expect(html).toContain('aria-label="下级行动 子计划"');
  expect(html).toContain("kept notes");
  expect(html).toContain("来自苹果");
  expect(html).toContain(">编辑</button>");
  expect(html).toContain(">改期…</button>");
  expect(html).toContain("包含子计划，不能删除");
  expect(html).toContain("批量完成整支");
  expect(html).toContain("由子计划汇总");
});

it("renders imported calendar events with a working checkbox instead of a read-only label", () => {
  state.query = "goal=g&exec=month";
  state.plans = [
    { id: "evt", title: "看牙", goal: { rel: "g" }, parentId: null, notes: "", schedule: { precision: "none" }, state: "todo", importedEvent: true, origin: "apple" },
  ];
  const html = renderToStaticMarkup(React.createElement(TaskbookWorkspace));
  expect(html).toContain('aria-label="看牙 完成状态"');
  expect(html).not.toContain(">事件</span>");
});
