import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { VaultStore } from "@/lib/vault/store";
import { dailyRel } from "@/lib/vault/daily";
import { rebuildIndex, habitStats, habitHistory, habitStrengthSeries, habitPeriods } from "@/lib/stats/habits";
import { openDb } from "@/lib/stats/db";
import { upsertHabitDef } from "@/lib/habits/definitions";
import { applyFact } from "@/lib/vault/intake";

let dir: string;
let dbPath: string;
let store: VaultStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "vault-stats-"));
  dbPath = path.join(dir, "index.db");
  store = new VaultStore(dir);
  await mkdir(path.join(dir, "Daily"), { recursive: true });
  await store.updateText("Personal/habits.json", () => JSON.stringify({ habits: [
    { id: "h_sport001", name: "运动" }, { id: "h_read0001", name: "阅读" },
    { id: "h_medit001", name: "冥想" }, { id: "h_stret001", name: "拉伸" },
    { id: "h_paint001", name: "画画" }, { id: "h_check001", name: "体检" },
  ] }));
  await store.updateText("Personal/quantities.json", () => JSON.stringify({ quantities: [
    { id: "q_dista001", name: "distance" }, { id: "q_weigh001", name: "体重" },
  ] }));
});

afterEach(() => rm(dir, { recursive: true, force: true }));

