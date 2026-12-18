import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import WeekBoard from "@/components/taskbook/WeekBoard";
import type { TaskPlan } from "@/lib/taskbook/types";

const useHabits = vi.hoisted(() => vi.fn(() => ({ habits: [{ id: "habit", name: "Reading", icon: "book", weekdays: [0], doneToday: true }] })));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits }));
const DAYS = ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20"];
const plan = (over: Partial<TaskPlan> = {}): TaskPlan => ({
  id: "task", goal: null, parentId: null, title: "Task", notes: "", state: "todo",
  schedule: { precision: "day", start: DAYS[0], end: DAYS[0] }, ...over,
});
function board(over: Partial<React.ComponentProps<typeof WeekBoard>> = {}) {
  const props = { days: DAYS, today: DAYS[0], plans: [], busy: false, onPickDate: vi.fn(), onDropPlan: vi.fn(), renderPlan: () => null, ...over };
  return { props, html: renderToStaticMarkup(React.createElement(WeekBoard, props)) };
}
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}
function column(props: React.ComponentProps<typeof WeekBoard>, date = DAYS[2]) {
  const col = elements(WeekBoard(props)).find(el => el.props.date === date)!;
  return elements((col.type as (p: unknown) => React.ReactNode)(col.props));
}
beforeEach(() => { useHabits.mockClear(); });

it("renders only tasks, caps previews at three, and never loads daily habits", () => {
  const { html } = board({ plans: [1, 2, 3, 4, 5].map(n => plan({ id: `task-${n}` })) });
  expect((html.match(/data-plan-id=/g) ?? []).length).toBe(3);
  expect(html).toContain("+2 项");
  expect(html).not.toContain("Reading");
  expect(useHabits).not.toHaveBeenCalled();
});

it("places tasks on their dates and preserves seven date selectors", () => {
  const { html } = board({ plans: [plan(), plan({ id: "later", schedule: { precision: "day", start: "2026-09-21", end: "2026-09-21" } })] });
  expect(html).toContain('data-plan-id="task"');
  expect(html).not.toContain('data-plan-id="later"');
  for (const date of DAYS) expect(html).toContain(`查看 ${date} 的安排`);
});

it("selects a date and marks selected and today independently", () => {
  const { props, html } = board({ selectedDate: DAYS[2] });
  const header = column(props).find(el => el.props["aria-label"] === `查看 ${DAYS[2]} 的安排`)!;
  (header.props.onClick as () => void)();
  expect(props.onPickDate).toHaveBeenCalledWith(DAYS[2]);
  expect(header.props["aria-pressed"]).toBe(true);
  expect(html).toContain('aria-current="date"');
});

it.each([false, true])("keeps task drops with busy=%s", busy => {
  const { props } = board({ busy });
  const root = column(props)[0];
  const event = { preventDefault: vi.fn(), dataTransfer: { types: ["application/x-taskbook-plan"], getData: () => "task" } };
  (root.props.onDragOver as (e: unknown) => void)(event);
  expect(event.preventDefault).toHaveBeenCalled();
  (root.props.onDrop as (e: unknown) => void)(event);
  if (busy) expect(props.onDropPlan).not.toHaveBeenCalled();
  else expect(props.onDropPlan).toHaveBeenCalledWith("task", DAYS[2]);
});

it("ignores obsolete habit drag payloads without parsing or writing definitions", () => {
  const { props } = board();
  const root = column(props)[0];
  const event = { preventDefault: vi.fn(), dataTransfer: { types: ["application/x-taskbook-habit"], getData: vi.fn(() => "invalid json") } };
  (root.props.onDragOver as (e: unknown) => void)(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(() => (root.props.onDrop as (e: unknown) => void)(event)).not.toThrow();
  expect(event.dataTransfer.getData).not.toHaveBeenCalled();
  expect(props.onDropPlan).not.toHaveBeenCalled();
});
