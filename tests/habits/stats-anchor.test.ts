import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { rebuildIndex } from "@/lib/stats/habits";
import { writeDailyFact } from "@/lib/vault/records";
import { habitDetailView, statsAnchorForRange } from "@/lib/habits/detail";
import StatsPanel from "@/components/habits/detail/StatsPanel";
import type { HabitStats } from "@/lib/stats/habits";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "habit-anchor-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it("stats follow the anchor month while today fields stay on the real today", async () => {
  const store = new VaultStore(dir);
  const db = path.join(dir, "index.db");
  await store.updateText("Personal/habits.json", () =>
    JSON.stringify({ habits: [{ id: "h_read0001", name: "read" }] }),
  );
  await writeDailyFact(store, { date: "2026-08-01", operationId: "a", fact: { kind: "habit", name: "h_read0001", done: true } });
  await writeDailyFact(store, { date: "2026-09-01", operationId: "b", fact: { kind: "habit", name: "h_read0001", done: true } });
  await rebuildIndex(store, db);

  const anchored = await habitDetailView(store, db, "h_read0001", "month", "2026-09-10", "2026-08-31");
  // 统计锚在 8 月末:率=1/31;当年累计看整年,不受锚点截断
  expect(anchored?.stats.rate).toBeCloseTo(1 / 31);
  expect(anchored?.stats.yearCount).toBe(2);
  // 但「今天」相关字段不受锚点影响
  expect(anchored?.today).toBe("2026-09-10");

  const unanchored = await habitDetailView(store, db, "h_read0001", "month", "2026-09-10");
  expect(unanchored?.stats.rate).toBeCloseTo(1 / 10);
  expect(unanchored?.stats.yearCount).toBe(2);
});

it("yearPeriods cover the display year and follow anchor/archive rules", async () => {
  const store = new VaultStore(dir);
  const db = path.join(dir, "index.db");
  await store.updateText("Personal/habits.json", () =>
    JSON.stringify({ habits: [
      { id: "h_run00001", name: "run", freq: { type: "weekly", count: 2 }, archived: true },
      { id: "h_read0001", name: "read" },
    ] }),
  );
  // 归档习惯:2025 年 W1(周一 2024-12-30 起)打 2 次达标;2026 无记录
  await writeDailyFact(store, { date: "2024-12-30", operationId: "a", fact: { kind: "habit", name: "h_run00001", done: true } });
  await writeDailyFact(store, { date: "2025-01-02", operationId: "b", fact: { kind: "habit", name: "h_run00001", done: true } });
  await rebuildIndex(store, db);

  // 归档无 anchor → 显示年=最后记录年 2025,该周 qualified
  const archived = await habitDetailView(store, db, "h_run00001", "month", "2026-12-02");
  const w1 = archived?.yearPeriods.find(p => p.start === "2024-12-30");
  expect(w1?.qualified).toBe(true);
  expect(archived?.yearPeriods.some(p => p.start.startsWith("2026-"))).toBe(false);

  // 有 anchor → 显示年=anchor 年
  const anchored = await habitDetailView(store, db, "h_run00001", "month", "2026-12-02", "2026-06-30");
  expect(anchored?.yearPeriods[0]?.start).toBe("2025-12-29");
  expect(anchored?.yearPeriods.at(-1)?.start).toBe("2026-12-28");

  // 每天型 → 空数组
  const daily = await habitDetailView(store, db, "h_read0001", "month", "2026-12-02");
  expect(daily?.yearPeriods).toEqual([]);
});

it("resolves the anchor to the end of the range period, capped at today", () => {
  const today = "2026-12-02";
  // 已结束的周期锚到周期末:月→月末,季→季末,年→年末
  expect(statsAnchorForRange("month", "2026-05", today)).toBe("2026-05-31");
  expect(statsAnchorForRange("quarter", "2026-05", today)).toBe("2026-06-30");
  expect(statsAnchorForRange("year", "2025-05", today)).toBe("2025-12-31");
  // 未结束的周期锚到今天
  expect(statsAnchorForRange("month", "2026-12", today)).toBe(today);
  expect(statsAnchorForRange("quarter", "2026-11", today)).toBe(today); // Q4 未结束
  expect(statsAnchorForRange("year", "2026-05", today)).toBe(today); // 当年未结束
});

const STATS: HabitStats = { rate: 0.13, currentStreak: 3, longestStreak: 5, yearCount: 20, strength: 0.5 };

it("stats tiles relabel to the anchored past month", () => {
  const past = new Date();
  past.setMonth(past.getMonth() - 3);
  const anchor = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, "0")}`;
  const sameYear = past.getFullYear() === new Date().getFullYear();
  const monthLabel = sameYear
    ? `${past.getMonth() + 1}月`
    : `${past.getFullYear()}年${past.getMonth() + 1}月`;
  const html = renderToStaticMarkup(
    React.createElement(StatsPanel, {
      freq: 3,
      range: "month",
      stats: STATS,
      anchor,
      onRangeChange: () => {},
    }),
  );
  expect(html).toContain(`${monthLabel}周达标率`);
  expect(html).toContain("当时连续");
  expect(html).toContain("当年累计");
  expect(html).not.toContain("本月");
  expect(html).not.toContain("连续达标");
});

it("stats tiles keep current labels when the anchor is the current month", () => {
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const html = renderToStaticMarkup(
    React.createElement(StatsPanel, {
      freq: "daily",
      range: "month",
      stats: STATS,
      anchor: current,
      onRangeChange: () => {},
    }),
  );
  expect(html).toContain("本月打卡率");
  expect(html).toContain("当前连续");
  expect(html).toContain("本年累计");
});
