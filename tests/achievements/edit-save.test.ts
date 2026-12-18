import { afterEach, beforeEach, expect, it, vi } from "vitest";
import React, { type ReactElement } from "react";
import { mutate } from "swr";
import { cache } from "swr/_internal";
import AchievementDetailDialog from "@/components/achievements/AchievementDetailDialog";
import type { WallItem } from "@/lib/hooks/useAchievements";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: () => {},
  useId: () => "achievement-editor",
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [
      state.values[index],
      (value: unknown) => {
        state.values[index] = value;
      },
    ];
  },
}));
vi.mock("swr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("swr")>();
  return {
    ...actual,
    default: () => ({}),
    useSWRConfig: () => ({ mutate: actual.mutate }),
  };
});

type Node = ReactElement<Record<string, unknown>>;
function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
const item: WallItem = {
  kind: "achievement",
  rel: "Personal/Achievements/example.md",
  title: "Original",
  note: "",
  body: "",
  date: "2026-09-10",
  type: "manual",
  domain: "life",
  image: { mode: "text", color: "purple", title: "Original", text: "" },
};
const onClose = vi.fn();
function render() {
  state.cursor = 0;
  return elements(
    AchievementDetailDialog({ item, tint: "purple", onClose }),
  );
}
async function click(label: string) {
  const button = render().find(
    (node) =>
      node.type === "button" &&
      React.Children.toArray(node.props.children as React.ReactNode).includes(
        label,
      ),
  );
  expect(button).toBeDefined();
  await (button!.props.onClick as () => void | Promise<void>)();
}

beforeEach(() => {
  state.values = [];
  state.cursor = 0;
  onClose.mockClear();
  vi.stubGlobal("React", React);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of cache.keys()) cache.delete(key);
});

it("saves edits with a populated color preview cache and updates all achievement lists", async () => {
  const previewKey = "/api/achievements?preview=true";
  await mutate(previewKey, { nextColor: "pink" }, false);
  const previewState = { ...cache.get(previewKey), _k: previewKey };
  cache.set(previewKey, previewState);
  const listKeys = [
    "/api/achievements",
    "/api/achievements?latest=12",
    "/api/achievements?type=manual",
  ];
  const other = { ...item, rel: "Personal/Achievements/other.md" };
  for (const key of listKeys) {
    await mutate(key, { items: [item, other] }, false);
    // SWR records the original key when a hook mounts; filtered mutations use it.
    const listState = { ...cache.get(key), _k: key };
    cache.set(key, listState);
  }
  const achievement = { ...item, title: "Edited" };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ achievement })),
  );

  await click("编辑成就");
  const input = render().find((node) => node.type === "input")!;
  (input.props.onChange as (event: unknown) => void)({
    target: { value: "Edited" },
  });
  await click("保存成就");

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(render().filter((node) => node.props.role === "alert")).toEqual([]);
  expect(render().some((node) => node.type === "input")).toBe(false);
  expect(cache.get(previewKey)?.data).toEqual({ nextColor: "pink" });
  for (const key of listKeys) {
    expect(cache.get(key)?.data).toEqual({ items: [achievement, other] });
  }
});
