import type { HabitFreq } from "@/lib/habits/definitions";

export type FreqKind = "daily" | "weekly" | "monthly";

/** 归一化频次类型:number N 等价于每周 N 次。 */
export function freqKind(freq: HabitFreq): FreqKind {
  if (freq === "daily") return "daily";
  if (typeof freq === "number") return "weekly";
  return freq.type;
}

export function freqLabel(freq: HabitFreq): string {
  if (freq === "daily") return "每天";
  if (typeof freq === "number") return `每周 ${freq} 次`;
  const count = freq.count ?? 1;
  return freq.type === "weekly" ? `每周 ${count} 次` : `每月 ${count} 次`;
}
