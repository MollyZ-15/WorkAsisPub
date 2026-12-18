import { beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import Link from "next/link";
import NoteCard from "@/components/dashboard/NoteCard";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, notes: "" }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: () => {},
  useRef: (initial: unknown) => ({ current: initial }),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [state.values[index], (value: unknown) => { state.values[index] = value; }];
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useRouter: () => ({ refresh: vi.fn() }) }));
const notes = "A long diary paragraph.\n\n".repeat(100);
vi.mock("swr", () => ({ default: () => ({
  data: { date: "2026-09-09", notes: state.notes },
}) }));

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function render() {
  state.cursor = 0;
  return elements(NoteCard({ today: "2026-09-09" }));
}

beforeEach(() => { state.values = []; state.cursor = 0; state.notes = notes; });

it("clips the preview to a maximum of 140px without truncating the diary source", () => {
  const nodes = render();
  const preview = nodes.find((node) => String(node.props.className).includes("max-h-[140px]"));
  expect(preview).toBeDefined();
  expect(preview?.props.className).toContain("overflow-hidden");
  expect(elements(preview).find((node) => node.type === ReviewMarkdown)?.props.content).toBe(notes);
  expect(elements(preview).some((node) => node.props["aria-hidden"] && String(node.props.className).includes("from-[var(--card)]"))).toBe(true);
});

it("links editing to the selected date's diary page instead of opening an inline editor", () => {
  const nodes = render();
  const editLink = (items: Node[]) => items.find((node) => node.type === Link && elements(node).some((child) =>
    Array.isArray(child.props.children) && child.props.children.includes(" 编辑小记")));
  expect(editLink(nodes)?.props.href).toBe("/timeline?date=2026-09-09&edit=1");
  const yesterday = elements(nodes[0].props.right).find((node) => node.props.children === "昨天")!;
  (yesterday.props.onClick as () => void)();
  expect(editLink(render())?.props.href).toBe("/timeline?date=2026-09-08&edit=1");
  expect(render().find((node) => node.type === ReviewMarkdown)?.props.diaryDate).toBe("2026-09-08");
});

it("shows the empty state when the day only holds automatic records", () => {
  state.notes = "### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  体重:: 53.4 kg\n  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba\n  <!-- workasis:created:2026-09-20T03:55:50.406Z -->";
  const nodes = render();
  expect(nodes.some((node) => node.type === ReviewMarkdown)).toBe(false);
  expect(nodes.some((node) => typeof node.props.children === "string" && node.props.children.includes("还没有小记"))).toBe(true);
});

it("still previews days holding the user's own writing next to automatic records", () => {
  state.notes = "今天很好\n\n### 自动记录\n\n- [[Personal/Goals/2026/我要运动|我要运动]]\n  ^wa-note-a15d1cda-214d-46bb-b3b1-708cd2b3cbba";
  expect(render().some((node) => node.type === ReviewMarkdown)).toBe(true);
});
