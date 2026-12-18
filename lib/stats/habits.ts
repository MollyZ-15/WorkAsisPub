import { existsSync } from "node:fs";
import dayjs, { type Dayjs } from "dayjs";
import { VaultStore } from "../vault/store";
import { readDailyFrontmatter, type DailyFrontmatterSnapshot } from "../vault/daily-snapshot";
import { openDb } from "./db";
import { projectDay } from "./fact-index";
import { dueOn, parseHabitFrequency, type HabitSchedule } from "../habits/frequency";
import { readHabitDefs } from "../habits/definitions";
import { readQuantityDefs } from "../quantities/definitions";

export type HabitStats = {
  rate: number;
  currentStreak: number;
  longestStreak: number;
  yearCount: number;
  strength: number;
};

type FreqType = "daily" | "weekly" | "monthly";
export type StatsRange = "month" | "quarter" | "year";

interface HabitDef extends HabitSchedule {
  freqType: FreqType;
  freqCount: number;
}

const DEFAULT_DEF: HabitDef = { freqType: "daily", freqCount: 1 };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}


/**
 * 全量重建 SQLite 索引（幂等）：递归扫描 vault 的 Daily 目录中的日记，
 * 把 frontmatter 的 habits / habit_notes / quantities 写入
 * habit_checks / quantities 表，events[] 按 id 去重写入 events 表
 * （同一 id 多篇日记时保留日记日期 == start 的那条，其余视为移动残留）；
 * 并把 Personal/habits.json 的习惯定义（频次）写入 habits 表。
 * frontmatter 解析失败的文件跳过。
 */
export async function rebuildIndex(
  store: VaultStore,
  dbPath: string,
  switchToken?: string,
  snapshot?: DailyFrontmatterSnapshot,
): Promise<void> {
  const days = (snapshot ?? await readDailyFrontmatter(store))
    .filter(day => "data" in day)
    .sort((a, b) => a.date.localeCompare(b.date));
  const habitDefs = await readHabitDefs(store);
  const habitIds = new Set(habitDefs.map(def => def.id));
  const quantityIds = new Set((await readQuantityDefs(store)).map(def => def.id));
  const defs: Array<[string, FreqType, number]> = [];

  // 习惯定义（频次）来自 Personal/habits.json（Task 6 的写入方）
  const defsRaw = await store.readFile("Personal/habits.json");
  if (defsRaw.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(defsRaw);
      const list = isRecord(parsed) && Array.isArray(parsed.habits)
        ? parsed.habits
        : Array.isArray(parsed)
          ? parsed
          : [];
      for (const item of list) {
        if (isRecord(item) && typeof item.id === "string" && habitIds.has(item.id)) {
          const def = parseHabitFrequency(item.freq, "tolerant");
          defs.push([item.id, def.freqType, def.freqCount]);
        }
      }
    } catch {
      // habits.json 损坏：按全部每天型处理，不阻塞索引
    }
  }

  await store.withWriteLease(async () => {
  const db = openDb(dbPath);
  try {
    const insertHabit = db.prepare(
      "INSERT INTO habits (name, freq_type, freq_count) VALUES (?, ?, ?)"
    );
    const insertSchedule = db.prepare("INSERT INTO habit_schedules (habit, weekdays, monthdays) VALUES (?, ?, ?)");
    db.transaction(() => {
      db.exec("DELETE FROM habit_schedules");
      db.exec("DELETE FROM habit_checks; DELETE FROM quantities; DELETE FROM habits; DELETE FROM events; DELETE FROM habit_completion; DELETE FROM event_entries;");
      for (const { date, data } of days) projectDay(db, date, data, habitIds, quantityIds);
      for (const row of defs) insertHabit.run(...row);
      for (const def of habitDefs) {
        if (def.weekdays?.length || def.monthdays?.length) insertSchedule.run(def.id, JSON.stringify(def.weekdays ?? []), JSON.stringify(def.monthdays ?? []));
      }
    })();
  } finally {
    db.close();
  }
  }, switchToken);
}

