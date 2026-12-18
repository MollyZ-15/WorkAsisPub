import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { LibrarySyncSettings } from "@/components/settings/LibrarySyncSettings";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
vi.mock("swr", () => ({
  default: () => ({ data: {
    state: { version: 1, binding: null, records: [], skipped: [], pending: 0 },
    goals: [{ rel: "Personal/Goals/2026/reading.md", title: "博览群书", eligible: true, migration: "library-ledger", start: "2026-01-01", end: "2026-12-31" }],
  }, mutate: async () => {} }),
  useSWRConfig: () => ({ mutate: async () => {} }),
}));
afterEach(() => { state.values = []; state.cursor = 0; vi.unstubAllGlobals(); });

it("selects an existing goal, previews without binding, then confirms only the returned token", async () => {
  const requests: unknown[] = [], busy: boolean[] = [];
  const preview = {
    token: "preview-token", start: "2026-01-01", end: "2026-12-31", before: 0, after: 1,
    beforeSource: "library", afterSource: "library", changes: [], updates: [], retirements: [],
    additions: [{ id: "book", date: "2026-08-01", title: "已读书籍", revisions: [] }],
    skipped: [{ rel: "Library/未标日期.md", reason: "undated" }],
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("/api/library/progress");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    requests.push(body);
    return { ok: true, json: async () => body.action === "preview" ? preview : {} };
  });
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  function inspect(action: (nodes: React.ReactElement<Record<string, unknown>>[]) => void) {
    function View() {
      state.cursor = 0;
      const view = LibrarySyncSettings({ onBusyChange: active => busy.push(active) });
      action(elements(view));
      return view;
    }
    return renderToStaticMarkup(React.createElement(View));
  }
  const initial = inspect(nodes => {
    expect(nodes.some(n => n.type === "dialog")).toBe(false);
    (nodes.find(n => n.type === "select")!.props.onChange as (e: unknown) => void)({ target: { value: "Personal/Goals/2026/reading.md" } });
  });
  expect(initial).not.toContain("确认绑定并补录 / 更正");
  expect(requests).toEqual([]);
  inspect(nodes => {
    const button = nodes.find(n => n.type === "button" && n.props.children === "预览历史补录")!;
    expect(button.props.disabled).toBe(false);
    (button.props.onClick as () => void)();
  });
  await vi.waitFor(() => expect(busy.at(-1)).toBe(false));
  expect(requests).toEqual([{ action: "preview", goalRel: "Personal/Goals/2026/reading.md" }]);
  const html = inspect(() => {});
  expect(html).toContain("已读书籍");
  expect(html).toContain("缺少完成日期");
  expect(html).toContain("确认绑定并补录 / 更正");
  inspect(nodes => (nodes.find(n => n.type === "button" && n.props.children === "确认绑定并补录 / 更正")!.props.onClick as () => void)());
  await vi.waitFor(() => expect(busy).toEqual([true, false, true, false]));
  expect(requests).toEqual([
    { action: "preview", goalRel: "Personal/Goals/2026/reading.md" },
    { action: "confirm", token: "preview-token" },
  ]);
  expect(inspect(() => {})).not.toContain("确认绑定并补录 / 更正");
});
