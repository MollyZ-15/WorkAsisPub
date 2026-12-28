import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";
import ExecutionPanel from "@/components/taskbook/ExecutionPanel";
import EventDialog from "@/components/events/EventDialog";
import OngoingEvents from "@/components/events/OngoingEvents";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import GoalRail from "@/components/taskbook/GoalRail";
import GoalTaskTree from "@/components/taskbook/GoalTaskTree";
import PlanDialog from "@/components/taskbook/PlanDialog";
import GoalJournal from "@/components/goals/GoalJournal";
import type { GoalDetail } from "@/lib/goals/detail";
import type { TaskPlan } from "@/lib/taskbook/types";

// Run workspace event handlers with persistent hook state; render its real children
// with React's server renderer (this repository has no DOM test environment).
const harness = vi.hoisted(() => ({
  active: false, cursor: 0, slots: [] as unknown[],
  mutate: vi.fn(), exec: "today",
  replace: vi.fn(), saveGoal: vi.fn(),
  goal: "", parent: "",
  month: "2026-09",
  metric: undefined as { source: string; target: number } | undefined,
  detail: undefined as GoalDetail | undefined,
}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState(initial: unknown) {
      if (!harness.active) return actual.useState(initial);
      const index = harness.cursor++;
      if (!(index in harness.slots)) harness.slots[index] = initial;
      return [harness.slots[index], (value: unknown) => { harness.slots[index] = typeof value === "function" ? value(harness.slots[index]) : value; }];
    },
    useRef(initial: unknown) {
      if (!harness.active) return actual.useRef(initial);
      const index = harness.cursor++;
      if (!(index in harness.slots)) harness.slots[index] = { current: initial };
      return harness.slots[index];
    },
    useEffect: (...args: Parameters<typeof actual.useEffect>) => {
      if (!harness.active) actual.useEffect(...args);
    },
  };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/",  useSearchParams: () => new URLSearchParams({ goal: harness.goal, parent: harness.parent, exec: harness.exec, date: "2026-09-11", month: harness.month }),
  useRouter: () => ({ replace: harness.replace, refresh: vi.fn() }),
}));
vi.mock("swr", () => ({ default: (key: string) => ({ data: key === "/api/quantities/definitions" ? { quantities: [{ id: "q_pages001", name: "Pages", unit: "pages" }] } : harness.detail, mutate: async () => {} }), useSWRConfig: () => ({ mutate: vi.fn() }) }));
vi.mock("@/lib/hooks/useGoals", () => ({ useGoals: () => ({ save: harness.saveGoal, goals: ["g1", "g2"].map(rel => ({ rel, title: rel, year: 2026, metric: harness.metric, mode: harness.detail ? "metric" : "direction", progress: { current: 0, target: 0, value: 0 } })) }) }));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: [] }) }));
vi.mock("@/lib/hooks/useTaskbook", () => ({
  useTaskbook: () => ({ data: { document: { plans } }, mutate: harness.mutate }),
}));

const plans: TaskPlan[] = ["item1", "item2", "finished", "parent", "child", "overdue"].map((id) => ({
  id, title: id, notes: "", goal: null, parentId: id === "child" ? "parent" : null,
  state: id === "finished" ? "done" : "todo",
  schedule: { precision: "day", start: id === "overdue" ? "2026-09-10" : "2026-09-11", end: id === "overdue" ? "2026-09-10" : "2026-09-11" },
}));

function workspace() {
  harness.cursor = 0;
  harness.active = true;
  try { return TaskbookWorkspace(); }
  finally { harness.active = false; }
}

function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}

function checkbox(tree: React.ReactNode, id: string) {
  const execution = elements(tree).find((element) => element.type === ExecutionPanel)!;
  const renderPlan = execution.props.renderPlan as React.ComponentProps<typeof ExecutionPanel>["renderPlan"];
  return elements(renderPlan(plans.find((plan) => plan.id === id)!)).find((element) => element.props.type === "checkbox")!;
}

function row(html: string, id: string) {
  return html.match(new RegExp(`<article\\b[^>]*data-plan-id="${id}"[^]*?</article>`))![0];
}

