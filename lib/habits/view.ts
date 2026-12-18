import { VaultStore } from "@/lib/vault/store";
import { indexedDay } from "@/lib/stats/fact-index";
import { habitStats, habitPeriods } from "@/lib/stats/habits";
import { habitWeek } from "@/lib/stats/week";
import { isValidDate } from "@/lib/date";
import { readHabitDefs, type HabitFreq } from "./definitions";
import { readQuantityDefs } from "@/lib/quantities/definitions";

export { isValidDate };

/** GET /api/habits 返回的单个习惯视图。 */
export interface HabitViewItem {
  id: string;
  name: string;
  icon: string;
  iconTint?: string;
  freq: HabitFreq;
  doneToday: boolean;
  completionSources?: string[];
  streak: number;
  monthRate: number;
  /** 本周一到周日 7 天的打卡布尔 */
  week: boolean[];
  /** 频次型(每周N次)的本周目标次数;每天型无此字段 */
  weekTarget?: number;
  promptForNote: boolean;
  quantity?: string;
  quantityName?: string;
  quantityUnit?: string;
  quantityTotal?: number;
  periodCount?: number;
  periodTarget?: number;
  periodKind?: "daily" | "weekly" | "monthly";
}

/** 每周型频次的本周目标次数;非每周型返回 undefined。 */
function weekTargetOf(freq: HabitFreq): number | undefined {
  if (typeof freq === "number") return freq;
  if (typeof freq === "object" && freq.type === "weekly") return freq.count ?? 1;
  return undefined;
}

/**
 * 组装某日的习惯视图：定义元数据（icon/freq/goal）+ 当日完成状态 +
 * 统计（streak、月打卡率）。统计以所查 date 为锚点（查看昨天时
 * 展示截至昨天的 streak），与「补记」场景一致。
 * 归档习惯不出现在打卡列表（历史统计仍可经详情接口查看）。
 */
export async function habitsView(
  store: VaultStore,
  dbPath: string,
  date: string
): Promise<HabitViewItem[]> {
  const defs = (await readHabitDefs(store)).filter((d) => !d.archived && !d.deleted);
  const quantityDefs = new Map((await readQuantityDefs(store)).map(def => [def.id, def]));
  const { habits, quantities, sources } = indexedDay(dbPath, date);
  return defs.map((def) => {
    const stats = habitStats(dbPath, def.id, "month", date);
    const target = weekTargetOf(def.freq ?? "daily");
    const period = habitPeriods(dbPath, def.id, date, 1);
    return {
      id: def.id,
      name: def.name,
      icon: def.icon ?? "circle-check",
      ...(def.iconTint !== undefined ? { iconTint: def.iconTint } : {}),
      freq: def.freq ?? "daily",
      promptForNote: def.promptForNote ?? true,
      doneToday: habits[def.id] === true,
      completionSources: sources[def.id] ?? [],
      streak: stats.currentStreak,
      monthRate: stats.rate,
      week: habitWeek(dbPath, def.id, date),
      periodKind: period.freqType,
      periodTarget: period.target,
      periodCount: period.freqType === "daily" ? Number(habits[def.id] === true) : period.periods[0]?.count ?? 0,
      ...(def.quantity ? {
        quantity: def.quantity,
        quantityName: quantityDefs.get(def.quantity)?.name,
        quantityUnit: quantityDefs.get(def.quantity)?.unit,
        quantityTotal: typeof quantities?.[def.quantity] === "number" ? quantities[def.quantity] as number : 0,
      } : {}),
      ...(target !== undefined ? { weekTarget: target } : {}),
    };
  });
}
