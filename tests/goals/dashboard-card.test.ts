import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import GoalsCard from "@/components/dashboard/GoalsCard";
import { listGoalsWithProgress, type GoalWithProgress } from "@/lib/goals/progress";
import type { Goal } from "@/lib/goals/goals";
import type { VaultStore } from "@/lib/vault/store";

vi.mock("@/lib/goals/progress", () => ({ listGoalsWithProgress: vi.fn() }));

const STORE = null as unknown as VaultStore;
const TODAY = "2026-09-15"; // 年时间进度 257/364 ≈ 71%

function g(partial: Partial<Goal> & { title: string }, progress: GoalWithProgress["progress"]): GoalWithProgress {
  return {
    goal: {
      rel: `Personal/Goals/2026/${partial.title}.md`,
      year: 2026,
      status: "active",
      body: "",
      ...partial,
    },
    progress,
  };
}

async function render(items: GoalWithProgress[]): Promise<string> {
  vi.mocked(listGoalsWithProgress).mockResolvedValue(items);
  const el = await GoalsCard({ store: STORE, db: ":memory:", today: TODAY, year: 2026 });
  return renderToStaticMarkup(el).replace(/<!-- -->/g, "");
}

// 健身 40% vs 时间 71% → 落后 31pp;读书 75% vs 71% → 差 4pp,阈值内无徽章
// 整体 (0.4+0.75)/2 = 57.5% → 58%,落后 13pp;落后计数 1
const FIXTURE = [
  g({ title: "健身打卡", category: "健康", priority: 3, reward: "换新跑鞋",
      metric: { source: "habit:h_fit00001", target: 30 } },
    { value: 0.4, current: 12, target: 30 }),
  g({ title: "读 12 本书", category: "学习", priority: 1,
      metric: { source: "library", target: 12 } },
    { value: 0.75, current: 9, target: 12 }),
  g({ title: "旧目标", status: "done" },
    { value: 1, current: 1, target: 1 }),
];

describe("GoalsCard 汇总头部", () => {
  it("renders compact summary bar with overall pct, time pct, badge and counts", async () => {
    const html = await render(FIXTURE);
    expect(html).toContain('href="/goals?returnTo=%2F"');
    expect(html).toContain("查看全部");
    expect(html).toContain("58%");
    expect(html).toContain("时间 71%");
    expect(html).toContain("落后 13pp");
    expect(html).toContain("进行中 2 · 已完成 1 · 落后 1");
    expect(html).toContain("left:71%"); // 时间线刻度
  });

  it("excludes direction-mode goals from the overall mean", async () => {
    const html = await render([
      ...FIXTURE,
      g({ title: "坚持写作", mode: "direction",
          metric: { source: "habit:h_fit00001" } },
        { value: 0, current: 24, target: 0 }),
    ]);
    expect(html).toContain("58%"); // 不被 direction 的 0 拉低成 38%
    expect(html).toContain("落后 1"); // direction 不计入落后数
  });

  it("keeps the empty state when no active goals", async () => {
    const html = await render([]);
    expect(html).toContain("目标页");
    expect(html).not.toContain("时间 71%");
  });
});

