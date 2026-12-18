import type { HabitDefinition, HabitFreq } from "./definitions";

/**
 * 周看板习惯摊天(0=周一..6=周日):
 * - daily 与每周 7 次:每天,返回 null(看板按「每天」渲染);
 * - 每周/每月 N 次:按预设表摊开(每月 N 次在周看板按每周 N 次摊,
 *   便于安排;统计口径不受影响)。
 * 预设参照「每周 3 次 → 二/四/日」的间隔尽量均匀原则。
 */
const SPREAD: Record<number, number[]> = {
  1: [6],
  2: [2, 6],
  3: [1, 3, 6],
  4: [1, 2, 4, 6],
  5: [1, 2, 3, 4, 6],
  6: [1, 2, 3, 4, 5, 6],
};

export function autoWeekdays(freq: HabitFreq | undefined): number[] | null {
  if (freq === undefined || freq === "daily") return null;
  if (typeof freq === "number") return freq >= 7 ? null : (SPREAD[freq] ?? null);
  if (freq.type === "daily") return null;
  const count = freq.count ?? 1;
  if (count >= 7) return null;
  return SPREAD[Math.min(count, 6)] ?? null;
}

/** 习惯的看板落天:手动 weekdays 优先,缺省自动摊;null = 每天。 */
export function habitWeekdays(def: HabitDefinition): number[] | null {
  if (def.weekdays !== undefined && def.weekdays.length > 0) {
    return def.weekdays;
  }
  return autoWeekdays(def.freq);
}