/** 日列表外的周/月日历只渲染预览按钮,定位同一计划的预览标记。 */
function preview(html: string, id: string) {
  return html.match(new RegExp(`<button\\b[^>]*data-plan-id="${id}"[^>]*>[^]*?</button>`))![0];
}

beforeEach(() => {
  harness.slots = [];
  harness.goal = "";
  harness.parent = "";
  harness.month = "2026-09";
  harness.detail = undefined;
  harness.metric = undefined;
  harness.mutate.mockReset();
  harness.replace.mockReset();
  harness.saveGoal.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-11T12:00:00"));
});
afterEach(() => vi.useRealTimers());
it("edits a zero amount through the dialog and completes without an amount payload", async () => {
  const plan = plans[0];
  plan.contribution = { source: "quantity:q_pages001" };
  harness.mutate.mockResolvedValue({ etag: "saved" });
  try {
    let tree = workspace();
    (checkbox(tree, plan.id).props.onChange as () => void)();
    expect(harness.mutate).not.toHaveBeenCalled();
    const execution = elements(tree).find(e => e.type === ExecutionPanel)!;
    const renderPlan = execution.props.renderPlan as React.ComponentProps<typeof ExecutionPanel>["renderPlan"];
    const title = elements(renderPlan(plan)).find(e => e.type === "button" && e.props.children === plan.title)!;
    (title.props.onClick as () => void)();
    const dialog = elements(workspace()).find(e => e.type === PlanDialog)!;
    expect(dialog.props.quantityUnit).toBe("pages");
    await (dialog.props.onSave as (plan: TaskPlan) => Promise<void>)({ ...plan, amount: 0 });
    expect(harness.mutate).toHaveBeenCalledWith({ kind: "edit", id: plan.id, patch: expect.objectContaining({ amount: 0 }) }, undefined);
    await Promise.resolve();
    plan.amount = 0;
    tree = workspace();
    (checkbox(tree, plan.id).props.onChange as () => void)();
    await vi.waitFor(() => expect(harness.mutate).toHaveBeenCalledWith({ kind: "state", id: plan.id, state: "done" }, undefined));
    await Promise.resolve();
    plan.state = "done";
    (checkbox(workspace(), plan.id).props.onChange as () => void)();
    await vi.waitFor(() => expect(harness.mutate).toHaveBeenLastCalledWith({ kind: "state", id: plan.id, state: "todo" }, undefined));
  } finally {
    delete plan.contribution;
    delete plan.amount;
    plan.state = "todo";
  }
});

it.each(["日", "周", "月"])("opens global %s from a goal without losing the date anchor", label => {
  harness.goal = "g1";
  harness.parent = "old-branch";
  const nav = elements(workspace()).find(e => e.props["aria-label"] === "执行范围")!;
  expect(nav).toBeDefined();
  const tab = elements(nav).find(e => e.type === "button" && e.props.children === label)!;
  (tab.props.onClick as () => void)();
  const href = harness.replace.mock.calls.at(-1)![0];
  const query = new URL(href, "https://local.test").searchParams;
  expect(query.get("goal")).toBe("");
  expect(query.get("parent")).toBe("");
  expect(query.get("date")).toBe("2026-09-11");
  expect(query.get("month")).toBe("2026-09");
   expect(query.get("exec")).toBe(({ 日: "today", 周: "week", 月: "month" })[label]);
  harness.goal = query.get("goal")!;
  harness.parent = query.get("parent")!;
  harness.exec = query.get("exec")!;
  const execution = elements(workspace()).find(e => e.type === ExecutionPanel)!;
  expect(execution.props.plans).toEqual(plans);
});

it("picks a global date from the goal toolbar and synchronizes its month", () => {
  harness.goal = "g1";
  harness.parent = "old-branch";
  const picker = elements(workspace()).find(e => e.props["aria-label"] === "选择日期")!;
  expect(picker).toBeDefined();
  (picker.props.onChange as (event: unknown) => void)({ target: { value: "2026-12-03" } });
  const query = new URL(harness.replace.mock.calls.at(-1)![0], "https://local.test").searchParams;
  expect(Object.fromEntries(query)).toMatchObject({ goal: "", parent: "", date: "2026-12-03", month: "2026-12" });
});

