"use client";

import clsx from "clsx";
import dayjs from "dayjs";
import type { HabitFreq } from "@/lib/habits/definitions";
import type { HabitStats, StatsRange } from "@/lib/stats/habits";
import { freqKind } from "../freq";

const RANGE_LABELS: Record<StatsRange, string> = {
  month: "月",
  quarter: "季",
  year: "年",
};

interface Tile {
  label: string;
  value: string;
}

/** 统计口径按频次类型区分:每天型按天,频次型按周期(周/月)达标。anchor 为日历浏览月份(YYYY-MM),过去月份统计跟随并换标签。 */
function tiles(freq: HabitFreq, stats: HabitStats, range: StatsRange, anchor?: string): Tile[] {
  const kind = freqKind(freq);
  const anchorDate = anchor ? dayjs(`${anchor}-01`) : null;
  const anchored = anchorDate !== null && anchor !== dayjs().format("YYYY-MM");
  const sameYear = anchorDate?.year() === dayjs().year();
  const rangeLabel = !anchored || anchorDate === null
    ? range === "month" ? "本月" : range === "quarter" ? "本季" : "本年"
    : range === "month"
      ? sameYear ? `${anchorDate.month() + 1}月` : `${anchorDate.year()}年${anchorDate.month() + 1}月`
      : range === "quarter"
        ? sameYear ? `第${Math.floor(anchorDate.month() / 3) + 1}季` : `${anchorDate.year()}年第${Math.floor(anchorDate.month() / 3) + 1}季`
        : `${anchorDate.year()}年`;
  const streakLabel = anchored ? "当时连续" : kind === "daily" ? "当前连续" : "连续达标";
  const countLabel = anchored ? "当年累计" : "本年累计";
  if (kind === "daily") {
    return [
      { label: `${rangeLabel}打卡率`, value: `${Math.round(stats.rate * 100)}%` },
      { label: streakLabel, value: `${stats.currentStreak} 天` },
      { label: "最长连续", value: `${stats.longestStreak} 天` },
      { label: countLabel, value: `${stats.yearCount} 次` },
    ];
  }
  const unit = kind === "weekly" ? "周" : "月";
  return [
    { label: `${rangeLabel}${unit}达标率`, value: `${Math.round(stats.rate * 100)}%` },
    { label: streakLabel, value: `${stats.currentStreak} ${unit}` },
    { label: "最长连续", value: `${stats.longestStreak} ${unit}` },
    { label: countLabel, value: `${stats.yearCount} 次` },
  ];
}

/** 月/季/年三档统计切换 + 指标块。 */
export default function StatsPanel({
  freq,
  range,
  stats,
  anchor,
  onRangeChange,
}: {
  freq: HabitFreq;
  range: StatsRange;
  stats: HabitStats;
  /** 日历浏览月份（YYYY-MM）；过去月份统计跟随 */
  anchor?: string;
  onRangeChange: (r: StatsRange) => void;
}) {
  return (
    <div>
      <div className="mb-3 flex gap-1 rounded-full bg-[var(--muted)] p-1 w-max">
        {(Object.keys(RANGE_LABELS) as StatsRange[]).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => onRangeChange(r)}
            className={clsx(
              "rounded-full px-4 py-1 text-xs font-semibold transition-colors",
              range === r
                ? "bg-[var(--card)] text-[var(--primary-strong)] shadow-sm"
                : "text-[var(--muted-foreground)]"
            )}
          >
            {RANGE_LABELS[r]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles(freq, stats, range, anchor).map((t) => (
          <div
            key={t.label}
            className="rounded-[14px] bg-[var(--violet-faint)] px-3.5 py-3"
          >
            <p className="text-[18px] font-extrabold text-[var(--primary-strong)]">
              {t.value}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {t.label}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
