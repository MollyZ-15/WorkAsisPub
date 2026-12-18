import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { GoalItem } from "@/lib/hooks/useGoals";
import RecordingForm from "@/components/goals/RecordingForm";
import EventDialog from "@/components/events/EventDialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: vi.fn() }), default: () => ({ data: undefined, error: undefined, mutate: vi.fn() }) }));
const state = vi.hoisted(() => ({ goals: [] as GoalItem[], values: [] as unknown[], cursor: 0 }));
vi.mock("@/lib/hooks/useGoals", () => ({
  useGoals: () => ({ goals: state.goals }),
  useGoalOptions: () => state.goals,
}));
vi.mock("react", async importOriginal => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
beforeEach(() => { state.goals = []; state.values = []; state.cursor = 0; });

it("clamps a future initial recording date once without replacing the user's draft date", () => {
  const props = { independent: true, initialDate: "2026-09-30" };
  const recording = form(props);
  expect(recording.html()).toContain('value="2026-09-15"');
  recording.inspect(nodes => (nodes.find(n => n.props["aria-label"] === "随记日期")!.props.onChange as (e: unknown) => void)({ target: { value: "2026-09-12" } }));
  props.initialDate = "2026-10-31";
  expect(recording.html()).toContain('value="2026-09-12"');
});

it("offers an explicit optional goal and no event/progress controls for independent global records", () => {
  state.goals = [goal("quantity:q_saving01", [], "Personal/Goals/2026/savings.md")];
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { independent: true, today: "2026-09-15" }));
  expect(html).toContain('aria-label="关联目标"');
  expect(html).toContain("不关联目标");
  expect(html).toContain('value="Personal/Goals/2026/savings.md"');
  expect(html).not.toContain("⚑事件");
  expect(html).not.toContain("进度");
  expect(html).toContain('aria-label="随记文字"');
});

function goal(source: string, sources: string[] = [], rel = "goal"): GoalItem {
  return { rel, title: "Goal", year: 2026, status: "active", metric: { source, target: 10 }, sources, progress: { value: 0, current: 0, target: 10 } };
}

function form(props: Partial<React.ComponentProps<typeof RecordingForm>> = {}) {
  const render = () => {
    state.cursor = 0;
    return RecordingForm({ goalRel: "goal", presetType: "travel", today: "2026-09-15", ...props });
  };
  function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children)];
  }
  // Render through React so useRef retains its normal server-render behavior.
  function View() { return render(); }
  return {
    html: () => renderToStaticMarkup(React.createElement(View)),
    inspect(action: (nodes: React.ReactElement<Record<string, unknown>>[]) => void) {
      function Inspect() { action(elements(render())); return null; }
      renderToStaticMarkup(React.createElement(Inspect));
    },
    toggleEvent() {
      function Change() {
        const nodes = elements(render());
        (nodes.find(n => n.props["aria-expanded"] !== undefined)!.props.onClick as () => void)();
        return null;
      }
      renderToStaticMarkup(React.createElement(Change));
    },
  };
}

it("autosizes notes beyond the old cap", () => {
  form({ independent: true }).inspect(nodes => {
    const target = { value: "long note", scrollHeight: 420, style: { height: "20px" } };
    (nodes.find(n => n.type === "textarea")!.props.onChange as (e: unknown) => void)({ target });
    expect(target.style.height).toBe("420px");
  });
});

it.each(["", "Personal/Goals/2026/savings.md"])("submits independent global records with association %s without event or quantity writes", async association => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(options.body)) });
    return Response.json({ saved: true });
  });
  state.values = ["2026-09-14", "my note", [{ name: "weight", value: "68", unit: "kg" }], false, "2026-09-15", "", "", "", false, false, "", association];
  try {
    form({ goalRel: undefined, independent: true }).inspect(nodes => {
      (nodes.find(n => n.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ url: "/api/goals/journal", body: { goalRel: association, text: "my note", date: "2026-09-14", measurements: [{ name: "weight", value: 68, unit: "kg" }] } });
    expect(requests[0].body).not.toHaveProperty("eventId");
    await vi.waitFor(() => expect(state.values[10]).toBe("已保存到日记"));
  } finally { vi.unstubAllGlobals(); }
});

