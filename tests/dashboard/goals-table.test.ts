import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import GoalsTable from "@/components/dashboard/GoalsTable";

const state = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => {
    state.value ??= initial;
    return [state.value, (next: unknown) => {
      state.value = typeof next === "function" ? next(state.value) : next;
    }];
  },
}));
beforeEach(() => { state.value = undefined; });

const rows = [
  { title: "Bravo", category: "B", priority: 0, progress: 0 },
  { title: "Alpha", category: "A", priority: 3, progress: 1.2 },
  { title: "Delta", category: "A", priority: 3, progress: 1.1 },
  { title: "Charlie", category: "C", priority: 1, progress: 0.4 },
];
function tree() {
  return GoalsTable({ rows, children: rows.map((row) =>
    React.createElement("a", { key: row.title, href: `/goal/${row.title}` }, row.title)),
  });
}
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}
function click(label: string) {
  const button = elements(tree()).find((el) => el.type === "button" &&
    String(el.props["aria-label"]).startsWith(label))!;
  expect(button).toBeDefined();
  (button.props.onClick as () => void)();
}
function order() {
  const html = renderToStaticMarkup(tree());
  return [...html.matchAll(/href="\/goal\/([^"]+)"/g)].map((match) => match[1]);
}

it("renders priority descending and exposes its direction accessibly", () => {
  expect(order()).toEqual(["Alpha", "Delta", "Charlie", "Bravo"]);
  expect(renderToStaticMarkup(tree())).toMatch(/aria-label="优先级[^\"]*降序/);
});

it.each([
  ["目标", ["Alpha", "Bravo", "Charlie", "Delta"], ["Delta", "Charlie", "Bravo", "Alpha"]],
  ["分类", ["Alpha", "Delta", "Bravo", "Charlie"], ["Charlie", "Bravo", "Alpha", "Delta"]],
  ["完成度", ["Alpha", "Delta", "Charlie", "Bravo"], ["Bravo", "Charlie", "Delta", "Alpha"]],
])("sorts %s in its initial direction then toggles without losing row links", (label, first, second) => {
  click(label);
  expect(order()).toEqual(first);
  click(label);
  expect(order()).toEqual(second);
});

it("toggles priority and resets numeric direction when switching columns", () => {
  click("优先级");
  expect(order()).toEqual(["Bravo", "Charlie", "Alpha", "Delta"]);
  expect(renderToStaticMarkup(tree())).toMatch(/aria-label="优先级[^\"]*升序/);
  click("目标");
  click("优先级");
  expect(order()).toEqual(["Alpha", "Delta", "Charlie", "Bravo"]);
});
