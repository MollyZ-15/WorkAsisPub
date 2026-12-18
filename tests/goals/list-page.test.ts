import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GoalsPage from "@/app/(main)/goals/page";
import GoalCard from "@/components/goals/GoalCard";
import { useGoals, type GoalItem } from "@/lib/hooks/useGoals";

vi.mock("@/lib/hooks/useGoals", () => ({ useGoals: vi.fn() }));
const nav = vi.hoisted(() => ({ pathname: "/goals" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

function goal(title: string, patch: Partial<GoalItem> = {}): GoalItem {
  return {
    title, rel: `Personal/Goals/2026/${title}.md`, year: 2026,
    status: "active", category: "学习", metric: { source: "library", target: 10 },
    progress: { value: 1.2, current: 12, target: 10 }, ...patch,
  };
}

function renderCard(item: GoalItem) {
  return renderToStaticMarkup(React.createElement(GoalCard, { goal: item, onEdit: vi.fn() })).replace(/<!-- -->/g, "");
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = "/goals";
  vi.mocked(useGoals).mockReturnValue({ goals: [], error: undefined, isLoading: false, save: vi.fn(), setCategory: vi.fn(), refresh: vi.fn() });
});

describe("goal overview rows", () => {
  it("opens the exact goal in taskbook while keeping edit outside the link", () => {
    const html = renderCard(goal("11"));
    expect(html).toContain('href="/taskbook?goal=Personal%2FGoals%2F2026%2F11.md"');
    expect(html).toContain("2026");
    expect(html).toContain('aria-label="编辑「11」"');
    expect(html.indexOf("</a>")).toBeLessThan(html.indexOf("<button"));
  });

  it("shows actual overachievement with units but caps the accessible bar", () => {
    const html = renderCard(goal("读书"));
    expect(html).toContain("12/10 本");
    expect(html).toContain("120%");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain("width:100%");
  });

  it("shows only cumulative progress for direction goals", () => {
    const html = renderCard(goal("阅读方向", { mode: "direction" }));
    expect(html).toContain("方向型");
    expect(html).toContain("累计 12 本");
    expect(html).not.toContain("progressbar");
    expect(html).not.toContain("120%");
  });

  it("identifies completed goals and keeps rewards visible", () => {
    const html = renderCard(goal("读书", { status: "done", reward: "去旅行" }));
    expect(html).toContain("已完成");
    expect(html).toContain("去旅行");
  });

  it.each(["metric", "direction"] as const)("preserves fractional quantity progress in %s mode", (mode) => {
    const html = renderCard(goal("数量目标", { mode, metric: { source: "quantity:q_read0001", target: 0.008 }, progress: { value: 0.5, current: 0.004, target: 0.008 } }));
    expect(html).toContain(mode === "direction" ? "累计 0.004" : "0.004/0.008");
  });
});

describe("goals overview page", () => {
  it.each(["/goals", "/work/goals"])("provides a same-mode taskbook return link for direct entry to %s", (pathname) => {
    nav.pathname = pathname;
    const html = renderToStaticMarkup(React.createElement(GoalsPage));
    expect(html).toContain('href="' + pathname.replace(/goals$/, "taskbook") + '"');
    expect(html).toContain("返回任务书");
  });

  it("summarizes statuses and orders active goals before completed goals within a category", () => {
    vi.mocked(useGoals).mockReturnValue({ goals: [
      goal("完成目标", { status: "done", priority: 3 }),
      goal("普通目标"), goal("优先目标", { priority: 2 }),
      goal("归档目标", { status: "archived" }),
    ], error: undefined, isLoading: false, save: vi.fn(), setCategory: vi.fn(), refresh: vi.fn() });
    const html = renderToStaticMarkup(React.createElement(GoalsPage)).replace(/<!-- -->/g, "");
    expect(html).toContain("全部目标");
    expect(html).toContain("进行中 2");
    expect(html).toContain("已完成 1");
    expect(html.indexOf("优先目标")).toBeLessThan(html.indexOf("普通目标"));
    expect(html.indexOf("普通目标")).toBeLessThan(html.indexOf("完成目标"));
    expect(html).toContain('href="/goals/%E5%BD%92%E6%A1%A3%E7%9B%AE%E6%A0%87?year=2026"');
    expect(html).toContain("已归档 (1)");
  });

  it("keeps archive access when there are no tracked goals", () => {
    vi.mocked(useGoals).mockReturnValue({ goals: [goal("旧目标", { status: "archived" })], error: undefined, isLoading: false, save: vi.fn(), setCategory: vi.fn(), refresh: vi.fn() });
    const html = renderToStaticMarkup(React.createElement(GoalsPage));
    expect(html).toContain("新建目标");
    expect(html).toContain("旧目标");
    expect(html).toContain("<details");
  });
});
