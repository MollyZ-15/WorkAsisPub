import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactElement } from "react";
import ReviewContentEditor from "@/components/review/ReviewContentEditor";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
const mocks = vi.hoisted(() => ({ swr: vi.fn(), mutate: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useRef: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = { current: initial };
    return state.values[index];
  },
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => {
      state.values[index] = typeof value === "function" ? value(state.values[index]) : value;
    }];
  },
}));
vi.mock("swr", () => ({ default: mocks.swr }));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}

const onChange = vi.fn();
const run = vi.fn();
const fetch = vi.fn<typeof globalThis.fetch>();
function render(props: Partial<ComponentProps<typeof ReviewContentEditor>> = {}) {
  state.cursor = 0;
  const nodes = elements(ReviewContentEditor({ id: "2026-W37", content: "Saved content", busy: false, onChange, run, ...props }));
  return {
    nodes,
    editor: nodes.find((node) => node.type === LiveMarkdownEditor)!,
  };
}

beforeEach(() => {
  state.values = [];
  state.cursor = 0;
  vi.resetAllMocks();
  mocks.swr.mockReturnValue({ mutate: mocks.mutate });
  vi.stubGlobal("fetch", fetch);
});
afterEach(() => vi.unstubAllGlobals());

it.each(["  # Unsaved review\n\n![[media/draft.png]]\n", "", " \n\t "])("keeps the live review editor visible without preview controls: %j", (draft) => {
  const initial = render();
  (initial.editor.props.onChange as (value: string) => void)(draft);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(draft);
  onChange.mockClear();
  const props = { content: draft, id: "2025-W06" };
  const editing = render(props);
  expect(editing.nodes.some((node) => node.props.hidden || (node.type === "div" && String(node.props.className).split(" ").includes("hidden")))).toBe(false);
  expect(editing.nodes.filter((node) => node.type === "button").map((node) => node.props.children)).toEqual(["上传图片", "从已有图片选用"]);
  expect(editing.nodes.some((node) => node.type === "section")).toBe(false);
  expect(editing.editor.props.value).toBe(draft);
  expect(editing.editor.props.reviewId).toBe(props.id);
  expect(editing.editor.props.editorRef).toBe(initial.editor.props.editorRef);
  expect(onChange).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(mocks.swr.mock.calls.map(([key]) => key)).toEqual([null, null]);
});