/** A definition edit changes scheduling metadata. Daily history stays keyed by its stable habit ID. */
export async function indexHabitDefinition(store: VaultStore, dbPath: string, id: string): Promise<void> {
  if (!existsSync(dbPath)) {
    await rebuildIndex(store, dbPath);
    return;
  }
  const definition = (await readHabitDefs(store)).find(habit => habit.id === id);
  if (!definition) return;
  const frequency = parseHabitFrequency(definition.freq, "tolerant");
  await store.withWriteLease(async () => {
    const db = openDb(dbPath);
    try {
      db.transaction(() => {
        db.prepare("INSERT OR REPLACE INTO habits (name, freq_type, freq_count) VALUES (?, ?, ?)").run(id, frequency.freqType, frequency.freqCount);
        db.prepare("DELETE FROM habit_schedules WHERE habit = ?").run(id);
        if (definition.weekdays?.length || definition.monthdays?.length) {
          db.prepare("INSERT INTO habit_schedules (habit, weekdays, monthdays) VALUES (?, ?, ?)").run(id, JSON.stringify(definition.weekdays ?? []), JSON.stringify(definition.monthdays ?? []));
        }
      })();
    } finally {
      db.close();
    }
  });
}

/** 读取某习惯的全部打卡行（升序）与频次定义。 */
function readRowsAndDef(
  dbPath: string,
  habit: string
): { rows: Array<{ date: string; done: number; note: string | null }>; def: HabitDef } {
  const db = openDb(dbPath);
  try {
    const rows = db
      .prepare(
        "SELECT date, done, note FROM habit_checks WHERE habit = ? ORDER BY date"
      )
      .all(habit) as Array<{ date: string; done: number; note: string | null }>;
    const defRow = db
      .prepare("SELECT freq_type, freq_count FROM habits WHERE name = ?")
      .get(habit) as { freq_type: string; freq_count: number } | undefined;
    const def: HabitDef =
      defRow &&
      (defRow.freq_type === "daily" ||
        defRow.freq_type === "weekly" ||
        defRow.freq_type === "monthly")
        ? { freqType: defRow.freq_type, freqCount: defRow.freq_count }
        : { ...DEFAULT_DEF };
    const schedule = db.prepare("SELECT weekdays, monthdays FROM habit_schedules WHERE habit = ?").get(habit) as { weekdays: string; monthdays: string } | undefined;
    if (schedule) {
      def.weekdays = JSON.parse(schedule.weekdays);
      def.monthdays = JSON.parse(schedule.monthdays);
    }
    return { rows, def };
  } finally {
    db.close();
  }
}

/** 周起算周一：返回 d 所在周的周一 00:00。 */
function weekStart(d: Dayjs): Dayjs {
  return d.subtract((d.day() + 6) % 7, "day").startOf("day");
}

function rangeStart(today: Dayjs, range: StatsRange): Dayjs {
  if (range === "month") return today.startOf("month");
  if (range === "quarter") {
    return today.month(Math.floor(today.month() / 3) * 3).startOf("month");
  }
  return today.startOf("year");
}

/** 强度分衰减系数：m = 0.5^(√freq ÷ 13)，freq = 次数/周期天数。 */
function decayFactor(def: HabitDef): number {
  const perDay =
    def.freqType === "daily"
      ? 1
      : def.freqType === "weekly"
        ? def.freqCount / 7
        : def.freqCount / 30;
  return Math.pow(0.5, Math.sqrt(perDay) / 13);
}

/**
 * 习惯统计：rate（范围内达标率）、current/longestStreak（按频次口径：
 * 每天型按连续天数，频次型按连续达标周/月数）、yearCount（本年累计次数）、
 * strength（Loop 指数平滑强度分，从打卡记录 forward 重算）。
 * today / range 内“已过”均含 today 当天；today（或本周/月）尚未打卡时
 * streak 从上一周期起算（宽限未结束的周期）。
 */