it("starts goal recordings as notes even when a type suggestion exists", () => {
  const html = renderToStaticMarkup(React.createElement(RecordingForm, { goalRel: "goal", presetType: "travel", today: "2026-09-15" }));
  expect(html).not.toContain("选了才计入目标");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("⚑事件 · travel");
  expect(html).toContain('max="2026-09-15"');
});

it("keeps save with numeric and event tools outside disabled fieldsets during retry", () => {
  state.values = ["2026-09-15", "draft", [], false, "2026-09-15", "", "", "", false, true, ""];
  const recording = form();
  recording.inspect(nodes => {
    const toolbar = nodes.find(n => n.type === "div" && React.Children.toArray(n.props.children as React.ReactNode).some(child => React.isValidElement<{ type?: string }>(child) && child.props.type === "submit"));
    expect(toolbar).toBeDefined();
    const html = renderToStaticMarkup(toolbar!);
    expect(html).toContain("＃数值");
    expect(html).toContain("⚑事件");
    expect(html).toContain("重试保存与刷新");
    expect(nodes.find(n => n.props.type === "submit")!.props.disabled).toBe(false);
    expect(nodes.find(n => n.props["aria-expanded"] !== undefined)!.props.disabled).toBe(true);
    for (const fieldset of nodes.filter(n => n.type === "fieldset" && n.props.disabled)) {
      expect(renderToStaticMarkup(fieldset)).not.toContain('type="submit"');
    }
  });
});

it("disables submit while saving and when the draft is empty", () => {
  const recording = form();
  recording.inspect(nodes => expect(nodes.find(n => n.props.type === "submit")!.props.disabled).toBe(true));
  state.values = ["2026-09-15", "draft", [], false, "2026-09-15", "", "", "", true, true, ""];
  recording.inspect(nodes => expect(nodes.find(n => n.props.type === "submit")!.props.disabled).toBe(true));
});

it("clears the saved textarea and resets its expanded height", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }))));
  state.values = ["2026-09-15", "long draft", [], false, "2026-09-15", "", "", "", false, false, ""];
  const recording = form();
  const textarea = { style: { height: "160px" } };
  try {
    recording.inspect(nodes => {
      const node = nodes.find(n => n.type === "textarea")!;
      if (node.props.ref) (node.props.ref as React.RefObject<unknown>).current = textarea;
      (nodes.find(n => n.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    });
    await vi.waitFor(() => expect(recording.html()).toContain("已保存到日记"));
    expect(recording.html()).not.toContain("long draft");
    expect(textarea.style.height).toBe("auto");
  } finally { vi.unstubAllGlobals(); }
});

it.each(["event:travel + event:concert", "quantity:q_saving01", "habit:h_readbook"])("toggles a current-goal event without asking type for %s", source => {
  state.goals = [goal(source), goal("event:other", [], "other")];
  const recording = form();
  recording.toggleEvent();
  const html = recording.html();
  expect(html).not.toContain("事件类型");
  expect(html).toContain("仅关联本目标");
  expect(html).toContain('aria-label="事件开始日期"');
  expect(html).toContain('aria-label="事件结束日期"');
  expect(html.match(/max="2026-09-15"/g)).toHaveLength(1);
  recording.toggleEvent();
  expect(recording.html()).not.toContain('aria-label="事件开始日期"');
});

it("does not promise counting before the scoped goal is loaded", () => {
  const recording = form();
  recording.toggleEvent();
  expect(recording.html()).not.toContain("计入本目标主指标");
});

it("uses the recording form only for new goal-scoped dialogs", () => {
  const props = { today: "2026-09-15", onClose: vi.fn(), onSaved: async () => {} };
  const scoped = renderToStaticMarkup(React.createElement(EventDialog, { ...props, goalRel: "goal" }));
  expect(scoped).toContain('aria-label="随记文字"');
  const global = renderToStaticMarkup(React.createElement(EventDialog, props));
  expect(global).not.toContain('aria-label="随记文字"');
  expect(global).toContain("选择事件类型");
  const edit = renderToStaticMarkup(React.createElement(EventDialog, { ...props, goalRel: "goal", event: { id: "e_12345678", title: "Trip", type: "travel", start: props.today, end: null, people: null, note: "Original", days: 1, ongoing: true } }));
  expect(edit).toContain("Original");
  expect(edit).toContain("删除");
  expect(edit).not.toContain('aria-label="随记文字"');
});
