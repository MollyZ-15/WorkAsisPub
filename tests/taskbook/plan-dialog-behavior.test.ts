import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PlanDialog from "@/components/taskbook/PlanDialog";
import type { TaskPlan } from "@/lib/taskbook/types";
import RecordingForm from "@/components/goals/RecordingForm";
import { ScheduleFields } from "@/components/taskbook/ScheduleFields";
import RangeCalendar from "@/components/taskbook/RangeCalendar";
import Modal from "@/components/ui/Modal";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = typeof value === "function" ? value(state.values[index]) : value; }];
  },
}));
beforeEach(() => { state.values = []; state.cursor = 0; vi.stubGlobal("sessionStorage", { removeItem() {} }); });
afterEach(() => vi.unstubAllGlobals());

function editor(schedule: TaskPlan["schedule"], props: Partial<React.ComponentProps<typeof PlanDialog>> = {}) {
  const saved: TaskPlan[] = [];
  const plan: TaskPlan = { id: "task", title: "Read", notes: "Keep", goal: null, parentId: null, state: "todo", schedule };
  const onClose = vi.fn();
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    // View 的静态渲染允许展开 ScheduleFields 和 Modal，检查表单与关闭行为。
    const inner = node.type === ScheduleFields
      ? ScheduleFields(node.props as React.ComponentProps<typeof ScheduleFields>)
      : node.type === Modal
        ? Modal(node.props as React.ComponentProps<typeof Modal>)
        : null;
    // 展开了子组件就走它渲染出来的那棵树——children 已经在那儿了。
    // 两边都走会把整棵子树数两遍，`filter(...)[1]` 这类按下标取的断言就会取错。
    return inner ? [node, ...elements(inner)] : [node, ...elements(node.props.children)];
  }
  function inspect(action: (nodes: React.ReactElement<Record<string, unknown>>[]) => void) {
    function View() {
      state.cursor = 0;
      action(elements(PlanDialog({ plan, onClose, async onSave(value) { saved.push(value); }, ...props })));
      return null;
    }
    renderToStaticMarkup(React.createElement(View));
  }
  return { saved, onClose, inspect, async submit() {
    let result: unknown;
    inspect(nodes => { result = (nodes.find(n => n.type === "form")!.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} }); });
    await result;
  } };
}

it("creates a dated schedule directly from the calendar picker without precision selection", async () => {
  const view = editor({ precision: "none" });
  // 日历点选单日：onSelect 抛出 (d, d)，由 ScheduleFields 写回草稿。
  view.inspect(nodes => (nodes.find(n => n.type === RangeCalendar)!.props.onSelect as (r: { start: string; end: string }) => void)({ start: "2026-09-18", end: "2026-09-18" }));
  await view.submit();
  expect(view.saved[0].schedule).toEqual({ precision: "day", start: "2026-09-18", end: "2026-09-18" });
});

it("submits an explicit historical quantity date without changing schedule or completion time", async () => {
  const view = editor({ precision: "none" }, { quantity: true });
  view.inspect(nodes => {
    (nodes.find(n => n.props["aria-label"] === "任务数量")!.props.onChange as (e: unknown) => void)({ target: { value: "30000" } });
    const date = nodes.find(n => n.props["aria-label"] === "数量归属日期");
    expect(date).toBeDefined();
    (date!.props.onChange as (e: unknown) => void)({ target: { value: "2026-08-31" } });
  });
  await view.submit();
  expect(view.saved[0]).toMatchObject({ amount: 30000, quantityDate: "2026-08-31", schedule: { precision: "none" }, state: "todo" });
  expect(view.saved[0].completedAt).toBeUndefined();
});

it("updates the quantity unit when switching the draft goal, without retaining the initial goal unit", () => {
  const goals = ["running", "saving", "unknown"].map(rel => ({ rel, title: rel, year: 2026, status: "active" as const, metric: { source: `quantity:${rel}` }, progress: { value: 0, current: 0, target: 10 } }));
  const view = editor({ precision: "none" }, { creating: true, goals, quantityUnit: "km", quantityUnits: { running: "km", saving: "元" } });
  for (const [rel, unit] of [["running", "km"], ["saving", "元"], ["unknown", ""]]) {
    view.inspect(nodes => (nodes.find(n => n.props["aria-label"] === "关联目标")!.props.onChange as (e: unknown) => void)({ target: { value: rel } }));
    view.inspect(nodes => expect(nodes.find(n => n.type === "span" && n.props.className === "whitespace-nowrap")!.props.children).toBe(unit));
  }
});

it("retains the frozen contribution unit when editing even if the current goal unit differs", () => {
  const view = editor({ precision: "none" }, { quantity: true, quantityUnit: "km", quantityUnits: { running: "m" } });
  view.inspect(nodes => expect(nodes.find(n => n.type === "span" && n.props.className === "whitespace-nowrap")!.props.children).toBe("km"));
});

it.each(["escape", "cancel"])("record %s discards without confirmation but blocks closure while its writer is pending", action => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal("window", { confirm });
  const view = editor({ precision: "none" }, { creating: true });
  view.inspect(nodes => (nodes.find(n => n.type === "button" && n.props.children === "记录")!.props.onClick as () => void)());
  const leave = () => view.inspect(nodes => {
    if (action === "escape") (nodes.find(n => n.type === "dialog")!.props.onCancel as (e: unknown) => void)({ preventDefault() {} });
    else (nodes.find(n => n.type === RecordingForm)!.props.onCancel as () => void)();
  });
  view.inspect(nodes => (nodes.find(n => n.type === RecordingForm)!.props.onBusyChange as (busy: boolean) => void)(true));
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(view.onClose).not.toHaveBeenCalled();
  view.inspect(nodes => (nodes.find(n => n.type === RecordingForm)!.props.onBusyChange as (busy: boolean) => void)(false));
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(view.onClose).toHaveBeenCalledOnce();
});

