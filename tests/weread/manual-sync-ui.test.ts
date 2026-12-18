import { beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import WereadStatusLight from "@/components/library/WereadStatusLight";
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, extra: {} as Record<string, unknown>, sync: vi.fn() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === "function" ? value(hooks.values[index]) : value; }];
  },
}));
vi.mock("@/lib/hooks/useWeread", () => ({ useWereadStatus: () => ({
  status: { state: "ok", message: "Ready", lastSyncAt: null, ...hooks.extra }, syncNow: hooks.sync,
}) }));
type Node = ReactElement<Record<string, unknown>>;
function nodes(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...nodes(element.props.children)];
}
function render() { hooks.cursor = 0; return nodes(WereadStatusLight()); }
beforeEach(() => { hooks.values = []; hooks.extra = {}; hooks.sync.mockReset(); });
it("makes manual sync directly accessible and displays request failures", async () => {
  const action = render().find((node) => node.type === "button" && String(node.props.children).includes("立即同步"));
  expect(action).toBeDefined();
  hooks.sync.mockRejectedValue(new Error("同步正在进行，请稍后再试"));
  await (action!.props.onClick as () => Promise<void>)();
  expect(render().find((node) => node.props.role === "alert")?.props.children).toBe("同步正在进行，请稍后再试");
});
it("blocks unconfirmed imports and running sync without blocking explicit upgrade retry", () => {
  for (const extra of [{ requiresConfirmation: true }, { running: true }, { paused: true }]) {
    hooks.extra = extra;
    expect(render().find((node) => node.type === "button" && String(node.props.children).includes("立即同步"))?.props.disabled).toBe(true);
  }
  hooks.extra = { paused: true, canRetry: true };
  expect(render().find((node) => node.type === "button" && String(node.props.children).includes("立即同步"))?.props.disabled).toBe(false);
});
