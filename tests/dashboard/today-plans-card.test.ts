import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import TodayPlansCard from "@/components/dashboard/TodayPlansCard";
import AddItem from "@/components/dashboard/AddItem";
import PlanMenu from "@/components/taskbook/PlanMenu";
import type { TaskPlan } from "@/lib/taskbook/types";
import { recentReminders } from "@/lib/taskbook/reminders";

const state = vi.hoisted(() => ({
  plans: [] as TaskPlan[],
  appleEvents: [] as string[],
  mutate: vi.fn(),
  fetchSpy: vi.fn(),
}));

vi.mock("@/lib/hooks/useTaskbook", () => ({
  useTaskbook: () => ({
    data: {
      document: { plans: state.plans, order: { categories: [], goals: {} }, receipts: {} },
      etag: "e1",
      appleEvents: state.appleEvents,
    },
    error: undefined,
    isLoading: false,
    mutate: state.mutate,
    refresh: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

beforeEach(() => {
  state.plans = [];
  state.appleEvents = [];
  state.mutate = vi.fn(() => Promise.resolve({}));
  state.fetchSpy = vi.fn();
  vi.stubGlobal("fetch", state.fetchSpy);
});

const plan = (over: Partial<TaskPlan>): TaskPlan => ({
  id: "t_base0001",
  goal: null,
  parentId: null,
  title: "基础事项",
  notes: "",
  schedule: { precision: "day", start: "2026-09-14", end: "2026-09-14" },
  state: "todo",
  ...over,
});

function renderCard() {
  return renderToStaticMarkup(
    React.createElement(TodayPlansCard, { date: "2026-09-14" }),
  );
}

function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}
function cardTree() {
  let tree: React.ReactNode;
  function Capture() { tree = TodayPlansCard({ date: "2026-09-14" }); return null; }
  renderToStaticMarkup(React.createElement(Capture));
  return elements(tree);
}

it("uses the concise empty state and quick-entry prompt", () => {
  const html = renderCard();
  expect(html).toContain('>今天还没有计划</p>');
  expect(html).toContain('placeholder="添加今天要做的事…"');
  expect(html).not.toContain('aria-label="加入DDL"');
  expect(html).not.toContain('aria-label="DDL说明"');
});

it("renders only tasks due today from the taskbook snapshot", () => {
  state.plans = [
    plan({ id: "t_today001", title: "今天的事" }),
    plan({ id: "t_span0001", title: "跨天的事", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-15" } }),
    plan({ id: "t_done0001", title: "已完成的事", state: "done", completedAt: "2026-09-14T08:00:00.000Z" }),
    plan({ id: "t_later001", title: "明天的事", schedule: { precision: "day", start: "2026-09-15", end: "2026-09-15" } }),
    plan({ id: "t_free0001", title: "未排期的事", schedule: { precision: "none" } }),
    plan({ id: "t_pool0001", title: "池里的事", inPool: true }),
  ];
  const html = renderCard();
  expect(html).toContain("今天的事");
  expect(html).toContain("跨天的事");
  expect(html).toContain("已完成的事");
  expect(html).toContain("1/3");
  expect(html).not.toContain("明天的事");
  expect(html).not.toContain("未排期的事");
  expect(html).not.toContain("池里的事");
});

it("sinks completed plans and exposes long-press sorting only on todo rows", () => {
  state.plans = [
    plan({ id: "t_done0001", title: "先完成的事", state: "done", completedAt: "2026-09-14T08:00:00.000Z" }),
    plan({ id: "t_todo0001", title: "第一件未完成" }),
    plan({ id: "t_todo0002", title: "第二件未完成" }),
  ];
  const tree = cardTree();
  const rows = tree.filter(
    (el) => el.type === "li" && el.props["data-today-plan-id"] !== undefined,
  );
  expect(rows.map((row) => row.props["data-today-plan-id"])).toEqual([
    "t_todo0001",
    "t_todo0002",
    "t_done0001",
  ]);
  expect(rows.map((row) => row.props["data-plan-sortable"])).toEqual([
    "true",
    "true",
    undefined,
  ]);
  expect(rows.slice(0, 2).every((row) => typeof row.props.onPointerDown === "function"))
    .toBe(true);
});

it("hides plans completed before today even when their schedule spans today", () => {
  state.plans = [
    plan({ id: "t_today001", title: "今天的事" }),
    plan({
      id: "t_doneold1",
      title: "昨天就完成的事",
      state: "done",
      completedAt: "2026-09-13T08:00:00.000Z",
      schedule: { precision: "day", start: "2026-09-13", end: "2026-09-15" },
    }),
    plan({ id: "t_donex001", title: "无完成时间的旧事", state: "done" }),
  ];
  const html = renderCard();
  expect(html).toContain("今天的事");
  expect(html).toContain("0/1");
  expect(html).not.toContain("昨天就完成的事");
  expect(html).not.toContain("无完成时间的旧事");
});

it("toggling a row sends a state command", () => {
  state.plans = [plan({ id: "t_read0001", title: "阅读" })];
  const tree = cardTree();
  const toggle = tree.find(
    (el) => el.type === "button" && el.props["aria-label"] === "阅读 完成",
  )!;
  (toggle.props.onClick as () => void)();
  expect(state.mutate).toHaveBeenCalledWith({
    kind: "state",
    id: "t_read0001",
    state: "done",
  });
});
it("disables parent completion even when its only child is done", () => {
  state.plans = [plan({ id: "parent", title: "Parent" }), plan({ id: "child", parentId: "parent", state: "done" })];
  expect(renderCard()).toMatch(/<button[^>]*aria-label="Parent 完成"[^>]*disabled=""/);
});

it("untoggling a done row sends a state command back to todo", () => {
  state.plans = [plan({ id: "t_read0001", title: "阅读", state: "done", completedAt: "2026-09-14T08:00:00.000Z" })];
  const tree = cardTree();
  const toggle = tree.find(
    (el) => el.type === "button" && el.props["aria-label"] === "阅读 完成",
  )!;
  (toggle.props.onClick as () => void)();
  expect(state.mutate).toHaveBeenCalledWith({
    kind: "state",
    id: "t_read0001",
    state: "todo",
  });
});

it("routes shared menu unscheduling through the taskbook mutation", async () => {
  state.plans = [plan({ id: "t_read0001", title: "阅读" })];
  const tree = cardTree();
  const menu = tree.find(el => el.type === PlanMenu)!;
  await (menu.props.onWrite as React.ComponentProps<typeof PlanMenu>["onWrite"])({ kind: "schedule", changes: [{ id: "t_read0001", schedule: { precision: "none" } }] });
  expect(state.mutate).toHaveBeenCalledWith({
    kind: "schedule",
    changes: [{ id: "t_read0001", schedule: { precision: "none" } }],
  });
});

it("adding an ordinary item preserves today's schedule without enabling reminders", async () => {
  const tree = cardTree();
  const addItem = tree.find((el) => el.type === AddItem)!;
  await (addItem.props.onAdd as React.ComponentProps<typeof AddItem>["onAdd"])("新计划");
  expect(state.mutate).toHaveBeenCalledTimes(1);
  const command = state.mutate.mock.calls[0][0];
  expect(command.kind).toBe("create");
  expect(command.plan).toMatchObject({
    title: "新计划",
    ddl: false,
    state: "todo",
    schedule: { precision: "day", start: "2026-09-14", end: "2026-09-14" },
  });
  expect(command.plan.id).toMatch(/^t_[A-Za-z0-9_-]+$/);
  expect(recentReminders([command.plan], "2026-09-14")).toEqual([]);
});

it("does not request /api/plans", () => {
  state.plans = [plan({ id: "t_read0001", title: "阅读" })];
  renderCard();
  const urls = state.fetchSpy.mock.calls.map((call) => String(call[0]));
  expect(urls.some((url) => url.includes("/api/plans"))).toBe(false);
});

it("renders overdue plans below today's items with red original dates", () => {
  state.plans = [
    plan({ id: "t_oldday1", title: "昨天未完成", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
    plan({ id: "t_today001", title: "今天的事" }),
    plan({ id: "t_done0001", title: "已完成的事", state: "done", completedAt: "2026-09-14T08:00:00.000Z" }),
    plan({ id: "t_oldmon1", title: "上月未完成", schedule: { precision: "month", start: "2026-08", end: "2026-08" } }),
  ];
  const html = renderCard();
  const heading = html.indexOf("之前没做的 (2)");
  expect(heading).toBeGreaterThan(-1);
  expect(html.indexOf("今天的事")).toBeLessThan(heading);
  expect(html.indexOf("已完成的事")).toBeLessThan(heading);
  expect(html.indexOf("昨天未完成")).toBeGreaterThan(heading);
  expect(html.indexOf("上月未完成")).toBeGreaterThan(heading);
  expect(html).toContain("1/2");

  const tree = cardTree();
  for (const date of ["2026-09-13", "2026-08"]) {
    const label = tree.find((el) => el.props["aria-label"] === `原计划 ${date}，已过期`);
    expect(label?.props.children).toBe(date);
    expect(label?.props.className).toContain("text-red-500");
  }
});

it("uses existing overdue exclusions while retaining overdue DDL plans", () => {
  state.appleEvents = ["t_apple001"];
  state.plans = [
    plan({ id: "t_ddlold1", title: "逾期 DDL", ddl: true, schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
    plan({ id: "t_poolold1", title: "池中旧事", inPool: true, schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
    plan({ id: "t_apple001", title: "苹果旧事件", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
    plan({ id: "t_later001", title: "明天的事", schedule: { precision: "day", start: "2026-09-15", end: "2026-09-15" } }),
    plan({ id: "t_free0001", title: "未排期的事", schedule: { precision: "none" } }),
    plan({ id: "t_doneold1", title: "早已完成", state: "done", completedAt: "2026-09-13T08:00:00.000Z", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
  ];
  const html = renderCard();
  expect(html).toContain("今天还没有计划");
  expect(html).toContain("之前没做的 (1)");
  expect(html).toContain("逾期 DDL");
  expect(html).not.toContain("池中旧事");
  expect(html).not.toContain("苹果旧事件");
  expect(html).not.toContain("明天的事");
  expect(html).not.toContain("未排期的事");
  expect(html).not.toContain("早已完成");
});

it("toggling an overdue row sends the existing state command", () => {
  state.plans = [
    plan({ id: "t_old0001", title: "补交周报", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
  ];
  const tree = cardTree();
  const toggle = tree.find(
    (el) => el.type === "button" && el.props["aria-label"] === "补交周报 完成",
  )!;
  (toggle.props.onClick as () => void)();
  expect(state.mutate).toHaveBeenCalledWith({
    kind: "state",
    id: "t_old0001",
    state: "done",
  });
});

it("toggles imported calendar events like ordinary tasks", () => {
  state.plans = [plan({ id: "t_evt0001", title: "根管治疗", importedEvent: true, origin: "apple" })];
  const tree = cardTree();
  const toggle = tree.find(
    (el) => el.type === "button" && el.props["aria-label"] === "根管治疗 完成",
  )!;
  (toggle.props.onClick as () => void)();
  expect(state.mutate).toHaveBeenCalledWith({
    kind: "state",
    id: "t_evt0001",
    state: "done",
  });
});

it("renders imported events without menu or row editor, keeping source tag and count", () => {
  state.plans = [
    plan({ id: "t_evt0001", title: "根管治疗", importedEvent: true, origin: "apple" }),
    plan({ id: "t_task001", title: "Kimi报销" }),
  ];
  const html = renderCard();
  expect(html).toContain("· 来自苹果");
  expect(html).toContain("0/2");
  const tree = cardTree();
  expect(tree.filter((el) => el.type === PlanMenu)).toHaveLength(1);
  const rows = tree.filter((el) => el.type === "li");
  expect(rows).toHaveLength(2);
  expect(rows.filter((el) => el.props.onClick)).toHaveLength(1);
});

it("bounds the combined plan list with an internal vertical scroller", () => {
  state.plans = [
    plan({ id: "t_today001", title: "今天的事" }),
    plan({ id: "t_old0001", title: "昨天未完成", schedule: { precision: "day", start: "2026-09-13", end: "2026-09-13" } }),
  ];
  const tree = cardTree();
  const scroller = tree.find(
    (el) => el.type === "div" && String(el.props.className).includes("overflow-y-auto"),
  );
  expect(scroller).toBeDefined();
  expect(scroller?.props.className).toContain("max-h-72");
});