it.each(["escape", "submit"])("confirms record loss on %s after switching back to task", async action => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal("window", { confirm });
  const view = editor({ precision: "none" }, { creating: true });
  for (const mode of ["记录", "任务"]) view.inspect(nodes => (nodes.find(n => n.type === "button" && n.props.children === mode)!.props.onClick as () => void)());
  const leave = async () => {
    if (action === "submit") await view.submit();
    else view.inspect(nodes => (nodes.find(n => n.type === "dialog")!.props.onCancel as (e: unknown) => void)({ preventDefault() {} }));
  };
  await leave();
  expect(confirm).toHaveBeenCalledOnce();
  expect(view.saved).toEqual([]);
  expect(view.onClose).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await leave();
  expect(view.onClose).toHaveBeenCalledOnce();
  expect(view.saved).toHaveLength(action === "submit" ? 1 : 0);
});

it("uses the same goal options for record selection and association resolution", () => {
  const goals = [{ rel: "active", title: "Active", year: 2026, status: "active" as const, progress: { value: 0, current: 0, target: 0 } }];
  const view = editor({ precision: "none" }, { creating: true, goals });
  view.inspect(nodes => expect(nodes.find(n => n.type === RecordingForm)!.props.goals).toEqual(goals));
});

it("retains task input after a failed save and retries the same draft", async () => {
  const onSave = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
  const removeItem = vi.fn();
  vi.stubGlobal("sessionStorage", { removeItem });
  const view = editor({ precision: "none" }, { onSave });
  await view.submit();
  expect(removeItem).not.toHaveBeenCalled();
  expect(view.onClose).not.toHaveBeenCalled();
  view.inspect(nodes => expect(nodes.find(n => n.props.role === "alert")!.props.children).toBe("offline"));
  await view.submit();
  expect(onSave.mock.calls[1][0]).toEqual(onSave.mock.calls[0][0]);
  expect(removeItem).toHaveBeenCalledOnce();
  expect(view.onClose).toHaveBeenCalledOnce();
});

it("cancel confirms unsaved changes, then removes only the current draft", () => {
  const confirm = vi.fn(() => false);
  const removeItem = vi.fn();
  vi.stubGlobal("window", { confirm });
  vi.stubGlobal("sessionStorage", { removeItem });
  const view = editor({ precision: "none" }, { draftKey: "current-draft" });
  view.inspect(nodes => (nodes.find(n => n.type === "input" && n.props.required)!.props.onChange as (e: unknown) => void)({ target: { value: "Changed" } }));
  const cancel = () => view.inspect(nodes => (nodes.find(n => n.type === "button" && n.props.children === "取消")!.props.onClick as () => void)());
  cancel();
  expect(confirm).toHaveBeenCalledOnce();
  expect(removeItem).not.toHaveBeenCalled();
  expect(view.onClose).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  cancel();
  expect(removeItem).toHaveBeenCalledExactlyOnceWith("current-draft");
  expect(view.onClose).toHaveBeenCalledOnce();
});
it("keeps a legacy month range unchanged when saving notes", async () => {
  const schedule = { precision: "month", start: "2026-08", end: "2026-10" } as const;
  const view = editor(schedule);
  await view.submit();
  expect(view.saved[0].schedule).toEqual(schedule);
});
it("allows clearing a day schedule without migrating it to another precision", async () => {
  const view = editor({ precision: "day", start: "2026-09-18", end: "2026-09-18" });
  view.inspect(nodes => (nodes.find(n => n.type === RangeCalendar)!.props.onClear as () => void)());
  await view.submit();
  expect(view.saved[0].schedule).toEqual({ precision: "none" });
});
it("allows clearing both optional month dates without opening advanced precision controls", async () => {
  const view = editor({ precision: "month", start: "2026-08", end: "2026-10" });
  view.inspect(nodes => nodes.filter(n => n.props.type === "month").forEach(n => (n.props.onChange as (e: unknown) => void)({ target: { value: "" } })));
  view.inspect(nodes => expect(nodes.find(n => n.props.type === "month")!.props.required).toBe(false));
  await view.submit();
  expect(view.saved[0]?.schedule).toEqual({ precision: "none" });
});
it("refuses a reversed range and preserves the editor", async () => {
  const view = editor({ precision: "day", start: "2026-09-18", end: "2026-09-17" });
  await view.submit();
  expect(view.saved).toEqual([]);
  expect(view.onClose).not.toHaveBeenCalled();
});
it.each([true, false])("uses persisted DDL only when editing (creating=%s)", async creating => {
  const schedule = { precision: "day", start: "2026-09-18", end: "2026-09-20" } as const;
  const view = editor(schedule, { creating, plan: { id: "ddl", title: "Exam", notes: "Keep", goal: null, parentId: null, state: "todo", schedule, ddl: true } });
  await view.submit();
  expect(view.saved[0].ddl).toBe(!creating);
  // 创建时不暴露 ddl 勾选（ddl 强制为 false），预填的 end 也保留——
  // 7a87458 起日历双击新建会把选中那天同时填进起止，由 browser-calendar-create.cjs 覆盖。
  expect(view.saved[0].schedule).toEqual(schedule);
});
// 「只有结束日期没有开始日期」在日历点选下不可达（每次点选都产出完整起止），
// PlanDialog 提交处的 end-without-start 校验仍保留，作为旧草稿恢复的兜底。
