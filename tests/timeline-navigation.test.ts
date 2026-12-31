import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import Timeline from "@/components/timeline/Timeline";
import DiaryArchive from "@/components/diary/DiaryArchive";
import ReviewEditor from "@/components/review/ReviewEditor";

vi.mock("next/navigation", () => ({ usePathname: () => "/timeline" }));
const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: () => {},
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values))
      state.values[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.values[index],
      (value: unknown) => {
        state.values[index] =
          typeof value === "function" ? value(state.values[index]) : value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = { current: initial };
    return state.values[index];
  },
}));
vi.mock("swr", () => ({
  default: (key: string) => ({
    data: {
      items:
        key === "/api/diary"
          ? [
              { date: "2026-09-10", excerpt: "Diary" },
              { date: "2026-09-09", excerpt: "加班到很晚" },
            ]
          : [
              { kind: "year", id: "2025", excerpt: "Annual" },
              { kind: "week", id: "2026-09-W2", excerpt: "Weekly" },
            ],
    },
  }),
}));
type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function render(initialId?: string) {
  state.cursor = 0;
  return elements(Timeline({ initialDate: "2026-09-10", initialId }));
}
function click(nodes: Node[], label: string) {
  const node = nodes.find(
    (node) => node.type === "button" && node.props.children === label,
  );
  expect(node).toBeDefined();
  (node!.props.onClick as () => void)();
}
function editor(nodes: Node[]) {
  return nodes.find(
    (node) => node.type === DiaryArchive || node.type === ReviewEditor,
  )!;
}
function bridge(nodes: Node[], allowed = true) {
  const value = {
    canLeave: vi.fn(() => allowed),
    isDirty: vi.fn(() => !allowed),
    startEdit: vi.fn(),
    busy: false,
  };
  (editor(nodes).props.control as { current: unknown }).current = value;
  return value;
}
beforeEach(() => {
  state.values = [];
  state.cursor = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 8, 10, 12));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("filters only the archive without asking or replacing the editor and retains archived dates", () => {
  const first = render();
  const guard = bridge(first, false);
  const key = editor(first).key;
  click(first, "复盘");
  expect(editor(render()).key).toBe(key);
  expect(editor(render()).type).toBe(DiaryArchive);
  expect(guard.canLeave).not.toHaveBeenCalled();
  click(render(), "日记");
  expect(render().some((node) => node.props.children === "加班到很晚")).toBe(
    true,
  );
  expect(render().some((node) => node.props.children === "Annual")).toBe(false);
});
it("guards cross-type shortcuts and reuses the current record for same-record edit intent", () => {
  const guard = bridge(render(), false);
  click(render(), "本周复盘");
  expect(editor(render()).type).toBe(DiaryArchive);
  click(render(), "＋ 日记");
  expect(guard.startEdit).toHaveBeenCalledTimes(1);
  expect(guard.canLeave).toHaveBeenCalledTimes(1);
  guard.canLeave.mockReturnValue(true);
  click(render(), "本周复盘");
  expect(editor(render()).props).toMatchObject({
    initialId: "2026-09-W2",
    initialEdit: true,
  });
});
it("keeps a historical fragment accessible and navigates to the full cross-month week", () => {
  const nodes = render("2026-09-W1");
  bridge(nodes);
  expect(editor(nodes).props.initialId).toBe("2026-09-W1");
  click(nodes, "查看完整周复盘");
  expect(editor(render()).props.initialId).toBe("2026-W36");
  (render().find((node) => node.props["aria-label"] === "上一期")!.props.onClick as () => void)();
  expect(editor(render()).props.initialId).toBe("2026-08-W5");
  (render().find((node) => node.props["aria-label"] === "下一期")!.props.onClick as () => void)();
  expect(editor(render()).props.initialId).toBe("2026-W36");
});
it("blocks navigation while the real editor reports an upload or write", () => {
  const nodes = render();
  const guard = bridge(nodes);
  guard.busy = true;
  click(nodes, "本周复盘");
  expect(editor(render()).type).toBe(DiaryArchive);
  expect(guard.canLeave).not.toHaveBeenCalled();
});
