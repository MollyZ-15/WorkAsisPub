import dayjs from "dayjs";
import { VaultStore } from "@/lib/vault/store";
import { DailyNotes, dailyRel } from "@/lib/vault/daily";
import { parseFrontmatter } from "@/lib/vault/frontmatter";
import { hasDailyEntry, readDailyFacts } from "@/lib/vault/daily-schema";
import { indexedDay, indexedCompletion } from "@/lib/stats/fact-index";
import {
  habitHistory,
  habitPeriods,
  habitStats,
  habitStrengthSeries,
  type HabitHistoryEntry,
  type HabitStats,
  type PeriodBar,
  type StatsRange,
  type StrengthPoint,
} from "@/lib/stats/habits";
import { readHabitDefs, type HabitFreq } from "./definitions";

/** 详情页「打卡瞬间」照片条的一项。 */
export interface HabitPhoto {
  date: string;
  path: string;
}

/** GET /api/habits/:name 返回的习惯详情视图。 */
export interface HabitDetailView {
  id: string;
  name: string;
  icon: string;
  iconTint?: string;
  freq: HabitFreq;
  promptForNote: boolean;
  archived: boolean;
  deleted?: boolean;
  recordedToday?: boolean;
  recordDates?: string[];
  quantityRecordedToday?: boolean;
  quantityRecordsByDate?: Record<string, { total: number; sourceManaged: boolean }>;
  today?: string;
  doneToday?: boolean;
  completionSources?: string[];
  completionSourcesByDate?: Record<string, string[]>;
  /** 每个日期的来源详细备注（如「不背单词：新学 20 词，复习 35 词」） */
  completionNotesByDate?: Record<string, string[]>;
  quantity?: string;
  quantityTotal?: number;
  range: StatsRange;
  stats: HabitStats;
  /** 全部打卡记录（升序），热力图与日志共用 */
  history: HabitHistoryEntry[];
  /** 强度分逐日序列（Loop 指数平滑，缓降段也在内） */
  strength: StrengthPoint[];
  /** 频次型周期达标条（每周型近 8 周 / 每月型近 6 月）；每天型为空 */
  periods: PeriodBar[];
  /** 显示年内的达标周期(周型为全部周、月型为 12 个月);每天型为空。显示年=anchor 年>归档最后记录年>当前年 */
  yearPeriods: { start: string; qualified: boolean }[];
  /** 频次型周期目标次数；每天型无此字段 */
  periodTarget?: number;
  /** 打卡照片（新的在前），日志 📷 标记也按它判定 */
  photos: HabitPhoto[];
}

/**
 * 汇总某习惯的打卡照片：扫描有打卡记录的日期的 media 区块，
 * 取归属该习惯的嵌入。与 appendMedia 的 habit 标记清洗口径一致。
 */
async function collectPhotos(
  store: VaultStore,
  name: string,
  history: HabitHistoryEntry[]
): Promise<HabitPhoto[]> {
  const daily = new DailyNotes(store);
  const photos: HabitPhoto[] = [];
  for (const entry of history) {
    if (!entry.done) continue;
    const media = await daily.readMedia(entry.date);
    for (const item of media) {
      if (item.habit === name) photos.push({ date: entry.date, path: item.path });
    }
  }
  return photos.reverse();
}

/**
 * 习惯详情聚合：定义 + 三档统计 + 热力图/日志历史 + 强度分曲线 +
 * 频次型周期视图。习惯不存在返回 null；删除保留历史身份。
 * 归档习惯仍可查看（历史统计保留）。
 */
