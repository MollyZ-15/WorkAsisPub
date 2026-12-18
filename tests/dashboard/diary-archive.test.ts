import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import DiaryArchive from "@/components/diary/DiaryArchive";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";
import DiaryPage from "@/app/(main)/diary/page";
import EditorBridge from "@/components/timeline/EditorBridge";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, loaded: true, notes: "", templateError: false }));
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), noteMutate: vi.fn(), archiveMutate: vi.fn() }));
const TEMPLATE = vi.hoisted(() => "### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n\n");
const notes = "Original notes\n\nSecond paragraph";
const automatic = "### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  体重:: 53.4 kg\n  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: mocks.refresh }) }));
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
vi.mock("swr", () => ({ default: (key: string) => key === "/api/diary" ? {
  data: { items: [
    { date: "2026-09-09", excerpt: "Today's notes" },
    { date: "2025-02-03", excerpt: "Past notes" },
  ] },
  mutate: mocks.archiveMutate,
} : key === "/api/diary/template" ? { data: state.templateError ? undefined : { content: TEMPLATE }, error: state.templateError ? new Error("failed") : undefined, mutate: vi.fn() } : {
  data: state.loaded ? { date: key.split("date=")[1], notes: state.notes } : undefined,
  mutate: mocks.noteMutate,
}, useSWRConfig: () => ({ mutate: vi.fn() }) }));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function render(initialEdit = false) {
  state.cursor = 0;
  return elements(DiaryArchive({ initialDate: "2026-09-09", initialEdit }));
}
function click(node: Node | undefined) {
  expect(node).toBeDefined();
  (node!.props.onClick as () => void)();
}

beforeEach(() => {
  state.values = []; state.cursor = 0; state.loaded = true; state.notes = notes; state.templateError = false; vi.clearAllMocks();
});
it("seeds empty diaries without making the seed dirty or changing the server snapshot", async () => {
  state.notes = "";
  const fetch = vi.fn().mockResolvedValue(Response.json({ date: "2026-09-09", notes: "Actual entry" }));
  vi.stubGlobal("fetch", fetch);
  render(true);
  const nodes = render(true);
  const editor = nodes.find(node => node.type === LiveMarkdownEditor)!;
  expect(editor.props.value).toBe(TEMPLATE);
  expect((nodes.find(node => node.type === EditorBridge)!.props.isDirty as () => boolean)()).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  (editor.props.onChange as (value: string) => void)("Actual entry");
  expect((render(true).find(node => node.type === EditorBridge)!.props.isDirty as () => boolean)()).toBe(true);
  click(render(true).find(node => node.props.children === "保存修改"));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(JSON.parse(fetch.mock.calls[0][1].body).originalNotes).toBe("");
});

it("renders both diary template actions as filled buttons", () => {
  const open = render().find(node => node.props.children === "改模板")!;
  expect(open.props.className).toContain("bg-[var(--muted)]");
  click(open);
  const cancel = render().find(node => node.props.children === "取消修改")!;
  expect(cancel.props.className).toContain("bg-[var(--muted)]");
  expect(cancel.props.className).toContain("px-4 py-2");
});

it("opens diary template directly and guards template edits without replacing active text", () => {
  render(true);
  click(render(true).find(node => node.props.children === "改模板"));
  const textarea = render(true).find(node => node.type === "textarea")!;
  (textarea.props.onChange as (event: unknown) => void)({ target: { value: "### Changed" } });
  const nodes = render(true);
  expect(nodes.find(node => node.type === LiveMarkdownEditor)?.props.value).toBe(notes);
  expect((nodes.find(node => node.type === EditorBridge)!.props.isDirty as () => boolean)()).toBe(true);
});

it("reports template load errors and never substitutes an empty editable draft", () => {
  state.notes = ""; state.templateError = true;
  render(true);
  const nodes = render(true);
  expect(nodes.some(node => node.type === LiveMarkdownEditor)).toBe(false);
  expect(nodes.some(node => node.props.role === "alert")).toBe(true);
});

it("puts the diary template in front of a day the app recorded on its own", () => {
  state.notes = automatic;
  render(true);
  const editor = render(true).find(node => node.type === LiveMarkdownEditor)!;
  expect(editor.props.value).toBe(`${TEMPLATE.trim()}\n\n${automatic}`);
});

