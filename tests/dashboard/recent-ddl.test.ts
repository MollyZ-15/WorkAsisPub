import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import RecentDDLCard from "@/components/dashboard/RecentDDLCard";
import type { TaskPlan } from "@/lib/taskbook/types";
const state = vi.hoisted(() => ({ plans: [] as TaskPlan[], hidden: [] as string[], appleEvents: [] as string[], isLoading: false, error: undefined as Error | undefined }));
vi.mock("@/lib/hooks/useTaskbook", () => ({ useTaskbook: () => ({ data: { document: { plans: state.plans }, appleEvents: state.appleEvents }, isLoading: state.isLoading, error: state.error, mutate: vi.fn() }) }));
vi.mock("@/lib/hooks/useGoals", () => ({ useGoalOptions: () => [] }));
vi.mock("swr", () => ({ default: () => ({ data: { hidden: state.hidden }, mutate: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
beforeEach(() => { state.plans = []; state.hidden = []; state.appleEvents = []; state.isLoading = false; state.error = undefined; });
// 默认到期日是明天:今天到期的条目由「今日计划」负责,近期 DDL 不再重复显示。
const plan = (id: string, due = "2026-09-16"): TaskPlan => ({ id, title: id, ddl: true, goal: null, parentId: null, notes: "", state: "todo", schedule: { precision: "day", start: due, end: due } });
const render = () => renderToStaticMarkup(React.createElement(RecentDDLCard, { date: "2026-09-15" }));
it.each([false, true])("keeps an accessible add action even when empty or loading (%s)", (loading) => {
  state.isLoading = loading;
  const button = render().match(/<button[^>]*aria-label="添加DDL"[^>]*>/)?.[0];
  expect(button).toBeDefined();
  expect(button).toContain('title="添加DDL"');
  expect(button?.includes('disabled=""')).toBe(loading);
});
it("keeps an empty reminder section discoverable", () => {
  expect(render()).toContain("近期 DDL");
  expect(render()).toContain("加入DDL");
  expect(render()).toContain("日历");
});
it("shows loading rather than empty guidance while fetching", () => {
  state.isLoading = true;
  expect(render()).toContain("加载中");
  expect(render()).not.toContain("加入DDL");
});
it("shows a distinct load error rather than empty guidance", () => {
  state.error = new Error("offline");
  expect(render()).toContain('role="alert"');
  expect(render()).not.toContain("加入DDL");
});
it("shows at most three and an explicit remaining count", () => {
  state.plans = Array.from({ length: 7 }, (_, i) => plan(`item-${i}`));
  const html = render();
  expect((html.match(/<li /g) ?? []).length).toBe(3);
  expect(html).toContain("还有 4 项");
  expect(html).not.toContain("item-6");
});
it("calendar reminders have hide only, while local tasks can edit and complete", () => {
  state.plans = [plan("calendar"), plan("local")]; state.appleEvents = ["calendar"];
  const html = render();
  expect(html).toContain('aria-label="隐藏 calendar 提醒"');
  expect(html).not.toContain('aria-label="完成 calendar"');
  expect(html).not.toContain('aria-label="编辑 calendar"');
  expect(html).toContain('aria-label="完成 local"');
  expect(html).toContain('aria-label="编辑 local"');
  expect(html).toContain("日程");
});
it("leaves today's items to the today card so the two sides never repeat", () => {
  state.plans = [plan("due-today", "2026-09-15"), plan("due-tomorrow")];
  const html = render();
  expect(html).not.toContain("due-today");
  expect(html).toContain("due-tomorrow");
});

it("still explains itself when only today's items exist", () => {
  state.plans = [plan("due-today", "2026-09-15")];
  const html = render();
  expect(html).toContain("暂无近期 DDL");
  expect(html).toContain("今天到期的在「今日计划」");
  expect(html).not.toContain("due-today");
});

it("keeps restore access when all calendar items are hidden", () => {
  state.plans = [plan("calendar")]; state.appleEvents = ["calendar"]; state.hidden = ["calendar"];
  expect(render()).toContain("已隐藏 1 项");
  expect(render()).toContain("查看全部");
});