export async function habitDetailView(
  store: VaultStore,
  dbPath: string,
  name: string,
  range: StatsRange,
  today: string,
  /** 统计锚定日（日历浏览月份传该月末）；缺省锚 today */
  statsAnchor?: string
): Promise<HabitDetailView | null> {
  const defs = await readHabitDefs(store);
  const def = defs.find((d) => d.id === name);
  if (def === undefined) return null;

  const freq = def.freq ?? "daily";
  const isMonthly =
    typeof freq === "object" && freq.type === "monthly";
  const { periods, target } = (() => {
    const r = habitPeriods(dbPath, name, today, isMonthly ? 6 : 8);
    return { periods: r.periods, target: r.target };
  })();
  const history = habitHistory(dbPath, name);
  const lastRecordYear = history.length > 0 ? Number(history[history.length - 1].date.slice(0, 4)) : null;
  const displayYear = statsAnchor !== undefined
    ? Number(statsAnchor.slice(0, 4))
    : def.archived === true && lastRecordYear !== null
      ? lastRecordYear
      : Number(today.slice(0, 4));
  // 仅保留与显示年相交的周期，包括元旦所在的跨年周。
  const firstDay = dayjs(`${displayYear}-01-01`);
  const firstStart = firstDay.subtract(isMonthly ? 0 : (firstDay.day() + 6) % 7, "day").format("YYYY-MM-DD");
  const yearPeriods = habitPeriods(dbPath, name, `${displayYear}-12-31`, isMonthly ? 12 : 54)
    .periods.filter(p => p.start >= firstStart).map(p => ({ start: p.start, qualified: p.qualified }));
  const { quantities, sources: todaySources } = indexedDay(dbPath, today);
  const completionSourcesByDate: Record<string, string[]> = {};
  const completionNotesByDate: Record<string, string[]> = {};
  const quantityRecordsByDate: Record<string, { total: number; sourceManaged: boolean }> = {};
  if (def.quantity) for (const entry of history) {
    const { data } = parseFrontmatter(await store.readTextIfExists(dailyRel(entry.date)) ?? "");
    const facts = readDailyFacts(data);
    if (Object.hasOwn(facts.quantities, def.quantity)) quantityRecordsByDate[entry.date] = {
      total: facts.quantities[def.quantity],
      sourceManaged: ["quantity_manual", "quantity_bbdc"].some(key => hasDailyEntry(data, key, def.quantity!)) || defs.some(linked => linked.quantity === def.quantity && hasDailyEntry(data, "habit_sources", linked.id)),
    };
  }
  for (const entry of indexedCompletion(dbPath, name)) {
    const sources = entry.sources;
    if (sources.length) {
      completionSourcesByDate[entry.date] = sources;
      completionNotesByDate[entry.date] = entry.notes;
    }
  }

  return {
    id: def.id,
    name: def.name,
    icon: def.icon ?? "circle-check",
    ...(def.iconTint !== undefined ? { iconTint: def.iconTint } : {}),
    freq,
    promptForNote: def.promptForNote ?? true,
    archived: def.archived === true,
    deleted: def.deleted === true,
    recordedToday: history.some(entry => entry.date === today),
    recordDates: history.map(entry => entry.date),
    today,
    doneToday: history.some(entry => entry.date === today && entry.done),
    completionSources: todaySources[name] ?? [],
    completionSourcesByDate,
    completionNotesByDate,
    ...(def.quantity ? { quantity: def.quantity, quantityTotal: typeof quantities?.[def.quantity] === "number" ? quantities[def.quantity] as number : 0, quantityRecordedToday: Object.hasOwn(quantities, def.quantity), quantityRecordsByDate } : {}),
    range,
    stats: habitStats(dbPath, name, range, statsAnchor ?? today),
    history,
    strength: habitStrengthSeries(dbPath, name, today),
    periods,
    yearPeriods,
    ...(periods.length > 0 ? { periodTarget: target } : {}),
    photos: await collectPhotos(store, name, history),
  };
}

export function isStatsRange(s: string): s is StatsRange {
  return s === "month" || s === "quarter" || s === "year";
}

/** 浏览月份（YYYY-MM）对应 range 的统计锚定日：该 range 周期的结束日；未结束的周期锚到 today。 */
export function statsAnchorForRange(range: StatsRange, anchorMonth: string, today: string): string {
  const a = dayjs(`${anchorMonth}-01`);
  const periodEnd =
    range === "month"
      ? a.endOf("month")
      : range === "quarter"
        ? a.month(Math.floor(a.month() / 3) * 3 + 2).endOf("month")
        : a.endOf("year");
  const t = dayjs(today);
  return (periodEnd.isAfter(t) ? t : periodEnd).format("YYYY-MM-DD");
}
