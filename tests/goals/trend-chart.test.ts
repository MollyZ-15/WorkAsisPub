import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import TrendChart from "@/components/goals/TrendChart";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useState: (initial: unknown) => {
  const index = state.cursor++;
  if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
  return [state.values[index], (value: unknown) => { state.values[index] = typeof value === "function" ? value(state.values[index]) : value; }];
} }));
beforeEach(() => { state.values = []; state.cursor = 0; });

const series = { name: "体重", unit: "kg", points: [
  { date: "2026-09-20", value: 53.4, source: "a", start: 0 },
  { date: "2026-09-25", value: 54.2, source: "a", start: 0 },
] };
const many = { name: "支出", unit: "元", points: Array.from({ length: 20 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, value: 100 + i * 13, source: "a", start: i })) };

function render(props: Partial<React.ComponentProps<typeof TrendChart>> = {}) {
  state.cursor = 0;
  return renderToStaticMarkup(React.createElement(TrendChart, { series, ...props }));
}

it("keeps all text out of the SVG in a fixed-size HTML layer", () => {
  const html = render({ presentation: "taskbook" });
  expect(html).not.toContain("<text");
  expect(html).toContain("text-[11px]");
  expect(html).toContain(">53.6<"); // nice 刻度(53.4–54.2 → step 0.2)
  expect(html).toContain(">9/20<");
  expect(html).toContain(">9/25<");
  expect(html).toContain(">54.2<"); // 末端值,前景色而非系列色
  expect(html).toMatch(/font-semibold[^>]*text-\[var\(--foreground\)\]/);
  expect(html).toContain("md:h-[190px]");
  expect(html).toContain("min-h-[120px]");
  expect(html).not.toContain("sm:");
});

it("offers three chart kinds and defaults to the smoothed area", () => {
  const html = render();
  expect(html).toContain('aria-label="图型"');
  for (const label of ["曲线", "折线", "柱状"]) expect(html).toContain(`>${label}<`);
  expect(html).toMatch(/aria-pressed="true"[^>]*>曲线</);
  expect(html).toContain("linearGradient");
  expect(html).toContain("<path");
  expect(html.match(/<circle\b/g)).toHaveLength(1); // 面积图只留末端点
});

it("draws every observation as a ringed dot in line kind", () => {
  const html = render({ defaultKind: "line" });
  expect(html.match(/<circle\b/g)).toHaveLength(2);
  expect(html).toContain('stroke="var(--card)"');
  expect(html).not.toContain("linearGradient");
});

it("draws top-rounded bars in bar kind", () => {
  const html = render({ defaultKind: "bar" });
  expect(html).not.toContain("<circle");
  expect((html.match(/<path\b/g) ?? []).length).toBe(2);
  expect(html).toContain("Q"); // 圆角柱顶
});

it("thins date labels on dense series but keeps hit targets and accessible names", () => {
  const html = render({ series: many });
  expect((html.match(/<button\b/g) ?? []).length).toBe(20 + 3); // 命中按钮 + 图型切换
  expect(html).toContain('aria-label="2026-09-01 · 支出 · 100 元 · 第 1 次"');
  expect((html.match(/-translate-x-1\/2 text-\[11px\] leading-none text-\[var\(--muted-foreground\)\]/g) ?? []).length).toBeLessThanOrEqual(6);
});

it("persists kind choice to localStorage keyed by series name", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  try {
    function elements(node: unknown): React.ReactElement<Record<string, unknown>>[] {
      if (Array.isArray(node)) return node.flatMap(elements);
      if (!React.isValidElement<Record<string, unknown>>(node)) return [];
      return [node, ...elements(node.props.children)];
    }
    function Click() {
      state.cursor = 0;
      const node = elements(TrendChart({ series })).find(n => n.type === "button" && n.props.children === "柱状")!;
      (node.props.onClick as () => void)();
      return null;
    }
    renderToStaticMarkup(React.createElement(Click));
    expect(store.get("trend-chart-kind:体重")).toBe("bar");
    expect(render()).toMatch(/aria-pressed="true"[^>]*>柱状</);
  } finally { vi.unstubAllGlobals(); }
});