it("never stacks a second template on a day that already carries one", () => {
  state.notes = `${TEMPLATE.trim()}\n\n${automatic}`;
  click(render().find(node => node.props.children === "编辑"));
  const value = render().find(node => node.type === LiveMarkdownEditor)!.props.value as string;
  expect(value).toBe(state.notes);
  expect(value.match(/### 高光时刻/g)).toHaveLength(1);
  expect(value).toContain("体重:: 53.4 kg");
});

it("leaves a handwritten day alone and keeps writing off until the template arrives", () => {
  state.notes = `今天很好\n\n${automatic}`;
  click(render().find(node => node.props.children === "编辑"));
  expect(render().find(node => node.type === LiveMarkdownEditor)!.props.value).toBe(state.notes);
  state.values = []; state.cursor = 0; state.notes = automatic; state.templateError = true;
  expect(render().find(node => node.props.children === "编辑")!.props.disabled).toBe(true);
  expect(render(true).some(node => node.type === LiveMarkdownEditor)).toBe(false);
});

it("keeps a deleted read-only diary closed instead of automatically reseeding", async () => {
  vi.stubGlobal("window", { confirm: () => true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ date: "2026-09-09", notes: "" })));
  mocks.noteMutate.mockImplementationOnce(() => { state.notes = ""; });
  click(render().find(node => node.props.children === "删除"));
  await vi.waitFor(() => expect(mocks.archiveMutate).toHaveBeenCalled());
  render();
  expect(render().some(node => node.type === LiveMarkdownEditor)).toBe(false);
});
afterEach(() => vi.unstubAllGlobals());

it("passes edit intent from the diary URL and keeps normal visits read-only", async () => {
  const page = await DiaryPage({ searchParams: Promise.resolve({ date: "2026-09-09", edit: "1" }) });
  expect(page.props.initialEdit).toBe(true);
  const readPage = await DiaryPage({ searchParams: Promise.resolve({ date: "2026-09-09" }) });
  expect(readPage.props.initialEdit).toBe(false);
  expect(page.key).not.toBe(readPage.key);
});

it("opens a prefilled editor from edit intent and does not reopen after cancellation", () => {
  render(true);
  const editor = render(true).find((node) => node.type === LiveMarkdownEditor);
  expect(editor?.props.value).toBe(notes);
  click(render(true).find((node) => node.props.children === "取消编辑"));
  expect(render(true).some((node) => node.type === LiveMarkdownEditor)).toBe(false);
});

it("waits for notes to load before opening and does not replace a typed draft on rerender", () => {
  state.loaded = false;
  expect(render(true).some((node) => node.type === LiveMarkdownEditor)).toBe(false);
  state.loaded = true;
  render(true);
  const editor = render(true).find((node) => node.type === LiveMarkdownEditor)!;
  expect(editor.props.value).toBe(notes);
  (editor.props.onChange as (value: string) => void)("Unsaved draft");
  expect(render(true).find((node) => node.type === LiveMarkdownEditor)?.props.value).toBe("Unsaved draft");
});

it("shows full archive dates and read-only notes without append controls by default", () => {
  const nodes = render();
  const aside = nodes.find((node) => node.type === "aside")!;
  const dates = elements(aside).filter((node) => node.type === "span").map((node) => node.props.children);
  expect(dates).toContain("2026-09-09");
  expect(dates).toContain("2025-02-03");
  expect(nodes.find((node) => node.type === "h2")?.props.children).toEqual(["2026-09-09", " \u00b7 \u751f\u6d3b\u5c0f\u8bb0"]);
  expect(nodes.find((node) => node.type === ReviewMarkdown)?.props).toEqual({ content: notes, diaryDate: "2026-09-09" });
  expect(nodes.some((node) => node.type === LiveMarkdownEditor)).toBe(false);
  const section = nodes.find((node) => node.type === "section")!;
  expect(elements(section).filter((node) => node.type === "button").map((node) => node.props.children))
    .toEqual(["编辑", "删除", "改模板"]);
});

it("keeps diary actions together at the top right before long reading content", () => {
  state.notes = notes.repeat(200);
  const nodes = render();
  const edit = nodes.find((node) => node.type === "button" && node.props.children === "编辑")!;
  const remove = nodes.find((node) => node.type === "button" && node.props.children === "删除")!;
  const group = nodes.find((node) => Array.isArray(node.props.children) && node.props.children.includes(edit))!;
  expect(elements(group)).toContain(remove);
  expect(group.props.className).toEqual(expect.stringContaining("flex-wrap items-center justify-end"));
  expect(edit.props.className).toBe(remove.props.className);
  const contentIndex = nodes.findIndex((node) => node.type === ReviewMarkdown);
  expect(contentIndex).toBeGreaterThan(nodes.indexOf(edit));
  expect(contentIndex).toBeGreaterThan(nodes.indexOf(remove));
});