/** 直接以 fixture 形式落盘一篇日记（绕过 DailyNotes，只依赖 frontmatter 格式）。 */
async function writeDay(
  date: string,
  frontmatter: {
    habits?: Record<string, boolean>;
    habit_notes?: Record<string, string>;
    quantities?: Record<string, number>;
  }
): Promise<void> {
  const lines: string[] = ["---"];
  if (frontmatter.habits) {
    lines.push("habits:");
    for (const [k, v] of Object.entries(frontmatter.habits)) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  if (frontmatter.habit_notes) {
    lines.push("habit_notes:");
    for (const [k, v] of Object.entries(frontmatter.habit_notes)) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  if (frontmatter.quantities) {
    lines.push("quantities:");
    for (const [k, v] of Object.entries(frontmatter.quantities)) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  lines.push("---", "", "## 生活小记", "");
  await store.updateText(dailyRel(date), () => lines.join("\n"));
}

async function writeHabitDefs(
  defs: Array<{ id: string; name: string; freq: { type: string; count: number } }>
): Promise<void> {
  await mkdir(path.join(dir, "Personal"), { recursive: true });
  await writeFile(
    path.join(dir, "Personal", "habits.json"),
    JSON.stringify({ habits: defs }),
    "utf8"
  );
}

/** 生成 [start, start+days-1] 的连续日期串。 */
function dateRange(start: string, days: number): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < days; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

describe("rebuildIndex", () => {
  it("ignores archived duplicates, noncanonical paths and malformed dates", async () => {
    await writeDay("2026-09-01", {
      habits: { h_sport001: true },
      quantities: { q_dista001: 5 },
    });
    const raw = await store.readFile(dailyRel("2026-09-01"));
    for (const file of [
      "Daily/archive/2026-09-01.md",
      "Daily/2026-09-01.md",
      "Daily/2026/08/2026-09-01.md",
      "Daily/2026/02/2026-02-30.md",
      "Daily/2026/13/2026-13-01.md",
      "Daily/2026/09/not-a-date.md",
    ]) {
      await store.updateText(file, () => raw);
    }
    await rebuildIndex(store, dbPath);
    await rebuildIndex(store, dbPath);
    const db = openDb(dbPath);
    try {
      expect(db.prepare("SELECT date, habit, done FROM habit_checks").all()).toEqual([
        { date: "2026-09-01", habit: "h_sport001", done: 1 },
      ]);
      expect(db.prepare("SELECT date, name, value FROM quantities").all()).toEqual([
        { date: "2026-09-01", name: "q_dista001", value: 5 },
      ]);
    } finally {
      db.close();
    }
  });

  it("把 habits / habit_notes / quantities 重建进 SQLite，且幂等", async () => {
    await writeDay("2026-09-01", {
      habits: { h_sport001: true, h_read0001: false },
      habit_notes: { h_sport001: "练背" },
      quantities: { q_weigh001: 70.5 },
    });
    await rebuildIndex(store, dbPath);

    const db = openDb(dbPath);
    const checks = db
      .prepare("SELECT date, habit, done, note FROM habit_checks ORDER BY habit")
      .all() as Array<{ date: string; habit: string; done: number; note: string | null }>;
    expect(checks).toEqual([
      { date: "2026-09-01", habit: "h_read0001", done: 0, note: null },
      { date: "2026-09-01", habit: "h_sport001", done: 1, note: "练背" },
    ]);
    const qty = db.prepare("SELECT date, name, value FROM quantities").all();
    expect(qty).toEqual([{ date: "2026-09-01", name: "q_weigh001", value: 70.5 }]);
    db.close();

    // 全量重建幂等：再跑一次结果一致
    await rebuildIndex(store, dbPath);
    const db2 = openDb(dbPath);
    expect(
      db2.prepare("SELECT COUNT(*) AS n FROM habit_checks").get()
    ).toEqual({ n: 2 });
    expect(db2.prepare("SELECT COUNT(*) AS n FROM quantities").get()).toEqual({
      n: 1,
    });
    db2.close();
  });
});

describe("habitStats — 每天型", () => {
  it("打卡率 = 完成天数 / 已过天数（month 范围）", async () => {
    // 9 月 1-10 日：8 天完成、2 天未完成
    for (const d of dateRange("2026-09-01", 10)) {
      await writeDay(d, { habits: { h_sport001: d !== "2026-09-03" && d !== "2026-09-07" } });
    }
    await rebuildIndex(store, dbPath);
    const stats = habitStats(dbPath, "h_sport001", "month", "2026-09-10");
    expect(stats.rate).toBeCloseTo(0.8, 10);
    expect(stats.yearCount).toBe(8);
  });

  it("连续天数从 today 向前计算；today 未打卡时从昨天起算", async () => {
    // 09-01..03 完成，09-04 断，09-05..09-10 完成（含今天）
    for (const d of dateRange("2026-09-01", 10)) {
      await writeDay(d, { habits: { h_sport001: d !== "2026-09-04" } });
    }
    // 阅读：09-05..09-09 完成，今天（09-10）还没打
    for (const d of dateRange("2026-09-05", 5)) {
      await store.updateFrontmatter(dailyRel(d), (data) => {
        data.habits = { ...(data.habits as object), h_read0001: true };
      });
    }
    await rebuildIndex(store, dbPath);

    const s1 = habitStats(dbPath, "h_sport001", "month", "2026-09-10");
    expect(s1.currentStreak).toBe(6);
    expect(s1.longestStreak).toBe(6);

    const s2 = habitStats(dbPath, "h_read0001", "month", "2026-09-10");
    expect(s2.currentStreak).toBe(5); // 今天未打，从昨天往前 5 天
    expect(s2.longestStreak).toBe(5);
  });

  it("强度分：连续全对逼近 1，断档缓降不归零", async () => {
    // 冥想：07-13 起连续 60 天全完成（today = 09-10）
    for (const d of dateRange("2026-07-13", 60)) {
      await writeDay(d, { habits: { h_medit001: true } });
    }
    // 拉伸：07-13 起 55 天完成后，最后 5 天断档
    const days = dateRange("2026-07-13", 60);
    for (const d of days) {
      const done = d < "2026-09-06";
      await store.updateFrontmatter(dailyRel(d), (data) => {
        data.habits = { ...(data.habits as object), h_stret001: done };
      });
    }
    await rebuildIndex(store, dbPath);

    const good = habitStats(dbPath, "h_medit001", "month", "2026-09-10");
    // m = 0.5^(1/13)，60 天全对 → 1 - m^60 ≈ 0.959
    expect(good.strength).toBeGreaterThan(0.9);
    expect(good.strength).toBeLessThan(1);

    const broken = habitStats(dbPath, "h_stret001", "month", "2026-09-10");
    expect(broken.strength).toBeLessThan(good.strength);
    expect(broken.strength).toBeGreaterThan(0.5); // 缓降，不归零
  });
});

describe("habitStats — 每周N次型", () => {
  it("streak 按连续达标周数计算（凑够次数即达标，不看具体哪天）", async () => {
    // today = 2026-09-10（周四）。周起算周一。
    // W1 08-10~08-16：3 次达标；W2 08-17~08-23：3 次达标；
    // W3 08-24~08-30：2 次不达标；W4 08-31~09-06：3 次达标；
    // 本周 W5 09-07~09-13：目前 1 次（周未结束，未达标不算断）
    const plan: Array<[string, boolean]> = [
      ["2026-08-10", true], ["2026-08-12", true], ["2026-08-14", true], // W1 达标
      ["2026-08-17", true], ["2026-08-19", true], ["2026-08-21", true], // W2 达标
      ["2026-08-24", true], ["2026-08-26", true],                       // W3 不达标
      ["2026-08-31", true], ["2026-09-02", true], ["2026-09-05", true], // W4 达标
      ["2026-09-08", true],                                             // 本周 1 次
    ];
    for (const [d, done] of plan) {
      await writeDay(d, { habits: { h_paint001: done } });
    }
    await writeHabitDefs([
      { id: "h_paint001", name: "画画", freq: { type: "weekly", count: 3 } },
    ]);
    await rebuildIndex(store, dbPath);

    const stats = habitStats(dbPath, "h_paint001", "month", "2026-09-10");
    expect(stats.currentStreak).toBe(1); // 仅 W4（本周未结束，宽限）
    expect(stats.longestStreak).toBe(2); // W1-W2
    expect(stats.yearCount).toBe(12);
    // month 范围（9 月）跨 2 周：W4 达标、本周未达标 → 1/2
    expect(stats.rate).toBeCloseTo(0.5, 10);
    // 频次型强度分按 freq = 3/7 衰减，仍为正
    expect(stats.strength).toBeGreaterThan(0);
    expect(stats.strength).toBeLessThan(1);
  });
});

describe("fixed due-day statistics", () => {
  it("rebuilds schedule changes and restores flexible monthly statistics", async () => {
    await writeDay("2026-08-02", { habits: { h_sport001: true } });
    await writeDay("2026-09-02", { habits: { h_sport001: true } });
    await upsertHabitDef(store, { id: "h_sport001", name: "运动", monthdays: [1] });
    await rebuildIndex(store, dbPath);
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-10")).toMatchObject({ rate: 0, currentStreak: 0 });
    await upsertHabitDef(store, { id: "h_sport001", name: "运动", freq: { type: "monthly", count: 1 } });
    await rebuildIndex(store, dbPath);
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-10")).toMatchObject({ rate: 1, currentStreak: 2, longestStreak: 2 });
    expect(habitPeriods(dbPath, "h_sport001", "2026-09-10").freqType).toBe("monthly");
  });

  it("skips off-days, grants only today's grace and breaks on a missed due day", async () => {
    await upsertHabitDef(store, { id: "h_sport001", name: "运动", weekdays: [0, 2, 4] });
    for (const date of ["2026-09-02", "2026-09-04", "2026-09-05", "2026-09-07", "2026-09-10"]) {
      await writeDay(date, { habits: { h_sport001: true } });
    }
    await rebuildIndex(store, dbPath);
    // yearCount 是锚点所在年的全年口径,不含锚点截断(含 09-10 那次共 5 次)
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-08")).toMatchObject({ currentStreak: 3, longestStreak: 3, rate: 1, yearCount: 5 });
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-09")).toMatchObject({ currentStreak: 3, rate: 3 / 4 });
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-10")).toMatchObject({ currentStreak: 0, longestStreak: 3, rate: 3 / 4, yearCount: 5 });
    expect(habitHistory(dbPath, "h_sport001")).toHaveLength(5);
    const series = habitStrengthSeries(dbPath, "h_sport001", "2026-09-10");
    expect(series.at(-1)!.score).toBeGreaterThan(series.at(-2)!.score);
    expect(series.at(-1)!.score).toBe(habitStats(dbPath, "h_sport001", "month", "2026-09-10").strength);
    expect(habitPeriods(dbPath, "h_sport001", "2026-09-10").periods).toEqual([]);
  });

  it("counts overlapping month-end dates once across months and ignores future checks", async () => {
    await upsertHabitDef(store, { id: "h_sport001", name: "运动", monthdays: [28, 29, 30, 31] });
    for (const date of ["2026-01-28", "2026-01-29", "2026-01-30", "2026-01-31", "2026-02-10", "2026-02-28", "2026-03-28"]) {
      await writeDay(date, { habits: { h_sport001: true } });
    }
    await rebuildIndex(store, dbPath);
    // yearCount 是锚点所在年的全年口径(7 次全部计入),rate/streak 仍锚到当日
    expect(habitStats(dbPath, "h_sport001", "month", "2026-02-27")).toMatchObject({ rate: 0, currentStreak: 4, yearCount: 7 });
    expect(habitStats(dbPath, "h_sport001", "month", "2026-02-28")).toMatchObject({ rate: 1, currentStreak: 5, longestStreak: 5, yearCount: 7 });
  });

  it("still automatically checks a quantity-linked habit on a non-due day", async () => {
    await upsertHabitDef(store, { id: "h_sport001", name: "运动", monthdays: [31], quantity: "q_dista001" });
    await applyFact(store, dbPath, { kind: "quantity", id: "q_dista001", date: "2026-09-10", mode: "add", value: 5, operationId: "off-day-quantity" });
    await rebuildIndex(store, dbPath);
    expect(habitStats(dbPath, "h_sport001", "month", "2026-09-10")).toMatchObject({ rate: 0, currentStreak: 0, yearCount: 1 });
    expect(habitHistory(dbPath, "h_sport001")).toMatchObject([{ date: "2026-09-10", done: true }]);
  });
});

describe("habitHistory", () => {
  it("返回升序的全部记录(含备注),无记录为空数组", async () => {
    await writeDay("2026-09-02", {
      habits: { h_sport001: true },
      habit_notes: { h_sport001: "练背" },
    });
    await writeDay("2026-09-01", { habits: { h_sport001: false } });
    await writeDay("2026-09-03", { habits: { h_sport001: true } });
    await rebuildIndex(store, dbPath);

    expect(habitHistory(dbPath, "h_sport001")).toEqual([
      { date: "2026-09-01", done: false, note: null },
      { date: "2026-09-02", done: true, note: "练背" },
      { date: "2026-09-03", done: true, note: null },
    ]);
    expect(habitHistory(dbPath, "不存在")).toEqual([]);
  });
});

describe("habitStrengthSeries", () => {
  it("逐日序列:全勤单调上升至末点;末点等于 habitStats.strength", async () => {
    for (const d of dateRange("2026-09-01", 10)) {
      await writeDay(d, { habits: { h_medit001: true } });
    }
    await rebuildIndex(store, dbPath);

    const series = habitStrengthSeries(dbPath, "h_medit001", "2026-09-10");
    expect(series).toHaveLength(10);
    expect(series[0].date).toBe("2026-09-01");
    for (let i = 1; i < series.length; i++) {
      expect(series[i].score).toBeGreaterThan(series[i - 1].score);
    }
    const stats = habitStats(dbPath, "h_medit001", "month", "2026-09-10");
    expect(series[series.length - 1].score).toBeCloseTo(stats.strength, 10);
  });

  it("断档段缓降但不归零,序列覆盖断档后的每一天", async () => {
    // 09-01..09-07 完成,09-08..09-10 断档
    for (const d of dateRange("2026-09-01", 7)) {
      await writeDay(d, { habits: { h_medit001: true } });
    }
    await rebuildIndex(store, dbPath);

    const series = habitStrengthSeries(dbPath, "h_medit001", "2026-09-10");
    expect(series).toHaveLength(10);
    const tail = series.slice(7); // 断档 3 天
    expect(tail[0].score).toBeLessThan(series[6].score);
    expect(tail[2].score).toBeLessThan(tail[0].score);
    expect(tail[2].score).toBeGreaterThan(0);
  });

  it("无记录返回空数组", () => {
    expect(habitStrengthSeries(dbPath, "h_medit001", "2026-09-10")).toEqual([]);
  });
});

describe("habitPeriods", () => {
  it("每周型:近 8 周各自次数/达标,含进行中的本周", async () => {
    // today = 2026-09-10(周四);本周(09-07 起)2 次,上周 3 次达标
    const plan = [
      "2026-08-31", "2026-09-02", "2026-09-05", // 上周 3 次达标
      "2026-09-08", "2026-09-09",               // 本周 2 次(目标 3,进行中)
    ];
    for (const d of plan) {
      await writeDay(d, { habits: { h_paint001: true } });
    }
    await writeHabitDefs([{ id: "h_paint001", name: "画画", freq: { type: "weekly", count: 3 } }]);
    await rebuildIndex(store, dbPath);

    const { freqType, target, periods } = habitPeriods(dbPath, "h_paint001", "2026-09-10");
    expect(freqType).toBe("weekly");
    expect(target).toBe(3);
    expect(periods).toHaveLength(8);
    const last = periods[periods.length - 1];
    expect(last).toMatchObject({
      start: "2026-09-07",
      count: 2,
      qualified: false,
      current: true,
    });
    const prev = periods[periods.length - 2];
    expect(prev).toMatchObject({
      start: "2026-08-31",
      count: 3,
      qualified: true,
      current: false,
    });
    // 更早的周无记录:0 次不达标
    expect(periods[0].count).toBe(0);
    expect(periods[0].qualified).toBe(false);
  });

  it("每月型:按月统计;今天之后的打卡不计入本月", async () => {
    await writeDay("2026-08-15", { habits: { h_check001: true } });
    await writeDay("2026-09-03", { habits: { h_check001: true } });
    await writeDay("2026-09-30", { habits: { h_check001: true } }); // 未来(today=09-10)
    await writeHabitDefs([{ id: "h_check001", name: "体检", freq: { type: "monthly", count: 1 } }]);
    await rebuildIndex(store, dbPath);

    const { periods } = habitPeriods(dbPath, "h_check001", "2026-09-10", 6);
    expect(periods).toHaveLength(6);
    const sep = periods[periods.length - 1];
    expect(sep.start).toBe("2026-09-01");
    expect(sep.count).toBe(1); // 09-30 在未来,不计
    const aug = periods[periods.length - 2];
    expect(aug.count).toBe(1);
    expect(aug.qualified).toBe(true);
  });

  it("每天型返回空 periods", async () => {
    await writeDay("2026-09-01", { habits: { h_sport001: true } });
    await rebuildIndex(store, dbPath);
    const { freqType, periods } = habitPeriods(dbPath, "h_sport001", "2026-09-10");
    expect(freqType).toBe("daily");
    expect(periods).toEqual([]);
  });
});