it.each(["", "g1"])("navigates journal goal tags without resetting dates (%s)", goal => {
  harness.goal = goal;
  const journal = elements(workspace()).find(e => e.type === GoalJournal)!;
  expect(journal.props.presentation).toBe("taskbook");
  expect(journal.props.goalTargets).toEqual({ g1: { id: "g1", title: "g1" }, g2: { id: "g2", title: "g2" } });
  (journal.props.onGoalNavigate as (rel: string) => void)("g2");
  expect(Object.fromEntries(new URL(harness.replace.mock.calls.at(-1)![0], "https://local.test").searchParams)).toMatchObject({ goal: "g2", parent: "", date: "2026-09-11", month: "2026-09" });
});

it("clears the selected calendar day when navigating to another period", () => {
  harness.exec = "week";
  const execution = () => elements(workspace()).find(e => e.type === ExecutionPanel)!;
  (execution().props.onPickDate as (date: string) => void)("2026-09-16");
  expect(execution().props.selectedDate).toBe("2026-09-16");
  (execution().props.onNavigate as (patch: unknown) => void)({ date: "2026-10-11", month: "2026-10" });
  expect(execution().props.selectedDate).toBeUndefined();
});

it("passes canonical completed quantity roots as a separate actual-date journal series", () => {
  harness.goal = "g1";
  harness.metric = { source: "quantity:q_pages001", target: 100 };
  harness.detail = { goal: { taskbookGoalId: "goal-id" }, monthly: [] } as unknown as GoalDetail;
  const original = plans.map(p => ({ ...p }));
  try {
    for (const p of plans) Object.assign(p, { goal: { rel: "g1", id: "goal-id" }, contribution: { source: "quantity:q_pages001" }, amount: 99, completedAt: "2026-08-03T10:00:00Z" });
    Object.assign(plans[0], { state: "done", amount: 0 });
    Object.assign(plans[1], { state: "done", amount: 2.5 });
    plans[2].importedEvent = true;
    plans[3].state = "done"; // unfinished child invalidates a stale done root
    const journal = elements(workspace()).find(e => e.type === GoalJournal)!;
    expect(journal.props.taskSeries).toMatchObject({ name: "实际数量（任务）", points: [
      { source: "task:item1", date: "2026-08-03", value: 0 },
      { source: "task:item2", date: "2026-08-03", value: 2.5 },
    ] });
  } finally { plans.splice(0, plans.length, ...original); }
});
it("renders a compact editable date and goal provenance in task rows", () => {
  harness.exec = "today";
  plans[0].goal = { rel: "g1" };
  try {
    const html = renderToStaticMarkup(workspace());
    expect(row(html, "item1")).toContain('aria-label="编辑 item1 日期"');
    expect(row(html, "item1")).toContain("9/11");
    expect(row(html, "item1")).toContain('data-goal-tag="g1"');
    expect(row(html, "item1")).not.toContain(">2026-09-11 / 2026-09-11<");
  } finally { plans[0].goal = null; }
});

it("adds a child on the selected date to its explicit row, not a legacy parent filter", () => {
  harness.goal = "g1";
  harness.parent = "old-branch";
  harness.detail = {
    goal: { rel: "g1", title: "g1", year: 2026, status: "active", body: "", taskbookGoalId: "g_stable01", mode: "direction" },
    progress: { current: 0, target: 0, value: 0 }, time: { elapsed: 0, delta: 0, label: "持平" }, monthly: [], contributions: [], planItems: [],
  };
  const original = plans[0].goal;
  plans[0].goal = { rel: "g1", id: "g_stable01" };
  try {
    const tree = elements(workspace()).find(e => e.type === GoalTaskTree)!;
    const render = tree.props.renderPlan as (plan: TaskPlan) => React.ReactNode;
    const add = elements(render(plans[0])).find(e => e.props["aria-label"] === "item1 添加子计划")!;
    expect(add).toBeDefined();
    (add.props.onClick as () => void)();
    const dialog = elements(workspace()).find(e => e.type === PlanDialog)!;
    expect(dialog.props.plan).toMatchObject({ parentId: "item1", goal: { rel: "g1", id: "g_stable01" }, schedule: { precision: "day", start: "2026-09-11", end: "2026-09-11" } });
  } finally { plans[0].goal = original; }
});

