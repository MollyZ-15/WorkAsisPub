import { beforeEach, expect, it, vi } from "vitest";
import { build } from "esbuild";
import type { ReactElement } from "react";
import WereadImport from "@/components/library/WereadImport";
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, configured: true, extra: {} as Record<string, unknown>, invalidate: vi.fn() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: () => {},
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === "function" ? value(hooks.values[index]) : value; }];
  },
}));
vi.mock("swr", () => ({ default: () => ({ data: { configured: hooks.configured, setupAt: null, running: false, imported: 0, completed: 0, total: 0, records: 0, pending: 0, ...hooks.extra } }), useSWRConfig: () => ({ mutate: hooks.invalidate }) }));
type Node = ReactElement<Record<string, unknown>>;
function nodes(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...nodes(element.props.children)];
}
function render() { hooks.cursor = 0; return nodes(WereadImport()); }
beforeEach(() => { hooks.cursor = 0; hooks.values = []; hooks.configured = true; hooks.extra = {}; });
it("blocks immediate sync for a changed key and offers actionable upgrade retry", () => {
  hooks.extra = { setupAt: "2026-01-01", requiresConfirmation: true };
  (render().find((n) => n.type === "button")!.props.onClick as () => void)();
  expect(render().find((n) => n.props.children === "立即同步")?.props.disabled).toBe(true);
  expect(render().some((n) => String(n.props.children).includes("每次更换 Key 都需重新确认"))).toBe(true);
  hooks.extra = { setupAt: "2026-01-01", requiresConfirmation: false, paused: true, failure: "upgrade" };
  expect(render().find((n) => n.props.children === "升级后手动重试")?.props.disabled).toBe(false);
});
it("has an independent import action and directs unconfigured users to settings", () => {
  hooks.configured = false;
  const initial = render();
  const button = initial.find((n) => n.type === "button")!;
  expect(button.props.children).toBe("从微信读书导入");
  (button.props.onClick as () => void)();
  expect(render().some((n) => n.props.href === "/settings")).toBe(true);
});
it("defaults to current year, disables imported/ambiguous items and selects only eligible filtered books", () => {
  (render().find((n) => n.type === "button")!.props.onClick as () => void)();
  hooks.values[1] = { token: "preview", books: [
    { bookId: "a", title: "A", author: "Author", identity: "new", thisYear: true },
    { bookId: "b", title: "B", author: "Author", identity: "imported", thisYear: true },
    { bookId: "c", title: "C", author: "", identity: "ambiguous", thisYear: true },
    { bookId: "old", title: "Old", author: "Author", identity: "new", thisYear: false },
  ] };
  const tree = render();
  expect(tree.find((n) => n.type === "select")?.props.value).toBe("year");
  const inputs = tree.filter((n) => n.type === "input");
  expect(inputs).toHaveLength(4);
  expect(inputs.filter((n) => n.props.disabled)).toHaveLength(2);
  (inputs[0].props.onChange as (event: unknown) => void)({ target: { checked: true } });
  expect(hooks.values[2]).toEqual(["a"]);
});
it("does not bundle credentials, server modules or gateway into the browser", async () => {
  const result = await build({ entryPoints: ["components/library/WereadImport.tsx"], bundle: true, platform: "browser", format: "esm", write: false, metafile: true, logLevel: "silent" });
  expect(Object.keys(result.metafile!.inputs).some((file) => /better-sqlite3|lib\/weread\/(import|gateway)|settings\/credentials/.test(file))).toBe(false);
  expect(result.outputFiles[0].text).not.toContain("https://i.weread.qq.com/api/agent/gateway");
});
