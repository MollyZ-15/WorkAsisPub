import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import ReviewEditor from "@/components/review/ReviewEditor";
import ReviewContentEditor from "@/components/review/ReviewContentEditor";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import EditorBridge from "@/components/timeline/EditorBridge";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
const mocks = vi.hoisted(() => ({ mutate: vi.fn(), data: {
  status: "confirmed", confirmed: "Saved review" as string | null, draft: null as string | null,
  suggestion: null, template: "Template", items: [],
} }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: () => {},
  useRef: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = { current: initial };
    return state.values[index];
  },
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
    return [state.values[index], (value: unknown) => {
      state.values[index] = typeof value === "function" ? value(state.values[index]) : value;
    }];
  },
}));
vi.mock("swr", () => ({ default: () => ({
  data: mocks.data,
  mutate: mocks.mutate,
}) }));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function render(kind: "week" | "month" | "year", embedded = false) {
  state.cursor = 0;
  return elements(ReviewEditor({ initialId: kind === "week" ? "2026-09-W2" : kind === "month" ? "2026-09" : "2026", initialKind: kind, embedded }));
}
function button(nodes: Node[], label: string) {
  const node = nodes.find((node) => node.type === "button" && node.props.children === label);
  expect(node).toBeDefined();
  return node!;
}
function click(nodes: Node[], label: string) {
  (button(nodes, label).props.onClick as () => void)();
}

beforeEach(() => { state.values = []; state.cursor = 0; vi.resetAllMocks(); mocks.data = { status: "confirmed", confirmed: "Saved review", draft: null, suggestion: null, template: "Template", items: [] }; });
afterEach(() => vi.unstubAllGlobals());

it.each(["week", "month", "year"] as const)("keeps %s edit/save/cancel/template actions above content and preserves cancellation", (kind) => {
  click(render(kind), "编辑");
  const nodes = render(kind);
  const toolbar = nodes.find((node) => node.type === "div" && String(node.props.className).includes("whitespace-nowrap"))!;
  expect(toolbar.props.className).toContain("flex-wrap items-center justify-end");
  expect(elements(toolbar).filter((node) => node.type === "button").map((node) => node.props.children))
    .toEqual(["保存修改", "取消编辑", "改模板"]);
  const editor = nodes.find((node) => node.type === ReviewContentEditor)!;
  for (const label of ["保存修改", "取消编辑", "改模板"]) {
    expect(nodes.indexOf(button(nodes, label))).toBeLessThan(nodes.indexOf(editor));
  }
  (editor.props.onChange as (text: string) => void)("Changed review");
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal("window", { confirm });
  click(render(kind), "取消编辑");
  expect(render(kind).find((node) => node.type === ReviewContentEditor)?.props.content).toBe("Changed review");
  confirm.mockReturnValue(true);
  click(render(kind), "取消编辑");
  expect(render(kind).some((node) => node.type === ReviewContentEditor)).toBe(false);
  expect(render(kind).find((node) => node.type === ReviewMarkdown)?.props.content).toBe("Saved review");
});

it("saves from the upper toolbar and disables actions while saving", async () => {
  let resolve!: (response: Response) => void;
  const fetch = vi.fn().mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  vi.stubGlobal("fetch", fetch);
  click(render("week"), "编辑");
  const editor = render("week").find((node) => node.type === ReviewContentEditor)!;
  (editor.props.onChange as (text: string) => void)("Changed review");
  click(render("week"), "保存修改");
  for (const label of ["保存修改", "取消编辑", "改模板"]) {
    expect(button(render("week"), label).props.disabled).toBe(true);
  }
  expect(fetch).toHaveBeenCalledWith("/api/review/confirm", expect.objectContaining({
    body: JSON.stringify({ id: "2026-09-W2", content: "Changed review", domain: "life" }),
  }));
  resolve(Response.json({}));
  await vi.waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(2));
  expect(render("week").some((node) => node.type === ReviewContentEditor)).toBe(false);
});

it("opens templates from reading mode and saves above the template field with existing validation", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", fetch);
  click(render("month"), "改模板");
  const nodes = render("month");
  const field = nodes.find((node) => node.type === "textarea")!;
  const save = button(nodes, "保存模板");
  expect(nodes.indexOf(save)).toBeLessThan(nodes.indexOf(field));
  expect(nodes.find((node) => node.type === "div" && elements(node).length === 2 && elements(node).includes(save))?.props.className).toContain("justify-end");
  expect(field.props.value).toBe("Template");
  (field.props.onChange as (event: unknown) => void)({ target: { value: " " } });
  expect(button(render("month"), "保存模板").props.disabled).toBe(true);
  (field.props.onChange as (event: unknown) => void)({ target: { value: "New template" } });
  click(render("month"), "保存模板");
  expect(button(render("month"), "保存模板").props.disabled).toBe(true);
  await vi.waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledWith("/api/review/template", expect.objectContaining({
    method: "PUT", body: JSON.stringify({ kind: "month", content: "New template", domain: "life" }),
  }));
  expect(render("month").some((node) => node.type === "textarea")).toBe(false);
});

it("preserves unsaved template text when collapsed and reopened and guards parent navigation", () => {
  click(render("month"), "改模板");
  const field = render("month").find((node) => node.type === "textarea")!;
  (field.props.onChange as (event: unknown) => void)({ target: { value: "Unsaved template" } });
  click(render("month"), "改模板");
  click(render("month"), "改模板");
  expect(render("month").find((node) => node.type === "textarea")?.props.value).toBe("Unsaved template");
  const confirm = vi.fn(() => false); vi.stubGlobal("window", { confirm });
  const bridge = render("month").find((node) => node.type === EditorBridge)!;
  expect((bridge.props.isDirty as () => boolean)()).toBe(true);
  expect((bridge.props.canLeave as () => boolean)()).toBe(false);
});