it("does not restore an old goal-specific date after visiting another goal", () => {
  harness.goal = "g1";
  const select = (goal: string) => {
    const rail = elements(workspace()).find(e => e.type === GoalRail)!;
    (rail.props.onSelectGoal as (goal: string) => void)(goal);
  };
  select("g2");
  harness.goal = "g2";
  harness.month = "2026-10";
  select("g1");
  const query = new URL(harness.replace.mock.calls.at(-1)![0], "https://local.test").searchParams;
  expect(query.get("month")).toBe("2026-10");
  expect(query.get("date")).toBe("2026-09-11");
  expect(query.get("parent")).toBe("");
});

it.each([false, true])("preserves the current view after editing a goal (renamed: %s)", async (renamed) => {
  harness.goal = "g1";
  harness.exec = "week";
  harness.detail = {
    goal: { rel: "g1", title: "g1", year: 2026, status: "active", body: "", mode: "direction" },
    progress: { current: 0, target: 0, value: 0 },
    time: { elapsed: 0, delta: 0, label: "持平" },
    monthly: [], contributions: [], planItems: [],
  };
  const edit = elements(workspace()).find(e => e.type === "button" && e.props.children === "编辑目标")!;
  (edit.props.onClick as () => void)();
  const dialog = elements(workspace()).find(e => e.type === GoalFormDialog)!;
  const save = dialog.props.onSave as React.ComponentProps<typeof GoalFormDialog>["onSave"];
  const input = { year: 2026, title: renamed ? "Renamed goal" : "g1", status: "active" as const, ...(renamed ? { originalTitle: "g1" } : {}) };
  await save(input, true);
  expect(harness.saveGoal).toHaveBeenCalledWith(input, true);
  expect(harness.replace).not.toHaveBeenCalled();
});

it("omits the goal header recording button and keeps global and existing events unscoped", () => {
  harness.goal = "g1";
  expect(elements(workspace()).some(e => e.type === "button" && e.props.children === "记一笔")).toBe(false);
  harness.goal = "";
  const execution = elements(workspace()).find(e => e.type === ExecutionPanel)!;
  (execution.props.onRecordEvent as () => void)();
  harness.goal = "g2";
  let dialog = elements(workspace()).find(e => e.type === EventDialog)!;
  expect(dialog.props.goalRel).toBeUndefined();
  (dialog.props.onClose as () => void)();
  harness.goal = "";
  const ongoing = elements(workspace()).find(e => e.type === OngoingEvents)!;
  (ongoing.props.onEdit as (event: unknown) => void)({ id: "existing" });
  harness.goal = "g1";
  dialog = elements(workspace()).find(e => e.type === EventDialog)!;
  expect(dialog.props.goalRel).toBeUndefined();
  expect(dialog.props.event).toEqual({ id: "existing" });
});

