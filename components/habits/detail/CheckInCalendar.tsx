"use client";

import { useState } from "react";
import clsx from "clsx";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import type { HabitHistoryEntry } from "@/lib/stats/habits";
import { completionLockReason } from "@/lib/habits/completion-sources";

export default function CheckInCalendar({
  history,
  onToggle,
  completionSourcesByDate = {},
  deleted = false,
  recordDates = history.map(entry => entry.date),
  retryDates = [],
  onRetry,
  onMonthChange,
}: {
  history: HabitHistoryEntry[];
  deleted?: boolean;
  recordDates?: string[];
  retryDates?: string[];
  onRetry?: (date: string) => Promise<void>;
  completionSourcesByDate?: Record<string, string[]>;
  onToggle: (date: string, done: boolean) => Promise<void>;
  /** 浏览月份变化时回调（YYYY-MM），统计面板据此跟随 */
  onMonthChange?: (month: string) => void;
}) {
  const [month, setMonthState] = useState(() => dayjs().startOf("month"));
  const setMonth = (m: dayjs.Dayjs) => {
    setMonthState(m);
    onMonthChange?.(m.format("YYYY-MM"));
  };
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = dayjs().startOf("day");
  const isCurrentMonth = month.isSame(today, "month");
  const doneDates = new Set(history.filter((entry) => entry.done).map((entry) => entry.date));
  const offset = (month.day() + 6) % 7;
  const cellCount = Math.ceil((offset + month.daysInMonth()) / 7) * 7;
  const completed = [...doneDates].filter((date) => date.startsWith(month.format("YYYY-MM"))).length;

  const toggle = async (date: string, done: boolean, retry = false) => {
    if (pending !== null || (!retry && ((deleted && !recordDates.includes(date)) || completionLockReason(completionSourcesByDate[date])))) return;
    setPending(date);
    setError(null);
    try {
      if (retry) await onRetry?.(date);
      else await onToggle(date, done);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      setPending(null);
    }
  };

  const navClass = "flex h-11 w-11 items-center justify-center rounded-xl text-[var(--primary-strong)] transition-colors hover:bg-[var(--violet-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <div className="mx-auto w-full max-w-[360px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold tabular-nums" aria-live="polite">{month.format("YYYY年M月")}</h3>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">本月已打卡 <span className="font-semibold text-[var(--primary-strong)]">{completed}</span> 天</p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="上个月" className={navClass} onClick={() => setMonth(month.subtract(1, "month"))}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" disabled={isCurrentMonth} onClick={() => setMonth(today.startOf("month"))} className="h-11 rounded-xl px-3 text-xs font-semibold text-[var(--primary-strong)] hover:bg-[var(--violet-soft)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:opacity-40">本月</button>
          <button type="button" aria-label="下个月" disabled={isCurrentMonth} className={navClass} onClick={() => setMonth(month.add(1, "month"))}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 justify-items-center gap-x-1 gap-y-2">
        {["一", "二", "三", "四", "五", "六", "日"].map((day) => (
          <div key={day} className="pb-2 text-center text-xs text-[var(--muted-foreground)]">{day}</div>
        ))}
        {Array.from({ length: cellCount }, (_, index) => {
          const day = index - offset + 1;
          if (day < 1 || day > month.daysInMonth()) return <div key={index} aria-hidden="true" />;
          const value = month.date(day);
          const date = value.format("YYYY-MM-DD");
          const done = doneDates.has(date);
          const future = value.isAfter(today, "day");
          const isToday = value.isSame(today, "day");
          const saving = pending === date;
          const lockReason = completionLockReason(completionSourcesByDate[date]);
           const recorded = recordDates.includes(date);
           const absent = deleted && !recorded;
           const action = absent ? "未记录，不可新增" : future ? "未来日期不可打卡" : lockReason || (done ? "已打卡，点击取消" : recorded ? "已有记录，未完成，点击纠正" : "未记录，点击补卡");
          return (
            <div key={index} className="relative w-full max-w-11">
            <button
              type="button"
               disabled={retryDates.includes(date) || absent || future || pending !== null || !!lockReason}
              onClick={() => {
                 void toggle(date, done);
               }}
              aria-label={`${date} ${action}`}
              aria-pressed={done}
              aria-current={isToday ? "date" : undefined}
              aria-busy={saving}
              title={`${date} ${action}`}
              className={clsx(
                 "relative flex aspect-square w-full items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]",
                done ? "border-transparent bg-[var(--primary-strong)] text-[var(--card)] enabled:hover:opacity-85" : "border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)] enabled:hover:border-[var(--primary)] enabled:hover:bg-[var(--violet-soft)]",
                isToday && "ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--card)]",
                 future && "cursor-not-allowed opacity-35",
                 !recorded && !done && "border-dashed opacity-50",
                saving && "opacity-60",
              )}
            >
              <span className="text-sm font-semibold tabular-nums">{day}</span>
              {saving && (
                <span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--primary-strong)] text-[var(--card)] ring-2 ring-[var(--card)]">
                  <Loader2 size={10} className="animate-spin" />
                </span>
              )}
            </button>
            </div>
          );
        })}
      </div>
      {retryDates.map(date => <button key={date} type="button" disabled={pending !== null} className="mt-2 min-h-11 rounded-lg border border-[var(--border)] px-3 text-xs" onClick={() => void toggle(date, false, true)}>重试 {date} 原操作</button>)}
      <p className="mt-2 text-xs text-[var(--muted-foreground)]">实心为已完成，实线空心为已有未完成，虚线为未记录。</p>
      {error !== null && <p role="alert" className="mt-2 text-xs text-[var(--foreground)]">{error}</p>}
    </div>
  );
}
