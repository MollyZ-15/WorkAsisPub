import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MonthBoard from "@/components/taskbook/MonthBoard";
import type { TaskPlan } from "@/lib/taskbook/types";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));

const plan = (over: Partial<TaskPlan>): TaskPlan => ({
  id: "t_base0001",
  goal: null,
  parentId: null,
  title: "基础事项",
  notes: "",
  schedule: { precision: "day", start: "2026-09-05", end: "2026-09-05" },
  state: "todo",
  ...over,
});

function renderBoard(over: Partial<React.ComponentProps<typeof MonthBoard>> = {}) {
  const props: React.ComponentProps<typeof MonthBoard> = {
    month: "2026-09",
    today: "2026-09-14",
    plans: [],
    onPickDate: vi.fn(),
    onDropPlan: vi.fn(),
    renderPlan: (p) =>
      React.createElement("article", { key: p.id, "data-plan-id": p.id }, p.title),
    ...over,
  };
  return { props, html: renderToStaticMarkup(React.createElement(MonthBoard, props)) };
}

function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}

it("renders the month grid with plans placed by due date and today highlighted", () => {
  const { html } = renderBoard({
    plans: [
      plan({ id: "t_d5000001", title: "五号的事" }),
      plan({ id: "t_span0001", title: "跨天的事", schedule: { precision: "day", start: "2026-09-04", end: "2026-09-06" } }),
      plan({ id: "t_oct00001", title: "十月的事", schedule: { precision: "day", start: "2026-10-01", end: "2026-10-01" } }),
      plan({ id: "t_free0001", title: "未排期的事", schedule: { precision: "none" } }),
    ],
  });
  // 2026-09-01 是周二:周一列有一个前导空格
  expect(html).toContain('aria-label="查看 2026-09-05 的安排"');
  expect(html).toContain('data-plan-id="t_d5000001"');
  expect(html).toContain('data-plan-id="t_span0001"');
  expect(html).not.toContain('data-plan-id="t_oct00001"');
  expect(html).not.toContain('data-plan-id="t_free0001"');
  expect(html).not.toContain("2026-08-31");
});

it("clicking a day cell switches to that day inside the page", () => {
  const onPickDate = vi.fn();
  const { props } = renderBoard({ onPickDate });
  const tree = elements(MonthBoard(props));
  const cell = tree.find(
    (el) => el.type === "button" && el.props["aria-label"] === "查看 2026-09-05 的安排",
  )!;
  (cell.props.onClick as () => void)();
  expect(onPickDate).toHaveBeenCalledWith("2026-09-05");
});

it("dropping a plan chip on a day cell reschedules it there", () => {
  const onDropPlan = vi.fn();
  const { props } = renderBoard({ onDropPlan, plans: [plan({ id: "t_d5000001" })] });
  const tree = elements(MonthBoard(props));
  const cells = tree.filter((el) => typeof el.props.onDrop === "function");
  expect(cells).toHaveLength(30);
  (cells[4].props.onDrop as (e: unknown) => void)({
    preventDefault: () => {},
    dataTransfer: {
      types: { includes: (t: string) => t === "application/x-taskbook-plan" },
      getData: () => "t_d5000001",
    },
  });
  expect(onDropPlan).toHaveBeenCalledWith("t_d5000001", "2026-09-05");
});