it.each(["today", "week", "month"])("keeps unrelated %s rows stable while blocking concurrent writes", async (exec) => {
  harness.exec = exec;
  let finish!: (value: { etag: string }) => void;
  harness.mutate.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const initial = workspace();
  const idle = renderToStaticMarkup(initial);
  const toggle = checkbox(initial, "item1").props.onChange as () => void;
  toggle();
  toggle(); // Same-render double activation must also be locked.
  const pending = workspace();
  const preventDefault = vi.fn();
  (checkbox(pending, "item2").props.onClick as (event: { preventDefault: () => void }) => void)({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  (checkbox(pending, "item2").props.onChange as () => void)();
  expect(harness.mutate).toHaveBeenCalledTimes(1);
  expect(harness.mutate).toHaveBeenCalledWith({ kind: "state", id: "item1", state: "done" }, undefined);
  const html = renderToStaticMarkup(pending);
  if (exec === "today") {
    const other = row(html, "item2");
    expect(other.match(/<input\b[^>]*>/)![0]).not.toMatch(/\sdisabled=""/);
    expect(other).toContain('aria-disabled="true"');
    expect(other.replaceAll(' disabled=""', '').replace('aria-disabled="true"', 'aria-disabled="false"').replace('draggable="false"', 'draggable="true"'))
      .toBe(row(idle, "item2"));
    expect(row(html, "item1")).toContain('aria-busy="true"');
    expect(row(html, "item1")).toContain("opacity-60");
    expect(html).not.toContain('data-plan-id="parent"');
    expect(row(html, "finished")).toMatch(/\sdisabled=""/);
    expect(other.match(/<button\b[^>]*disabled=""[^>]*>/g) ?? []).toHaveLength(6);
    for (const button of other.match(/<button\b[^>]*disabled=""[^>]*>/g) ?? []) {
      expect(button).not.toContain("disabled:opacity-");
    }
  } else {
    expect(preview(html, "item2")).toContain('draggable="false"');
    expect(preview(html, "item2").replace('draggable="false"', 'draggable="true"')).toBe(preview(idle, "item2"));
    expect(html).not.toMatch(/<button[^>]*data-plan-id="parent"/);
    expect(row(html, "parent")).toMatch(/\sdisabled=""/);
  }
  finish({ etag: "saved" });
  await Promise.resolve();
  const settled = renderToStaticMarkup(workspace());
  if (exec === "today") expect(row(settled, "item1")).not.toContain('aria-busy="true"');
  else expect(preview(settled, "item1")).toBe(preview(idle, "item1"));
});

it("clears local pending feedback and unlocks after a failed write", async () => {
  harness.exec = "today";
  let fail!: (error: Error) => void;
  harness.mutate.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  (checkbox(workspace(), "item1").props.onChange as () => void)();
  expect(row(renderToStaticMarkup(workspace()), "item1")).toContain('aria-busy="true"');
  fail(new Error("Save failed"));
  await Promise.resolve();
  const tree = workspace();
  const html = renderToStaticMarkup(tree);
  expect(html).toContain("Save failed");
  expect(row(html, "item1")).not.toContain('aria-busy="true"');
  expect(checkbox(tree, "item2").props["aria-disabled"]).toBe(false);
  harness.mutate.mockResolvedValue({ etag: "saved" });
  (checkbox(tree, "item2").props.onChange as () => void)();
  expect(harness.mutate).toHaveBeenCalledTimes(2);
  await Promise.resolve();
});

it("defaults a new task to the viewed day after opening a day link", () => {
  vi.setSystemTime(new Date("2026-09-10T12:00:00"));
  harness.exec = "today";
  const add = elements(workspace()).find(e=>e.props["aria-label"]==="新增")!;
  (add.props.onClick as ()=>void)();
  const dialog = elements(workspace()).find(e=>e.type===PlanDialog)!;
  expect((dialog.props.plan as TaskPlan).schedule).toEqual({precision:"day",start:"2026-09-11",end:"2026-09-11"});
  expect(harness.mutate).not.toHaveBeenCalled();
});

it.each([["下一天","2026-12-31","2027-01-01"],["上一天","2024-03-01","2024-02-29"]])("navigates %s across month boundaries without writing", (label,date,expected)=>{
  harness.exec="today";
  const panel = elements(workspace()).find(e=>e.type===ExecutionPanel)!;
  const props = panel.props as React.ComponentProps<typeof ExecutionPanel>;
  harness.active=true;
  try {
    const view = ExecutionPanel({...props,date,month:date.slice(0,7)});
    const button = elements(view).find(e=>e.props["aria-label"]===label)!;
    (button.props.onClick as ()=>void)();
  } finally {harness.active=false;}
  const query = new URL(harness.replace.mock.calls.at(-1)![0],"https://local.test").searchParams;
  expect(Object.fromEntries(query)).toMatchObject({exec:"today",date:expected,month:expected.slice(0,7)});
  expect(harness.mutate).not.toHaveBeenCalled();
});