it("keeps cancel, save and delete in the upper-right toolbar before the diary editor", () => {
  render(true);
  const nodes = render(true);
  const group = nodes.find((node) => node.type === "div" && String(node.props.className).includes("whitespace-nowrap"))!;
  const buttons = elements(group).filter((node) => node.type === "button");
  expect(buttons.map((node) => node.props.children)).toEqual(["取消编辑", "保存修改", "删除", "改模板"]);
  expect(group.props.className).toContain("flex-wrap items-center justify-end");
  for (const button of buttons) {
    expect(nodes.indexOf(button)).toBeLessThan(nodes.findIndex((node) => node.type === LiveMarkdownEditor));
  }
  expect(buttons[1].props.disabled).toBe(true);
});

it("selects a past archive date and passes it to the note reader", () => {
  click(render().find((node) => node.type === "button" && elements(node).some((child) => child.props.children === "2025-02-03")));
  const nodes = render();
  expect(nodes.find((node) => node.type === "input")?.props.value).toBe("2025-02-03");
  expect(nodes.find((node) => node.type === ReviewMarkdown)?.props.diaryDate).toBe("2025-02-03");
});

it("prefills existing text and PUTs the edited past-date note with its original snapshot", async () => {
  const saved = { date: "2025-02-03", notes: "Replaced text" };
  const fetch = vi.fn().mockResolvedValue(Response.json(saved));
  vi.stubGlobal("fetch", fetch);
  const picker = render().find((node) => node.type === "input")!;
  (picker.props.onChange as (event: unknown) => void)({ target: { value: saved.date } });
  click(render().find((node) => node.type === "button" && node.props.children === "编辑"));
  const editor = render().find((node) => node.type === LiveMarkdownEditor)!;
  expect(editor.props.value).toBe(notes);
  (editor.props.onChange as (value: string) => void)(saved.notes);
  click(render().find((node) => node.type === "button" && node.props.children === "\u4fdd\u5b58\u4fee\u6539"));
  await vi.waitFor(() => expect(mocks.archiveMutate).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/notes", expect.objectContaining({
    method: "PUT",
    body: JSON.stringify({ date: saved.date, text: saved.notes, originalNotes: notes }),
  }));
  expect(mocks.noteMutate).toHaveBeenCalledWith(saved, { revalidate: false });
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(render().some((node) => node.type === LiveMarkdownEditor)).toBe(false);
});

it.each([false, true])("cancels deletion without a request or losing notes (editing: %s)", (editing) => {
  const fetch = vi.fn();
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { confirm });
  render(editing);
  if (editing) {
    const editor = render().find((node) => node.type === LiveMarkdownEditor)!;
    (editor.props.onChange as (value: string) => void)("Unsaved draft");
  }
  click(render().find((node) => node.type === "button" && node.props.children === "删除"));
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("2026-09-09"));
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.noteMutate).not.toHaveBeenCalled();
  expect(mocks.archiveMutate).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
  const nodes = render();
  expect(nodes.find((node) => node.type === (editing ? LiveMarkdownEditor : ReviewMarkdown))?.props)
    .toMatchObject(editing ? { value: "Unsaved draft" } : { content: notes });
  expect(nodes.find((node) => node.props.children === "删除")?.props.disabled).toBe(false);
});

