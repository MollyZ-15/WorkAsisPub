import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import GalleryPage from "@/app/(main)/gallery/page";

const state = vi.hoisted(() => ({
  habit: "h_12345678",
  habits: [] as { id: string; name: string }[],
  photos: [] as { date: string; path: string; url: string; habit?: string; habitName?: string }[],
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",  useSearchParams: () => new URLSearchParams({ habit: state.habit }),
}));
vi.mock("@/lib/hooks/useHabits", () => ({ useHabits: () => ({ habits: state.habits }) }));
vi.mock("swr", () => ({ default: () => ({ data: { photos: state.photos }, isLoading: false }) }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => actual.useState(initial instanceof Set ? new Set(["photo.png"]) : initial),
  };
});

beforeEach(() => {
  state.habit = "h_12345678";
  state.habits = [];
  state.photos = [{ date: "2026-09-01", path: "photo.png", url: "/photo.png", habit: state.habit, habitName: "Drawing" }];
});

it("renders the resolved photo name in caption and tooltip, not its ID", () => {
  const html = renderToStaticMarkup(createElement(GalleryPage));
  expect(html).toContain('title="2026-09-01 · Drawing"');
  expect(html).toContain("09-01 · Drawing</span>");
  expect(html).not.toContain("h_12345678");
});

it.each(["habits", "photos"])("resolves the selected ID title from %s", (source) => {
  if (source === "habits") {
    state.habits = [{ id: state.habit, name: "Drawing" }];
    state.photos[0].habitName = undefined;
  }
  const html = renderToStaticMarkup(createElement(GalleryPage));
  expect(html).toMatch(/placeholder="\d{4}-Drawing作品集"/);
});

it.each([
  ["h_12345678", "未知习惯"],
  ["Old drawing", "Old drawing"],
  ["h_short", "h_short"],
])("uses a human fallback only for unresolved habit IDs (%s)", (habit, label) => {
  state.habit = habit;
  state.photos[0].habit = habit;
  state.photos[0].habitName = habit;
  const html = renderToStaticMarkup(createElement(GalleryPage));
  expect(html).toContain(`title="2026-09-01 · ${label}"`);
  expect(html).toContain(`-${label}作品集"`);
});