describe("GoalsCard 目标行", () => {
  it("has an always accessible sibling edit button outside each navigation link", async () => {
    const html = await render(FIXTURE);
    expect(html).toContain('aria-label="编辑目标 健身打卡"');
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<button/);
  });
  it("assigns light blue to the first category in the rotation", async () => {
    const html = await render([
      g({ title: "Family", category: "人际关系" }, { value: 0, current: 0, target: 0 }),
    ]);
    expect(html).toContain('title="人际关系" style="color:#28456C;background:#D3E5FF"');
  });

  it("uses soft category colors without changing saved icon colors", async () => {
    const html = await render([
      g({ title: "Travel", category: "Life", iconTint: "#123456:#abcdef" }, { value: 0, current: 0, target: 0 }),
    ]);
    expect(html).toMatch(/title="Life" style="color:#28456C;background:#D3E5FF">Life<\/span>/);
    expect(html).toContain('truncate rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-normal');
    expect(html).not.toContain('style="background:#DBB6A0"');
    expect(html).not.toContain("color:#89604D;background:#F8E9DF");
    expect(html).toContain("background:#123456;color:#abcdef");
  });

  it("defaults to descending priority, preserving server order for ties and missing priorities last", async () => {
    const progress = { value: 0, current: 0, target: 0 };
    const html = await render([
      g({ title: "Missing", category: "A" }, progress),
      g({ title: "Low", category: "A", priority: 1 }, progress),
      g({ title: "HighB", category: "B", priority: 3 }, progress),
      g({ title: "HighA", category: "A", priority: 3 }, progress),
    ]);
    const titles = [...html.matchAll(/href="\/taskbook\?goal=([^"]+)"/g)]
      .map((match) => decodeURIComponent(match[1]).split("/").pop());
    expect(titles).toEqual(["HighA.md", "HighB.md", "Low.md", "Missing.md"]);
    expect(html).toMatch(/<button[^>]*aria-label="优先级[^\"]*降序/);
  });

  it.each([
    ["11", 2026, "Personal/Goals/2026/11.md", "Personal%2FGoals%2F2026%2F11.md"],
    ["11", 2025, "Personal/Goals/2025/11.md", "Personal%2FGoals%2F2025%2F11.md"],
    ["读书 & 写作", 2026, "Personal/Goals/2026/读书 & 写作.md", "Personal%2FGoals%2F2026%2F%E8%AF%BB%E4%B9%A6%20%26%20%E5%86%99%E4%BD%9C.md"],
  ])("links %s (%i) to its taskbook goal", async (title, year, rel, encodedRel) => {
    const html = await render([
      g({ title, year, rel }, { value: 0, current: 0, target: 0 }),
    ]);
    expect(html).toContain(`href="/taskbook?goal=${encodedRel}"`);
    expect(html).not.toContain('href="/goals/');
  });

  it("shows current/target with unit, real pct and pace badge", async () => {
    const html = await render(FIXTURE);
    expect(html).toContain("12/30 次");
    expect(html).toContain("40%");
    expect(html).toContain("🐢 落后 31pp"); // 健身 40% vs 时间 71%
    expect(html).toContain("9/12 本");
    expect(html).not.toContain("领先"); // 读书差 4pp,阈值内无徽章;整体也是落后
    // 表格式:表头 + 分类标签列
    expect(html).toContain("完成度");
    expect(html).toContain("状态");
    expect(html).toContain("健康");
  });

  it("renders reward as a gold chip and priority stars in a gold pill", async () => {
    const html = await render(FIXTURE);
    expect(html).toContain("🎁 换新跑鞋");
    expect(html).toContain("#FFF6DC"); // 星星淡金胶囊
  });

  it("renders direction goals as cumulative-only rows without bar or pct", async () => {
    const html = await render([
      g({ title: "坚持写作", mode: "direction",
          metric: { source: "habit:h_fit00001" } },
        { value: 0, current: 24, target: 0 }),
    ]);
    expect(html).toContain("方向型 · 累计中");
    expect(html).toContain("24 次");
    expect(html).not.toContain("24/"); // 无 current/target 形式
    // direction 行无进度条;头部为纯文字摘要也没有条 → 整页无 track
    expect(html.match(/progress-track/g)).toBeNull();
  });

  it("shows real pct over 100% with the bar capped", async () => {
    const html = await render([
      g({ title: "存钱 5w", category: "财务",
          metric: { source: "manual", target: 100 } },
        { value: 1.08, current: 108, target: 100 }),
    ]);
    expect(html).toContain("108%");
    expect(html).toContain("width:100%");
    expect(html).toContain("🚀 领先"); // 108% vs 时间 71%
  });

  it("forces an ahead badge for over-achievers even after the period ends", async () => {
    // 周期已结束(时间进度 100%),capped diff=0 本无徽章;spec:超额徽章必为超前
    const html = await render([
      g({ title: "上半年冲刺", start: "2026-01-01", end: "2026-06-30",
          metric: { source: "manual", target: 100 } },
        { value: 1.08, current: 108, target: 100 }),
    ]);
    expect(html).toContain("领先 8pp"); // pp 至少反映超额幅度(108-100)
  });

  it("renders the time tick only on rows with a metric", async () => {
    const withMetric = await render([
      g({ title: "有来源", metric: { source: "manual", target: 100 } },
        { value: 0.4, current: 40, target: 100 }),
    ]);
    // 头部是纯文字(无刻度),只有行内 1 条
    expect(withMetric.match(/h-\[10px\] w-\[2px\]/g)).toHaveLength(1);

    const noMetric = await render([
      g({ title: "无来源" }, { value: 0, current: 0, target: 0 }),
    ]);
    expect(noMetric.match(/h-\[10px\] w-\[2px\]/g)).toBeNull();
  });

  it("rounds row pct like the header (exact .5 rounds up)", async () => {
    const html = await render([
      g({ title: "半值" }, { value: 0.575, current: 0, target: 0 }),
    ]);
    expect(html).toContain("58%");
    expect(html).not.toContain("57%");
  });
});
