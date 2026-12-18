import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import QuantityProgressForm, { type QuantityProgressData } from "@/components/goals/QuantityProgressForm";
import type { QuantityRecord } from "@/lib/quantities/history";

const state = vi.hoisted(() => ({ values: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0 }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.values)) state.values[i] = typeof initial === "function" ? initial() : initial;
    return [state.values[i], (value: unknown) => { state.values[i] = typeof value === "function" ? value(state.values[i]) : value; }];
  },
  useRef: (initial: unknown) => state.refs[state.refCursor++] ?? (state.refs[state.refCursor - 1] = { current: initial }),
}));
beforeEach(() => { state.values = []; state.refs = []; state.cursor = 0; state.refCursor = 0; });
afterEach(() => vi.unstubAllGlobals());

const data: QuantityProgressData = { records: [], total: 30000, monthTotals: { "2026-09": 30000 }, unit: "元", allowNegative: false, mode: "manual" };
function form(options: { data?: QuantityProgressData; initialMonth?: string; record?: QuantityRecord; onSaved?: () => Promise<void> } = {}) {
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  const render = () => {
    state.cursor = 0; state.refCursor = 0;
    return QuantityProgressForm({ goalRel: "goal", today: "2026-09-15", data, onSaved: async () => {}, ...options });
  };
  const nodes = () => elements(render());
  return {
    html: () => renderToStaticMarkup(render()),
    change(label: string, value: string) { (nodes().find(n => n.props["aria-label"] === label)!.props.onChange as (e: unknown) => void)({ target: { value } }); },
    click(text: string) { (nodes().find(n => n.type === "button" && n.props.children === text)!.props.onClick as () => void)(); },
    submit: () => (nodes().find(n => n.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} }),
  };
}

it("edits a fixed-date record and only reloads a saved 503 response", async () => {
  const requests: Record<string, unknown>[] = [];
  let reloads = 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { requests.push(JSON.parse(String(init.body))); return Response.json({ saved: true, error: "refresh" }, { status: 503 }); });
  const view = form({ record: { id: "old", date: "2026-09-01", quantity: "q", value: 36, note: "old", source: "legacy", kind: "legacy-day", editable: true, snapshot: "before" }, onSaved: async () => { reloads++; } });
  view.change("记录数量", "30"); view.change("进度备注", "corrected");
  await view.submit(); await view.submit();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ mode: "edit-record", recordId: "old", date: "2026-09-01", value: 30, note: "corrected", expectedSnapshot: "before" });
  expect(reloads).toBe(1);
});

it("opens sync records with a read-only value and saves the editable note", async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { requests.push(JSON.parse(String(init.body))); return Response.json(data); });
  const view = form({ data: { ...data, mode: "sync" }, record: { id: "sync", date: "2026-09-01", quantity: "q", value: 36, note: "source", source: "bbdc", kind: "add", canEditValue: false, canEditNote: true, snapshot: "before" } });
  expect(view.html()).toMatch(/readonly=""/i);
  view.change("进度备注", "personal");
  await view.submit();
  expect(requests[0]).toMatchObject({ value: 36, note: "personal", mode: "edit-record", expectedSnapshot: "before" });
});

it("adds quantity with its own date and note, never creating a journal", async () => {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { requests.push({ url, body: JSON.parse(String(init.body)) }); return Response.json(data); });
  const view = form();
  expect(view.html()).toContain("元");
  expect(view.html()).toContain('max="2026-09-15"');
  view.change("本次新增", "2000"); view.change("进度日期", "2026-09-12"); view.change("进度备注", "工资");
  await view.submit();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toEqual({ url: "/api/goals/quantity-progress", body: { goalRel: "goal", date: "2026-09-12", value: 2000, note: "工资", mode: "add", operationId: expect.any(String) } });
  expect(view.html()).toContain("已保存进度");
  expect(view.html()).not.toContain('value="2000"');
});

it("previews a fixed monthly difference and submits the expected total", async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { requests.push(JSON.parse(String(init.body))); return Response.json(data); });
  const view = form({ initialMonth: "2026-09" });
  view.change("正确月累计", "35000");
  expect(view.html()).toContain("30000 元");
  expect(view.html()).toContain("+5000 元");
  expect(view.html()).toContain('type="month"');
  await view.submit();
  expect(requests[0]).toMatchObject({ mode: "adjust-month", date: "2026-09", value: 35000, expectedTotal: 30000 });
});

