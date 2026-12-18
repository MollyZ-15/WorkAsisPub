import { readHabitDefs } from "../habits/definitions";
import { habitStats } from "../stats/habits";
import type { VaultStore } from "../vault/store";

/**
 * 派生统计卡（spec 4.4 的"活"卡）：不落盘，每次请求实时计算。
 *
 * - 连续卡：当前连续（每天型按天，频次型按周/月达标）≥ STREAK_MIN
 *   且追平/刷新历史纪录时上墙；中断（currentStreak 归零）自动下墙，
 *   再次追平纪录自动回来。
 * - 累计卡：本年累计打卡 ≥ COUNT_MIN 次上墙，显示实时次数。
 */

export interface DerivedCard {
  kind: "streak" | "count";
  /** 来源习惯名 */
  habit: string;
  habitName?: string;
  icon: string;
  /** 当前值：连续天数/周数/月数，或本年累计次数 */
  value: number;
  /** streak 卡按频次类型取 天/周/月；count 卡恒为 次 */
  unit: "天" | "周" | "月" | "次";
  /** 活卡的日期恒为计算当天（参与成就墙的时间范围筛选） */
  date: string;
}

/** 连续卡的上墙门槛（天/周/月数）。 */
export const STREAK_MIN = 3;
/** 累计卡的上墙门槛（本年次数）。 */
export const COUNT_MIN = 10;

/**
 * 首页展示用的节点规则：连续/累计数值有代表性时，才值得占一个首页位置。
 * 10 的倍数，或按单位折算正好是整月/整年。
 */
export function isRepresentativeValue(
  value: number,
  unit: DerivedCard["unit"],
): boolean {
  if (!Number.isInteger(value) || value <= 0) return false;
  if (value % 10 === 0) return true;
  switch (unit) {
    case "天":
      return value % 30 === 0 || value % 365 === 0;
    case "周":
      return value % 4 === 0 || value % 52 === 0;
    case "月":
      return value % 12 === 0;
    case "次":
      return value % 30 === 0 || value % 365 === 0;
    default:
      return false;
  }
}

/** 计算全部派生统计卡；归档习惯不再派生新卡。 */
export async function derivedCards(
  store: VaultStore,
  dbPath: string,
  today: string
): Promise<DerivedCard[]> {
  const defs = (await readHabitDefs(store)).filter((d) => !d.archived && !d.deleted);
  const cards: DerivedCard[] = [];
  for (const def of defs) {
    const stats = habitStats(dbPath, def.id, "year", today);
    const freq = def.freq ?? "daily";
    const unit =
      def.weekdays?.length || def.monthdays?.length ? ("次" as const) : freq === "daily"
        ? ("天" as const)
        : typeof freq === "number" || freq.type === "weekly"
          ? ("周" as const)
          : ("月" as const);
    if (
      stats.currentStreak >= STREAK_MIN &&
      stats.currentStreak >= stats.longestStreak
    ) {
      cards.push({
        kind: "streak",
        habit: def.id,
        habitName: def.name,
        icon: def.icon ?? "circle-check",
        value: stats.currentStreak,
        unit,
        date: today,
      });
    }
    if (stats.yearCount >= COUNT_MIN) {
      cards.push({
        kind: "count",
        habit: def.id,
        habitName: def.name,
        icon: def.icon ?? "circle-check",
        value: stats.yearCount,
        unit: "次",
        date: today,
      });
    }
  }
  return cards;
}
