import React, { type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GoalFormDialog from "@/components/goals/GoalFormDialog";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: () => {},
  useId: () => "goal-editor",
  useRef: (current: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = { current };
    return state.values[index];
  },
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) {
      state.values[index] = typeof initial === "function" ? initial() : initial;
    }
    return [state.values[index], (value: unknown) => {
      state.values[index] = typeof value === "function" ? value(state.values[index]) : value;
    }];
  },
}));
vi.mock("swr", () => ({ default: () => ({}), useSWRConfig: () => ({ mutate: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
const saveDefinition = vi.hoisted(() => vi.fn());
vi.mock("@/lib/hooks/useHabits", () => ({
  useHabits: () => ({ habits: [{ id: "h_readbook", name: "Read", freq: "daily" }], saveDefinition }),
}));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
type Initial = React.ComponentProps<typeof GoalFormDialog>["initial"];
function goal(source: string, target?: number): Initial {
  return {
    rel: "goal.md", year: 2026, title: "Read", status: "active", mode: "direction",
    start: "2026-09-01", end: "2026-09-14",
    metric: { source, ...(target !== undefined ? { target } : {}) },
    progress: { value: 0, current: 0, target: target ?? 0 },
  };
}
function form(initial?: Initial) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const render = () => {
    state.cursor = 0;
    return elements(GoalFormDialog({ initial, categories: [], onSave, onClose }));
  };
  return {
    onSave,
    async click(label: string) {
      const button = render().find(node => node.type === "button" &&
        elements(node).some(child => child.props.children === label));
      expect(button, `button ${label}`).toBeDefined();
      await (button!.props.onClick as () => void | Promise<void>)();
    },
    change(predicate: (node: Node) => boolean, value: string) {
      const input = render().find(predicate);
      expect(input).toBeDefined();
      (input!.props.onChange as (event: unknown) => void)({ target: { value } });
    },
    changeName(value: string) {
      this.change(node => node.type === "input" && node.props.placeholder === "如:绘画10次、读完12本书", value);
    },
    async save() {
      await this.click("\u4fdd\u5b58");
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onSave.mock.calls[0][1]).toBe(initial !== undefined);
      return onSave.mock.calls[0][0];
    },
  };
}

beforeEach(() => {
  state.values = [];
  state.cursor = 0;
  vi.stubGlobal("React", React);
  saveDefinition.mockReset().mockImplementation(async (_payload, _original, onCreated) => {
    onCreated({ id: "h_newhabit" });
  });
});
afterEach(() => vi.unstubAllGlobals());

it.each(["new", "existing"])("saves the violet picker default for an untinted %s goal", async scenario => {
  const dialog = form(scenario === "new" ? undefined : goal("library"));
  if (scenario === "new") {
    dialog.changeName("Read");
    await dialog.click("图书馆读完");
  }
  expect((await dialog.save()).iconTint).toBe("violet");
});

it.each(["green", "#eef2ff:#123456"])("retains saved goal tint %s on an unrelated edit", async iconTint => {
  const dialog = form({ ...goal("library")!, iconTint });
  dialog.change(node => node.type === "input" && node.props.value === "Read", "Books");
  expect((await dialog.save()).iconTint).toBe(iconTint);
});

it.each(["habit:h_readbook", "quantity:q_saving01", "library", "event:travel"])(
  "does not invent a target when editing direction source %s", async source => {
    const input = await form(goal(source)).save();
    expect(input.mode).toBe("direction");
    expect(input.metric).toEqual({ source });
    expect(input.metric).not.toHaveProperty("target");
  },
);

it.each([0, 12.345])("retains the exact initial target %s after editing strict input then switching back", async target => {
  const dialog = form(goal("quantity:q_saving01", target));
  await dialog.click("\u4e25\u683c");
  dialog.change(node => node.type === "input" && node.props.type === "number", "99");
  await dialog.click("\u8f7b\u677e");
  expect((await dialog.save()).metric).toEqual({ source: "quantity:q_saving01", target });
});

it("uses the edited input target in strict mode", async () => {
  const dialog = form(goal("quantity:q_saving01", 12));
  await dialog.click("\u4e25\u683c");
  dialog.change(node => node.type === "input" && node.props.type === "number", "99");
  expect((await dialog.save()).metric).toEqual({ source: "quantity:q_saving01", target: 99 });
});

it("does not add a target to a new direction goal", async () => {
  const dialog = form();
  dialog.changeName("Read");
  await dialog.click("\u8f7b\u677e");
  await dialog.click("\u56fe\u4e66\u9986\u8bfb\u5b8c");
  expect((await dialog.save()).metric).toEqual({ source: "library" });
});

it("submits the selected existing habit for a new owned quantity", async () => {
  const dialog = form();
  dialog.changeName("Words");
  await dialog.click("数量累计");
  dialog.change(node => node.props.id === "goal-quantity-unit", "words");
  dialog.change(node => node.props.id === "goal-quantity-habit", "h_readbook");
  expect((await dialog.save()).quantity).toEqual({ unit: "words", allowNegative: false, habitId: "h_readbook" });
});

it.each(["new", "absent", "retained"] as const)("handles inline new habits with %s direction targets", async scenario => {
  const dialog = form(scenario === "new" ? undefined : goal("habit:h_readbook", scenario === "retained" ? 12 : undefined));
  if (scenario === "new") {
    dialog.changeName("Read");
  }
  await dialog.click("\u4e25\u683c");
  await dialog.click("\u5c31\u5730\u65b0\u5efa");
  dialog.change(node => node.type === "input" && node.props.placeholder === "\u65b0\u4e60\u60ef\u540d\u79f0", "New habit");
  dialog.change(node => node.type === "input" && node.props.type === "number", "99");
  await dialog.click("\u8f7b\u677e");
  expect((await dialog.save()).metric).toEqual({
    source: "habit:h_newhabit", ...(scenario === "retained" ? { target: 12 } : {}),
  });
  expect(saveDefinition).toHaveBeenCalledTimes(1);
});