it("allows a negative correction independently of negative additions and rejects future months", async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { requests.push(JSON.parse(String(init.body))); return Response.json(data); });
  const view = form({ initialMonth: "2026-09" });
  view.change("正确月累计", "25000");
  expect(view.html()).toContain("-5000 元");
  view.change("调整月份", "2026-10"); await view.submit(); expect(requests).toHaveLength(0);
  view.change("调整月份", "2026-09"); await view.submit();
  expect(requests[0]).toMatchObject({ mode: "adjust-month", value: 25000, expectedTotal: 30000 });
});

it("keeps the preview total frozen when GET changes before confirmation", async () => {
  const current = { ...data, monthTotals: { "2026-09": 30000 } };
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { requests.push(JSON.parse(String(init.body))); return Response.json(data); });
  const view = form({ data: current, initialMonth: "2026-09" });
  view.change("正确月累计", "35000");
  current.monthTotals["2026-09"] = 32000;
  expect(view.html()).toContain("预览基准 30000 元");
  await view.submit();
  expect(requests[0]).toMatchObject({ expectedTotal: 30000 });
});

it("retries an uncertain save with the same operation and frozen draft", async () => {
  const bodies: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); if (bodies.length === 1) throw Error("offline"); return Response.json(data); });
  const view = form(); view.change("本次新增", "50");
  await view.submit();
  expect(view.html()).toContain("重试保存");
  expect(view.html()).toContain('<fieldset disabled=""');
  await view.submit();
  expect(bodies).toHaveLength(2); expect(bodies[1]).toBe(bodies[0]);
});

it("only refreshes after a saved receipt when projection refresh fails", async () => {
  let posts = 0, refreshes = 0;
  vi.stubGlobal("fetch", async () => { posts++; return Response.json(data); });
  const view = form({ onSaved: async () => { if (++refreshes === 1) throw Error("refresh failed"); } });
  view.change("本次新增", "50"); await view.submit();
  expect(view.html()).toContain("已保存，刷新失败");
  await view.submit();
  expect(posts).toBe(1); expect(refreshes).toBe(2); expect(view.html()).toContain("已保存进度");
});

it.each(["-1", "NaN", "1e3"])("rejects invalid or disallowed added quantity %s", async value => {
  let posts = 0; vi.stubGlobal("fetch", async () => { posts++; return Response.json(data); });
  const view = form(); view.change("本次新增", value); await view.submit();
  expect(posts).toBe(0); expect(view.html()).toContain("请输入");
});

it("allows negative additions only when GET permits them, and rejects future days", async () => {
  let posts = 0; vi.stubGlobal("fetch", async () => { posts++; return Response.json(data); });
  const view = form({ data: { ...data, allowNegative: true } });
  view.change("本次新增", "-50"); view.change("进度日期", "2026-09-16"); await view.submit(); expect(posts).toBe(0);
  view.change("进度日期", "2026-09-14"); await view.submit(); expect(posts).toBe(1);
});

it("requires refresh and confirmation after a stale monthly total conflict", async () => {
  let posts = 0;
  vi.stubGlobal("fetch", async () => { posts++; return Response.json({ error: "月累计已变化" }, { status: 409 }); });
  const view = form({ initialMonth: "2026-09" }); view.change("正确月累计", "35000"); await view.submit();
  expect(view.html()).toContain("刷新后重新确认");
  await view.submit(); expect(posts).toBe(1);
});

it("shows sync ownership and an honest fallback settings entry without manual writes", async () => {
  const view = form({ data: { ...data, mode: "sync" } });
  expect(view.html()).toContain("同步托管");
  expect(view.html()).toContain("手动兜底");
  expect(view.html()).toContain('href="/settings"');
  expect(view.html()).not.toContain('type="submit"');
  expect(view.html()).not.toContain('aria-label="本次新增"');
});

it("renders the returned sync source, error and last success without discarding the total", () => {
  const view = form({ data: { ...data, mode: "sync", sync: { source: "bbdc", start: "2026-01-01", end: "2026-09-30", error: "source unavailable", lastSuccessAt: "2026-09-14T10:30:00.000Z" } } });
  expect(view.html()).toContain("不背单词");
  expect(view.html()).toContain("source unavailable");
  expect(view.html()).toContain("2026-09-14T10:30:00.000Z");
  expect(view.html()).toContain("30000 元");
  expect(view.html()).not.toContain("待接入");
});
