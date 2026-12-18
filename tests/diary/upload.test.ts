import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactElement } from "react";
import { createElement } from "react";
import DiaryImageUpload from "@/components/diary/DiaryImageUpload";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, cleanup: undefined as (() => void) | undefined }));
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
  useEffect: (effect: () => () => void) => {
    const index = state.cursor++;
    if (!(index in state.values)) {
      state.values[index] = true;
      state.cleanup = effect();
    }
  },
}));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}

const onChange = vi.fn();
const onBusyChange = vi.fn();
const fetch = vi.fn<typeof globalThis.fetch>();
const value = "BeforeAfter";
const editorRef: ComponentProps<typeof DiaryImageUpload>["editorRef"] = { current: null };
function render(props: Partial<ComponentProps<typeof DiaryImageUpload>> = {}) {
  state.cursor = 0;
  const nodes = elements(DiaryImageUpload({ date: "2026-09-09", value, busy: false, onChange, onBusyChange, editorRef, children: null, ...props }));
  return {
    nodes,
    root: nodes[0],
    input: nodes.find((node) => node.type === "input")!,
    button: nodes.find((node) => node.type === "button")!,
    alert: nodes.find((node) => node.props.role === "alert"),
  };
}
function fire(node: Node, handler: string, event?: unknown) {
  (node.props[handler] as (event: unknown) => void)(event);
}
function pick(input: Node, files: File[] | null) {
  const target = { files, value: "C:\\fakepath\\photo.png" };
  fire(input, "onChange", { target });
  expect(target.value).toBe("");
}
function drop(root: Node, files: File[]) {
  const preventDefault = vi.fn();
  fire(root, "onDrop", { dataTransfer: { files }, preventDefault });
  return preventDefault;
}
function image(name = "photo.png", type = "image/png") {
  return new File(["image bytes"], name, { type });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
async function settle() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  state.values = [];
  state.cursor = 0;
  state.cleanup = undefined;
  editorRef.current = null;
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
  state.cleanup?.();
  vi.unstubAllGlobals();
});

it("opens the picker, uploads multipart data, and appends when the editor ref is empty", async () => {
  fetch.mockResolvedValue(Response.json({ path: "media/photo.png" }));
  const { input, button } = render();
  const click = vi.fn();
  (input.props.ref as { current: unknown }).current = { click };
  fire(button, "onClick");
  expect(click).toHaveBeenCalledTimes(1);
  expect(input.props.multiple).toBe(true);
  expect(input.props.accept).toBe("image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif");
  const file = image();
  pick(input, [file]);
  expect(render().input.props.disabled).toBe(true);
  expect(render().button.props.disabled).toBe(true);
  expect(onBusyChange.mock.calls).toEqual([[true]]);
  await settle();
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/diary/media", expect.objectContaining({ method: "POST", signal: expect.any(AbortSignal) }));
  const body = fetch.mock.calls[0][1]!.body as FormData;
  expect(body.get("date")).toBe("2026-09-09");
  expect(body.get("file")).toEqual(file);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(`${value}\n\n![[media/photo.png]]\n\n`);
  expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  expect(render().button.props.disabled).toBe(false);
  expect(render().input.props.disabled).toBe(false);
});

it("uploads dropped files sequentially and inserts in order at the captured cursor", async () => {
  const first = deferred<Response>();
  const second = deferred<Response>();
  fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { root } = render();
  editorRef.current = { selectionStart: 6, focus: vi.fn() };
  expect(drop(root, [image("first.png"), image("second.png")])).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  editorRef.current.selectionStart = 0;
  first.resolve(Response.json({ path: "media/first.png" }));
  await settle();
  expect(onChange.mock.calls).toEqual([["Before\n\n![[media/first.png]]\n\nAfter"]]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.map(([, options]) => ((options!.body as FormData).get("file") as File).name)).toEqual(["first.png", "second.png"]);
  expect(fetch.mock.calls[1][1]!.signal).toBe(fetch.mock.calls[0][1]!.signal);
  second.resolve(Response.json({ path: "media/second.png" }));
  await settle();
  expect(onChange.mock.calls).toEqual([
    ["Before\n\n![[media/first.png]]\n\nAfter"],
    ["Before\n\n![[media/first.png]]\n\n\n\n![[media/second.png]]\n\nAfter"],
  ]);
  expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
});

