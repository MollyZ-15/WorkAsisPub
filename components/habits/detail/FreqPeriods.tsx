"use client";

import clsx from "clsx";
import dayjs from "dayjs";
import { Check } from "lucide-react";
import type { PeriodBar } from "@/lib/stats/habits";
import type { FreqKind } from "../freq";

const BAR_H = 56;

function periodShortLabel(p: PeriodBar, kind: FreqKind): string {
  const d = dayjs(p.start);
  return kind === "weekly" ? `${d.month() + 1}/${d.date()}` : `${d.month() + 1}月`;
}

/**
 * 频次型专属视图:当前周期进度大圆点行(凑够次数即达标)
 * + 近 N 周期达标条(紫底=达标,高度=次数/目标)。
 */
export default function FreqPeriods({
  periods,
  target,
  kind,
}: {
  periods: PeriodBar[];
  target: number;
  kind: Exclude<FreqKind, "daily">;
}) {
  const current = periods[periods.length - 1];
  const periodWord = kind === "weekly" ? "本周" : "本月";

  return (
    <div>
      {current !== undefined && (
        <div className="mb-5">
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-[13px] font-bold">
              {periodWord}进度 {Math.min(current.count, target)}/{target}
            </span>
            {current.qualified && (
              <span className="text-[11px] font-semibold text-[var(--primary-strong)]">
                已达标
              </span>
            )}
          </div>
          <div className="flex gap-2.5">
            {Array.from({ length: target }, (_, i) => (
              <span
                key={i}
                className={clsx(
                  "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                  i < current.count
                    ? "bg-[var(--primary)] text-white"
                    : "border-2 border-dashed border-[var(--border)] text-transparent"
                )}
              >
                <Check size={16} strokeWidth={3} />
              </span>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-[11px] font-semibold text-[var(--muted-foreground)]">
          近 {periods.length} {kind === "weekly" ? "周" : "个月"}达标
        </p>
        <div className="flex items-end gap-2">
          {periods.map((p) => {
            const ratio = Math.min(p.count / p.target, 1);
            return (
              <div key={p.start} className="flex flex-col items-center gap-1">
                <span className="text-[10px] text-[var(--muted-foreground)]">
                  {p.count}
                </span>
                <div
                  title={`${p.start} 起${kind === "weekly" ? "一周" : "一月"}:${p.count}/${p.target}${p.qualified ? " 达标" : ""}`}
                  className={clsx(
                    "w-6 rounded-t-[6px]",
                    p.qualified ? "bg-[var(--primary)]" : "bg-[var(--muted)] border border-[var(--border)]",
                    p.current && "ring-1 ring-[var(--primary)] ring-offset-1"
                  )}
                  style={{ height: Math.max(6, Math.round(BAR_H * ratio)) }}
                />
                <span className="text-[10px] whitespace-nowrap text-[var(--muted-foreground)]">
                  {periodShortLabel(p, kind)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