export function habitStats(
  dbPath: string,
  habit: string,
  range: StatsRange,
  today: string
): HabitStats {
  const { rows, def } = readRowsAndDef(dbPath, habit);

  const end = dayjs(today).startOf("day");
  const empty: HabitStats = {
    rate: 0,
    currentStreak: 0,
    longestStreak: 0,
    yearCount: 0,
    strength: 0,
  };
  if (rows.length === 0) return empty;

  const doneDates = new Set(rows.filter((r) => r.done === 1).map((r) => r.date));
  const done = (d: Dayjs) => doneDates.has(d.format("YYYY-MM-DD"));
  const start = rangeStart(end, range);
  const yearStart = end.startOf("year");

  // yearCount 取锚点所在年的整年（不随锚点日截断）；未来记录本就不可能存在
  const yearEnd = end.endOf("year").format("YYYY-MM-DD");
  const yearCount = rows.filter(
    (r) => r.done === 1 && r.date >= yearStart.format("YYYY-MM-DD") && r.date <= yearEnd
  ).length;

  // 强度分：从首条记录 forward 重算，漏记/未打卡按 value=0
  const m = decayFactor(def);
  let strength = 0;
  {
    let d = dayjs(rows[0].date).startOf("day");
    while (!d.isAfter(end)) {
      strength = strength * m + (done(d) ? 1 : 0) * (1 - m);
      d = d.add(1, "day");
    }
  }

  if (def.freqType === "daily" || def.weekdays?.length || def.monthdays?.length) {
    let elapsed = 0;
    for (let d = start; !d.isAfter(end); d = d.add(1, "day")) {
      if (dueOn(def, d)) elapsed++;
    }
    let doneInRange = 0;
    for (const r of rows) {
      if (r.done === 1 && r.date >= start.format("YYYY-MM-DD") && r.date <= end.format("YYYY-MM-DD") && dueOn(def, r.date)) {
        doneInRange++;
      }
    }

    let currentStreak = 0;
    let d = end;
    if (!done(d)) d = d.subtract(1, "day"); // 今天还没打：从昨天起算
    while (!d.isBefore(dayjs(rows[0].date))) {
      if (dueOn(def, d)) {
        if (!done(d)) break;
        currentStreak++;
      }
      d = d.subtract(1, "day");
    }

    let longestStreak = 0;
    {
      let run = 0;
      let cur = dayjs(rows[0].date).startOf("day");
      while (!cur.isAfter(end)) {
        if (dueOn(def, cur)) run = done(cur) ? run + 1 : 0;
        if (run > longestStreak) longestStreak = run;
        cur = cur.add(1, "day");
      }
    }

    return {
      rate: elapsed > 0 ? doneInRange / elapsed : 0,
      currentStreak,
      longestStreak,
      yearCount,
      strength,
    };
  }

  // 频次型：streak/rate 按周期（周/月）达标计
  const periodStart = (d: Dayjs) =>
    def.freqType === "weekly" ? weekStart(d) : d.startOf("month");
  const step = def.freqType === "weekly" ? "week" : "month";

  const countInPeriod = (p: Dayjs): number => {
    const pEnd = p.add(1, step);
    let n = 0;
    for (const date of doneDates) {
      if (date >= p.format("YYYY-MM-DD") && date < pEnd.format("YYYY-MM-DD") && date <= end.format("YYYY-MM-DD")) {
        n++;
      }
    }
    return n;
  };
  const qualified = (p: Dayjs) => countInPeriod(p) >= def.freqCount;

  const firstPeriod = periodStart(dayjs(rows[0].date));
  const currentPeriod = periodStart(end);

  let periods = 0;
  let qualifiedInRange = 0;
  let longestStreak = 0;
  {
    let run = 0;
    let p = firstPeriod;
    while (!p.isAfter(currentPeriod)) {
      const q = qualified(p);
      run = q ? run + 1 : 0;
      if (run > longestStreak) longestStreak = run;
      if (p.add(1, step).isAfter(start)) {
        // 周期与 [start, end] 有重叠即计入范围
        periods++;
        if (q) qualifiedInRange++;
      }
      p = p.add(1, step);
    }
  }

  let currentStreak = 0;
  {
    let p = currentPeriod;
    if (!qualified(p)) p = p.subtract(1, step); // 本周期未结束未达标：从上一周期起算
    while (qualified(p) && !p.isBefore(firstPeriod)) {
      currentStreak++;
      p = p.subtract(1, step);
    }
  }

  return {
    rate: periods > 0 ? qualifiedInRange / periods : 0,
    currentStreak,
    longestStreak,
    yearCount,
    strength,
  };
}

