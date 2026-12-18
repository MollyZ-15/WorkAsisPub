import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import RecordingForm from "@/components/goals/RecordingForm";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh() {} }) }));
const swrState = vi.hoisted(() => ({ series: null as unknown }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate() {} }), default: (url: string | null) => ({ data: url?.includes("/api/goals/journal") ? swrState.series : undefined }) }));
vi.mock("@/lib/hooks/useGoals", () => ({ useGoalOptions: () => [{ rel: "archived", title: "Archived", status: "archived" }] }));
const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
beforeEach(() => { state.values = []; state.cursor = 0; swrState.series = null; });

it("restricts association options to the host's resolvable goals, including an empty set", () => {
  for (const goals of [[], [{ rel: "active", title: "Active", year: 2026, status: "active" as const, progress: { value: 0, current: 0, target: 0 } }]]) {
    const html = renderToStaticMarkup(React.createElement(RecordingForm, { independent: true, presentation: "dialog", goals }));
    expect(html).not.toContain('value="archived"');
    expect(html.includes('value="active"')).toBe(goals.length > 0);
  }
});

function inspect(props: Partial<React.ComponentProps<typeof RecordingForm>>, action: (nodes: React.ReactElement<Record<string, unknown>>[]) => void) {
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  function View() {
    state.cursor = 0;
    action(elements(RecordingForm({ independent: true, presentation: "dialog", today: "2026-09-17", ...props })));
    return null;
  }
  renderToStaticMarkup(React.createElement(View));
}

it("uses untinted dialog fields and shared buttons without blur or a second heading", () => {
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { independent: true, presentation: "dialog", onCancel() {}, today: "2026-09-17" }));
  expect(html).not.toContain("记一笔");
  expect(html).toContain("记录日期");
  expect(html).toContain("测量数值（可选）");
  expect(html).not.toContain("bg-[var(--violet-faint)]");
  expect(html).not.toContain("shadow-[0_-8px");
  expect(html).toContain("bg-transparent");
  expect(html).not.toContain("sticky bottom-0");
  expect(html).toContain("保存记录");
  expect(html).toContain("取消");
  expect(html.indexOf('aria-label="关联目标"')).toBeLessThan(html.indexOf('aria-label="随记文字"'));
  expect(html.indexOf('aria-label="随记文字"')).toBeLessThan(html.indexOf('aria-label="随记日期"'));
  expect(html).toContain("md:text-xs");
});

it("preserves the inline recording presentation by default", () => {
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { today: "2026-09-17" }));
  expect(html).toContain("记一笔");
  expect(html).toContain("⚑事件");
  expect(html).not.toContain("sticky bottom-0");
  expect(html).not.toContain("取消");
});

it("keeps retry available outside locked fields and blocks cancel during pending persistence", () => {
  state.values = ["2026-09-17", "draft", [], false, "2026-09-17", "", "", "", false, true, "", ""];
  inspect({ onCancel() {} }, nodes => {
    expect(nodes.find(n => n.props.type === "submit")!.props.disabled).toBe(false);
    const cancel = nodes.find(n => n.type === "button" && n.props.children === "取消")!;
    expect(cancel.props.disabled).toBe(true);
    for (const fieldset of nodes.filter(n => n.type === "fieldset")) {
      expect(fieldset.props.disabled).toBe(true);
      expect(renderToStaticMarkup(fieldset)).not.toContain('type="submit"');
    }
  });
});

it("delegates cancel to its host and writes dialog notes and measurements through the existing journal writer", async () => {
  const onCancel = vi.fn();
  const onSaved = vi.fn(async () => {});
  const requests: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(options.body)) });
    return Response.json({ saved: true });
  });
  state.values = ["2026-09-16", "walk", [{ name: "distance", value: "5", unit: "km" }], false, "2026-09-17", "", "", "", false, false, "", "goal"];
  try {
    inspect({ onCancel, onSaved }, nodes => {
      (nodes.find(n => n.type === "button" && n.props.children === "取消")!.props.onClick as () => void)();
      (nodes.find(n => n.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    });
    expect(onCancel).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: "/api/goals/journal", body: { goalRel: "goal", date: "2026-09-16", text: "walk", measurements: [{ name: "distance", value: 5, unit: "km" }] } });
  } finally { vi.unstubAllGlobals(); }
});

it("offers previously used metrics as chips before any row, filling name and unit only", () => {
  swrState.series = [{ name: "体重", unit: "kg", points: [{ date: "2026-09-20", value: 53.4, source: "a", start: 0 }, { date: "2026-09-25", value: 54.2, source: "b", start: 0 }] }];
  state.values = ["2026-09-17", "", [], false, "2026-09-17", "", "", "", false, false, "", "goal"];
  inspect({}, nodes => {
    const reuse = nodes.find(n => typeof n.type === "function" && (n.type as { name?: string }).name === "ReuseChips");
    expect(reuse, "复用 chips 组件").toBeDefined();
    (reuse!.props.onPick as (s: { name: string; unit: string; points: Array<{ date: string; value: number }> }) => void)({ name: "体重", unit: "kg", points: [{ date: "2026-09-20", value: 53.4 }, { date: "2026-09-25", value: 54.2 }] });
  });
  // 点击后 rows(下标 2)追加:名称+单位填好、值留空、hint 为末次值
  expect(state.values[2]).toEqual([{ name: "体重", unit: "kg", value: "", hint: "54.2" }]);
  state.cursor = 0;
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { independent: true, presentation: "dialog", today: "2026-09-17" }));
  expect(html).toContain('value="体重"');
  expect(html).toContain('placeholder="上次 54.2"');
  expect(html).toContain('aria-label="复用历史指标"');
  expect(html).not.toContain("复用已有名称与单位");
});

it("does not offer metric chips without an associated goal", () => {
  swrState.series = [{ name: "体重", unit: "kg", points: [{ date: "2026-09-20", value: 53.4, source: "a", start: 0 }] }];
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { independent: true, presentation: "dialog", today: "2026-09-17" }));
  expect(html).not.toContain('aria-label="复用历史指标"');
});