it.each([false, true])("deletes with the exact original snapshot and refreshes caches (editing: %s)", async (editing) => {
  const original = "  Shown notes\n\n![photo](/api/diary/media?name=photo.png)\n";
  state.notes = original;
  const saved = { date: "2025-02-03", notes: "" };
  const fetch = vi.fn().mockResolvedValue(Response.json(saved));
  const confirm = vi.fn().mockReturnValue(true);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { confirm });
  const picker = render().find((node) => node.type === "input")!;
  (picker.props.onChange as (event: unknown) => void)({ target: { value: saved.date } });
  expect(render().find((node) => node.type === ReviewMarkdown)?.props.content).toBe(original);
  if (editing) {
    click(render().find((node) => node.props.children === "编辑"));
    const editor = render().find((node) => node.type === LiveMarkdownEditor)!;
    (editor.props.onChange as (value: string) => void)("Unsaved draft");
    state.notes = "Newer cached notes";
  }
  mocks.noteMutate.mockImplementationOnce((data: { notes: string }) => { state.notes = data.notes; });
  click(render().find((node) => node.props.children === "删除"));
  await vi.waitFor(() => expect(mocks.archiveMutate).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(saved.date));
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/notes", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: saved.date, text: "", originalNotes: original }),
  });
  expect(mocks.noteMutate).toHaveBeenCalledExactlyOnceWith(saved, { revalidate: false });
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  const nodes = render();
  expect(nodes.some((node) => node.type === LiveMarkdownEditor)).toBe(false);
  expect(nodes.find((node) => node.type === ReviewMarkdown)?.props.content).toBe("这一天还没有小记。");
  expect(nodes.some((node) => node.props.children === "删除")).toBe(false);
  expect(nodes.find((node) => node.props.children === "编辑")?.props.disabled).toBe(false);
});

it.each([false, true])("shows deletion conflicts and retains notes or the unsaved draft (editing: %s)", async (editing) => {
  const error = "Notes changed; reload before deleting.";
  const fetch = vi.fn().mockResolvedValue(Response.json({ error }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { confirm: vi.fn().mockReturnValue(true) });
  render(editing);
  if (editing) {
    const editor = render().find((node) => node.type === LiveMarkdownEditor)!;
    (editor.props.onChange as (value: string) => void)("Unsaved draft");
    state.notes = "Newer cached notes";
  }
  click(render().find((node) => node.props.children === "删除"));
  await vi.waitFor(() => expect(render().find((node) => node.props.role === "alert")?.props.children).toBe(error));
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/notes", expect.objectContaining({
    method: "PUT",
    body: JSON.stringify({ date: "2026-09-09", text: "", originalNotes: notes }),
  }));
  const nodes = render();
  expect(nodes.find((node) => node.type === (editing ? LiveMarkdownEditor : ReviewMarkdown))?.props)
    .toMatchObject(editing ? { value: "Unsaved draft" } : { content: notes });
  expect(nodes.find((node) => node.props.children === "删除")?.props.disabled).toBe(false);
  expect(mocks.noteMutate).not.toHaveBeenCalled();
  expect(mocks.archiveMutate).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("blocks duplicate writes and date selection until deletion finishes", async () => {
  let resolve!: (response: Response) => void;
  const fetch = vi.fn().mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  const confirm = vi.fn().mockReturnValue(true);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { confirm });
  render(true);
  const editor = render().find((node) => node.type === LiveMarkdownEditor)!;
  (editor.props.onChange as (value: string) => void)("Unsaved draft");
  const before = render();
  const deleteButton = before.find((node) => node.props.children === "删除");
  const pastDate = before.find((node) => node.type === "button" && elements(node).some((child) => child.props.children === "2025-02-03"));
  const picker = before.find((node) => node.type === "input")!;
  // Reuse pre-render handlers to exercise the synchronous writing ref guard.
  click(deleteButton);
  click(deleteButton);
  click(before.find((node) => node.props.children === "保存修改"));
  click(pastDate);
  (picker.props.onChange as (event: unknown) => void)({ target: { value: "2025-02-03" } });
  const busy = render();
  expect(busy.find((node) => node.type === "input")?.props).toMatchObject({ value: "2026-09-09", disabled: true });
  expect(busy.find((node) => node.type === LiveMarkdownEditor)?.props.disabled).toBe(true);
  expect(busy.filter((node) => node.type === "button").every((node) => node.props.disabled === true)).toBe(true);
  click(busy.find((node) => node.props.children === "删除"));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledTimes(1);
  resolve(Response.json({ date: "2026-09-09", notes: "" }));
  await vi.waitFor(() => expect(mocks.archiveMutate).toHaveBeenCalledTimes(1));
  expect(render().find((node) => node.type === "input")?.props.disabled).toBe(false);
  click(render().find((node) => node.type === "button" && elements(node).some((child) => child.props.children === "2025-02-03")));
  expect(render().find((node) => node.type === "input")?.props.value).toBe("2025-02-03");
});

it.each(["", " \n\t"])("hides deletion for empty or whitespace-only notes: %j", (content) => {
  state.notes = content;
  expect(render().some((node) => node.props.children === "删除")).toBe(false);
  expect(render().some((node) => node.type === LiveMarkdownEditor)).toBe(true);
  expect(render().some((node) => node.props.children === "删除")).toBe(false);
});