export interface HabitHistoryEntry {
  date: string;
  done: boolean;
  note: string | null;
}

/** 某习惯的全部打卡记录（升序），详情页热力图与日志共用。 */
export function habitHistory(
  dbPath: string,
  habit: string
): HabitHistoryEntry[] {
  const { rows } = readRowsAndDef(dbPath, habit);
  return rows.map((r) => ({ date: r.date, done: r.done === 1, note: r.note }));
}

export interface StrengthPoint {
  date: string;
  score: number;
}

/**
 * 强度分曲线：与 habitStats 同一 Loop 指数平滑算法，
 * 从首条记录到 today 逐日 forward 重算，返回完整序列（含缓降段）。
 */
export function habitStrengthSeries(
  dbPath: string,
  habit: string,
  today: string
): StrengthPoint[] {
  const { rows, def } = readRowsAndDef(dbPath, habit);
  if (rows.length === 0) return [];
  const doneDates = new Set(rows.filter((r) => r.done === 1).map((r) => r.date));
  const m = decayFactor(def);
  const end = dayjs(today).startOf("day");
  const points: StrengthPoint[] = [];
  let score = 0;
  let d = dayjs(rows[0].date).startOf("day");
  while (!d.isAfter(end)) {
    score = score * m + (doneDates.has(d.format("YYYY-MM-DD")) ? 1 : 0) * (1 - m);
    points.push({ date: d.format("YYYY-MM-DD"), score });
    d = d.add(1, "day");
  }
  return points;
}

export interface PeriodBar {
  /** 周期起始日（周一/月初） */
  start: string;
  count: number;
  target: number;
  qualified: boolean;
  /** 是否为含 today 的进行中周期 */
  current: boolean;
}

/**
 * 频次型（每周/每月N次）的周期达标视图：最近 lookback 个周期
 * （含进行中的当前周期，排在最后）各自的次数与是否达标。
 * 每天型返回空数组（无周期概念）。
 */
export function habitPeriods(
  dbPath: string,
  habit: string,
  today: string,
  lookback = 8
): { freqType: FreqType; target: number; periods: PeriodBar[] } {
  const { rows, def } = readRowsAndDef(dbPath, habit);
  if (def.freqType === "daily" || def.weekdays?.length || def.monthdays?.length) {
    return { freqType: "daily", target: 1, periods: [] };
  }
  const step = def.freqType === "weekly" ? "week" : "month";
  const end = dayjs(today).startOf("day");
  const currentPeriod =
    def.freqType === "weekly" ? weekStart(end) : end.startOf("month");

  const countByDate = new Map<string, number>();
  for (const r of rows) {
    if (r.done === 1) countByDate.set(r.date, (countByDate.get(r.date) ?? 0) + 1);
  }

  const periods: PeriodBar[] = [];
  for (let i = lookback - 1; i >= 0; i--) {
    const p = currentPeriod.subtract(i, step);
    const pEnd = p.add(1, step);
    let count = 0;
    for (const [date, n] of countByDate) {
      if (
        date >= p.format("YYYY-MM-DD") &&
        date < pEnd.format("YYYY-MM-DD") &&
        date <= end.format("YYYY-MM-DD")
      ) {
        count += n;
      }
    }
    periods.push({
      start: p.format("YYYY-MM-DD"),
      count,
      target: def.freqCount,
      qualified: count >= def.freqCount,
      current: i === 0,
    });
  }
  return { freqType: def.freqType, target: def.freqCount, periods };
}