it("blocks parent navigation and duplicate review writes synchronously before rerender", async () => {
  let resolve!: (response: Response) => void;
  const fetch = vi.fn().mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  vi.stubGlobal("fetch", fetch);
  click(render("week"), "编辑");
  const nodes = render("week");
  click(nodes, "保存修改");
  click(nodes, "保存修改");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((nodes.find((node) => node.type === EditorBridge)!.props.canLeave as () => boolean)()).toBe(false);
  resolve(Response.json({}));
  await vi.waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(2));
});

it("shows generation actions immediately after deleting an embedded review without waiting for network revalidation", async () => {
  vi.stubGlobal("window", { confirm: () => true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: true })));
  mocks.mutate.mockImplementation((update: unknown) => {
    if (typeof update === "function") {
      const next = update(mocks.data);
      if (next && "status" in next) mocks.data = next;
      return Promise.resolve(next);
    }
    // A cache refresh over an unreliable connection must not keep deletion busy.
    return new Promise(() => {});
  });
  click(render("week", true), "删除");
  await vi.waitFor(() => {
    const nodes = render("week", true);
    expect(nodes.some(node => node.type === "button" && node.props.children === "删除")).toBe(false);
    expect(button(nodes, "生成初稿").props.disabled).toBe(false);
  });
});

function interruptedResponse() {
  let part = 0;
  return new Response(new ReadableStream({ pull(controller) {
    if (part++ === 0) controller.enqueue(new TextEncoder().encode('event: chunk\ndata: "Partial generated text"\n\n'));
    else controller.error(new TypeError("network error"));
  } }), { headers: { "content-type": "text/event-stream" } });
}

it("recovers the completed server draft when the generation response disconnects", async () => {
  mocks.data = { ...mocks.data, status: "draft", confirmed: null, draft: "Old draft" };
  vi.stubGlobal("window", { confirm: () => true });
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(interruptedResponse())
    .mockResolvedValueOnce(Response.json({ ...mocks.data, draft: "Complete server draft", draftUpdatedAt: "2026-09-09T12:00:00Z" })));
  click(render("week"), "让 AI 重写");
  await vi.waitFor(() => {
    const nodes = render("week");
    expect(nodes.find(node => node.type === ReviewContentEditor)?.props.content).toBe("Complete server draft");
    expect(nodes.some(node => node.props.role === "alert")).toBe(false);
    expect(button(nodes, "让 AI 重写").props.disabled).toBe(false);
  });
});

it("preserves the old draft and explains a dropped connection when recovery also fails", async () => {
  mocks.data = { ...mocks.data, status: "draft", confirmed: null, draft: "Old draft" };
  vi.stubGlobal("window", { confirm: () => true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(interruptedResponse()).mockRejectedValueOnce(new TypeError("network error")));
  click(render("week"), "让 AI 重写");
  await vi.waitFor(() => {
    const nodes = render("week");
    expect(nodes.find(node => node.type === ReviewContentEditor)?.props.content).toBe("Old draft");
    expect(nodes.find(node => node.props.role === "alert")?.props.children).toContain("生成连接中断");
    expect(button(nodes, "让 AI 重写").props.disabled).toBe(false);
  });
});

it("renders provisional text immediately and replaces it with the validated draft", async () => {
  mocks.data = { ...mocks.data, status: "none", confirmed: null };
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new ReadableStream({
    start(controller) { stream = controller; },
  }), { headers: { "content-type": "text/event-stream" } })));
  const send = (type: string, value: unknown) => stream.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`));
  click(render("week"), "生成初稿");
  send("chunk", "# 高光");
  send("preview", "今天整理了反馈。");
  await vi.waitFor(() => expect(render("week").find(node => node.type === "pre")?.props.children).toContain("今天整理了反馈。"));
  expect(render("week").some(node => node.type === ReviewContentEditor)).toBe(false);
  send("preview", null);
  send("preview", "本周整理了反馈。");
  await vi.waitFor(() => expect(render("week").find(node => node.type === "pre")?.props.children).toBe("# 高光\n本周整理了反馈。"));
  send("chunk", "\n本周整理了反馈。");
  send("done", { content: "# 高光\n本周整理了反馈。" });
  stream.close();
  await vi.waitFor(() => expect(render("week").find(node => node.type === ReviewContentEditor)?.props.content).toBe("# 高光\n本周整理了反馈。"));
});

it("reveals a batched model response over multiple frames while the response stays open", async () => {
  mocks.data = { ...mocks.data, status: "none", confirmed: null };
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++nextId, callback); return nextId; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const tick = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(performance.now());
    return String(render("week").find(node => node.type === "pre")?.props.children ?? "");
  };

  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new ReadableStream({
    start(controller) { stream = controller; },
  }), { headers: { "content-type": "text/event-stream" } })));
  const send = (type: string, value: unknown) => stream.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`));
  const content = "本周整理了反馈，也为下周做好了安排。";
  click(render("week"), "生成初稿");
  try {
    send("preview", content);
    await vi.waitFor(() => expect(frames.size).toBe(1));
    const first = tick();
    expect(first).not.toBe("");
    expect(first.length).toBeLessThan(content.length);
    expect(content.startsWith(first)).toBe(true);
    const second = tick();
    expect(second.startsWith(first)).toBe(true);
    expect(second.length).toBeGreaterThan(first.length);
  } finally {
    send("chunk", content);
    send("done", { content });
    stream.close();
  }
  await vi.waitFor(() => expect(render("week").find(node => node.type === ReviewContentEditor)?.props.content).toBe(content));
  expect(frames.size).toBe(0);
});