it("only prevents file drags and ignores empty drops and cancelled pickers", () => {
  const { root, input } = render();
  const preventDefault = vi.fn();
  fire(root, "onDragOver", { dataTransfer: { types: ["text/plain"] }, preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  fire(root, "onDragOver", { dataTransfer: { types: ["Files"] }, preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(drop(root, [])).not.toHaveBeenCalled();
  pick(input, null);
  pick(input, []);
  expect(fetch).not.toHaveBeenCalled();
  expect(onBusyChange).not.toHaveBeenCalled();
});

it("preserves the successful insertion when a later upload fails and stops the batch", async () => {
  fetch.mockResolvedValueOnce(Response.json({ path: "media/first.png" }))
    .mockResolvedValueOnce(Response.json({ error: "Storage full" }, { status: 500 }));
  pick(render().input, [image("first.png"), image("second.png"), image("third.png")]);
  await settle();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(`${value}\n\n![[media/first.png]]\n\n`);
  expect(render().alert?.props.children).toBe("Storage full");
  expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  expect(render().input.props.disabled).toBe(false);
});

it.each([
  ["unsupported type", () => image("invalid.svg", "image/svg+xml")],
  ["empty file", () => new File([], "invalid.png", { type: "image/png" })],
  ["over 10 MB", () => new File([new Uint8Array(10 * 1024 * 1024 + 1)], "invalid.png", { type: "image/png" })],
])("prevalidates the whole batch before uploading: %s", (_label, invalid) => {
  const file = invalid();
  pick(render().input, [image(), file]);
  expect(fetch).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expect(onBusyChange).not.toHaveBeenCalled();
  expect(render().alert?.props.children).toContain(file.name);
  expect(render().alert?.props.children).toContain("10MB");
  expect(render().button.props.disabled).toBe(false);
});

it("guards repeated picker and drop uploads before and after rerender, then allows another upload", async () => {
  const response = deferred<Response>();
  fetch.mockReturnValueOnce(response.promise);
  const { input, root } = render();
  pick(input, [image()]);
  pick(input, [image()]);
  drop(root, [image()]);
  drop(render().root, [image()]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(onBusyChange.mock.calls).toEqual([[true]]);
  response.resolve(Response.json({ path: "media/photo.png" }));
  await settle();
  fetch.mockResolvedValueOnce(Response.json({ path: "media/next.png" }));
  pick(render().input, [image("next.png")]);
  await settle();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(onBusyChange.mock.calls).toEqual([[true], [false], [true], [false]]);
});

it("does not upload while the parent is busy", () => {
  const { input, button, root } = render({ busy: true });
  expect(input.props.disabled).toBe(true);
  expect(button.props.disabled).toBe(true);
  pick(input, [image()]);
  drop(root, [image()]);
  expect(fetch).not.toHaveBeenCalled();
  expect(onBusyChange).not.toHaveBeenCalled();
});

it.each(["  # Unsaved diary\n\n![[media/draft.png]]\n", "", " \n\t "])("keeps the live diary editor visible without preview controls: %j", (draft) => {
  const children = createElement(LiveMarkdownEditor, { value: draft, onChange, editorRef });
  const { nodes, root } = render({ value: draft, children, className: "flex min-h-0 flex-1 flex-col" });
  expect(root.props.className).toBe("flex min-h-0 flex-1 flex-col");
  const wrapper = nodes.find((node) => node.props.children === children)!;
  expect(wrapper.props.className).toBe("flex min-h-0 flex-1 flex-col");
  expect(nodes.find((node) => node.type === LiveMarkdownEditor)).toBe(children);
  expect(nodes.some((node) => node.props.hidden || (node.type === "div" && String(node.props.className).split(" ").includes("hidden")))).toBe(false);
  expect(nodes.filter((node) => node.type === "button").map((node) => node.props.children)).toEqual(["上传图片"]);
  expect(nodes.some((node) => node.type === "section")).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  expect(onBusyChange).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([200, 500])("aborts on unmount and ignores a late %s response without starting the next file", async (status) => {
  const response = deferred<Response>();
  fetch.mockReturnValueOnce(response.promise);
  pick(render().input, [image("first.png"), image("second.png")]);
  const signal = fetch.mock.calls[0][1]!.signal!;
  expect(signal.aborted).toBe(false);
  state.cleanup!();
  expect(signal.aborted).toBe(true);
  const snapshot = [...state.values];
  // Resolve even though aborted to model a transport that still delivers a response.
  response.resolve(Response.json({ path: "media/late.png", error: "Late failure" }, { status }));
  await settle();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
  expect(onBusyChange.mock.calls).toEqual([[true]]);
  expect(state.values).toEqual(snapshot);
});
