import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import HabitFormDialog, { type HabitFormInitial } from "@/components/habits/HabitFormDialog";

// Exercise event handlers without adding a DOM dependency to the node test suite.
const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: vi.fn() }) }));
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: () => {},
  useId: () => "habit-form",
  useRef: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = { current: initial };
    return state.values[index];
  },
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
    return [state.values[index], (next: unknown) => { state.values[index] = typeof next === "function" ? next(state.values[index]) : next; }];
  },
}));
beforeEach(() => { state.values = []; state.cursor = 0; });
type Node = React.ReactElement<Record<string, any>>;
function nodes(value: React.ReactNode): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!React.isValidElement<Record<string, any>>(value)) return [];
  return [value, ...nodes(value.props.children)];
}
function form(initial?: HabitFormInitial) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const render = () => { state.cursor = 0; return nodes(HabitFormDialog({ initial, onSave, onClose })); };
  const button = (label: string) => render().find(n => n.type === "button" && (n.props.children === label || n.props["aria-label"] === label))!;
  const click = (label: string) => button(label).props.onClick();
  const name = (value: string) => render().find(n => n.type === "input" && n.props.placeholder)?.props.onChange({ target: { value } });
  return { render, button, click, name, onSave, onClose };
}
it.each([undefined, { id: "h_read0001", name: "Read" }])("saves the violet picker default for a new or untinted habit (%j)", async initial => {
  const f = form(initial); f.name("Read");
  await f.click("保存");
  expect(f.onSave.mock.calls[0][0]).toMatchObject({ iconTint: "violet" });
  if (initial) expect(f.onSave.mock.calls[0][0].expected.iconTint).toBeNull();
});
it.each(["green", "#eef2ff:#123456"])("retains saved habit tint %s on an unrelated edit", async iconTint => {
  const f = form({ id: "h_read0001", name: "Read", iconTint });
  f.name("Books"); await f.click("保存");
  expect(f.onSave.mock.calls[0][0]).toMatchObject({ iconTint, expected: { iconTint } });
});
it("selects five exclusive modes, workdays, and month dates including 31", async () => {
  const f = form(); f.name("Read");
  for (const label of ["每天", "每周 N 次", "固定周几", "每月 N 次", "每月几号"]) expect(f.button(label)).toBeDefined();
  f.click("固定周几"); f.click("工作日");
  await f.click("保存");
  expect(f.onSave.mock.calls[0][0]).toMatchObject({ weekdays: [0, 1, 2, 3, 4] });
  expect(f.onSave.mock.calls[0][0]).not.toHaveProperty("freq");
  f.click("每月几号");
  expect(f.render().filter(n => n.type === "button" && /^每月\d+号$/.test(n.props["aria-label"] ?? ""))).toHaveLength(31);
  f.click("每月1号"); f.click("每月31号"); await f.click("保存");
  expect(f.onSave.mock.calls[1][0]).toMatchObject({ monthdays: [1, 31] });
  expect(f.onSave.mock.calls[1][0]).not.toHaveProperty("weekdays");
  expect(f.onSave.mock.calls[1][0]).not.toHaveProperty("freq");
  f.click("每周 N 次"); await f.click("保存");
  expect(f.onSave.mock.calls[2][0]).toMatchObject({ freq: { type: "weekly", count: 1 } });
  expect(f.onSave.mock.calls[2][0]).not.toHaveProperty("monthdays");
});
it.each(["固定周几", "每月几号"])("rejects empty selection for %s", async mode => {
  const f = form(); f.name("Read"); f.click(mode); await f.click("保存");
  expect(f.onSave).not.toHaveBeenCalled();
  expect(f.render().some(n => n.props.role === "alert")).toBe(true);
});
it.each([0, 8, 1.5])("rejects invalid weekly count %s", async count => {
  const f = form(); f.name("Read"); f.click("每周 N 次");
  f.render().find(n => n.type === "input" && n.props.type === "number")!.props.onChange({ target: { value: String(count) } });
  await f.click("保存"); expect(f.onSave).not.toHaveBeenCalled();
});
it("renames by original ID without overwriting an unchanged fixed schedule", async () => {
  const f = form({ id: "h_read0001", name: "Read", monthdays: [15, 31] });
  expect(f.button("每月几号").props["aria-pressed"]).toBe(true);
  expect(f.button("每月31号").props["aria-pressed"]).toBe(true);
  f.name("Books"); await f.click("保存");
  expect(f.onSave.mock.calls[0][1]).toBe("h_read0001");
  expect(f.onSave.mock.calls[0][0]).toMatchObject({ name: "Books", expected: { name: "Read" } });
  expect(f.onSave.mock.calls[0][0]).not.toHaveProperty("freq");
  expect(f.onSave.mock.calls[0][0]).not.toHaveProperty("monthdays");
});
it("keeps API validation errors inline and leaves the form open", async () => {
  const f = form(); f.name("Read"); f.onSave.mockRejectedValueOnce(new Error("名称已存在"));
  await f.click("保存");
  expect(f.render().find(n => n.props.role === "alert")?.props.children).toBe("名称已存在");
  expect(f.onClose).not.toHaveBeenCalled();
});
it("preserves Saturday when saving a fixed schedule with the API daily fallback", async () => {
  const f = form({ id: "h_call0001", name: "Call", freq: "daily", weekdays: [5] });
  expect(f.button("固定周几").props["aria-pressed"]).toBe(true);
  expect(f.button("每天").props["aria-pressed"]).toBe(false);
  f.name("Call family"); await f.click("保存");
  expect(f.onSave).toHaveBeenCalledOnce();
  const payload = f.onSave.mock.calls[0][0];
  for (const key of ["freq", "weekdays", "monthdays"]) expect(payload).not.toHaveProperty(key);
});
it("switches a fixed view's daily display fallback to a count without a false conflict", async () => {
  const f = form({ id: "h_read0001", name: "Read", freq: "daily", weekdays: [0, 4] });
  f.click("每月 N 次");
  f.render().find(n => n.type === "input" && n.props.type === "number")!.props.onChange({ target: { value: "12" } });
  await f.click("保存");
  expect(f.onSave.mock.calls[0][0]).toMatchObject({ freq: { type: "monthly", count: 12 }, expected: { freq: null, weekdays: [0, 4], monthdays: null } });
});
