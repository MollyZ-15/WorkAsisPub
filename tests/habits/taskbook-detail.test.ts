import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import HabitDetailPage from "@/app/(main)/habits/[name]/page";
import { useHabitDetail } from "@/lib/hooks/useHabitDetail";
vi.mock("next/navigation", () => ({ usePathname: () => "/",  useParams: () => ({ name: "read" }), useSearchParams: () => new URLSearchParams("returnTo=%2Ftaskbook%3Fscope%3Dgoal"), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/hooks/useHabitDetail", () => ({ useHabitDetail: vi.fn() }));
it("retains full statistics and the calendar, at full width with lifecycle in the edit dialog", () => {
  vi.mocked(useHabitDetail).mockReturnValue({ detail: { id: "h_read0001", name: "read", icon: "book", freq: "daily", promptForNote: true, archived: false, range: "month", history: [], strength: [], periods: [], yearPeriods: [], photos: [], stats: { currentStreak: 0, longestStreak: 0, rate: 0, strength: 0, yearCount: 0 } }, isLoading: false, error: undefined, check: vi.fn(), uncheck: vi.fn(), saveDefinition: vi.fn(), setArchived: vi.fn(), remove: vi.fn() });
  const html = renderToStaticMarkup(React.createElement(HabitDetailPage));
  expect(html).toMatch(/^<div class="w-full"/);
  expect(html).toContain("mx-auto w-full max-w-[360px]");
  expect(html).toContain('href="/taskbook?scope=goal"');
  for (const text of ["统计", "强度分", "最近打卡"]) expect(html).toContain(text);
  expect(html).toContain('aria-label="编辑习惯"');
  expect(html).not.toContain("更多");
  expect(html).toContain("今日打卡");
});
it("retains safe return when loading the definition fails", () => {
  vi.mocked(useHabitDetail).mockReturnValue({ detail: undefined, isLoading: false, error: new Error("Unavailable"), check: vi.fn(), uncheck: vi.fn(), saveDefinition: vi.fn(), setArchived: vi.fn(), remove: vi.fn() });
  expect(renderToStaticMarkup(React.createElement(HabitDetailPage))).toContain('href="/taskbook?scope=goal"');
});
it("keeps cached detail alongside a nonblocking revalidation error", () => {
  vi.mocked(useHabitDetail).mockReturnValue({ detail: { id: "h_read0001", name: "read", icon: "book", freq: "daily", promptForNote: true, archived: false, range: "month", history: [], strength: [], periods: [], yearPeriods: [], photos: [], stats: { currentStreak: 0, longestStreak: 0, rate: 0, strength: 0, yearCount: 0 } }, isLoading: true, error: new Error("Refresh unavailable"), check: vi.fn(), uncheck: vi.fn(), saveDefinition: vi.fn(), setArchived: vi.fn(), remove: vi.fn() });
  const html = renderToStaticMarkup(React.createElement(HabitDetailPage));
  expect(html).toContain("打卡日历");
  expect(html).toContain("Refresh unavailable");
  expect(html).toContain("重试加载");
});
