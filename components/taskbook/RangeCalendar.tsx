"use client";

import { useState } from "react";
import dayjs from "dayjs";
import clsx from "clsx";
import { datesOfMonth } from "@/lib/dates";
import {
  reduceRangeSelect,
  type RangeSelection,
  type RangeSelectState,
} from "@/lib/taskbook/range-select";

const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

/**
 * 迷你月历区间选择器：点一个日期 = 单日，再点一个 = 区间（早晚自动互换），
 * 成形后再点 = 重新锚定。每次点选都通过 onSelect 抛出当前区间。
 *
 * **受控组件，内部只留 anchor。** 区间本身由 value 驱动——弹窗的草稿恢复在
 * mount 后异步回填，若组件内部另存一份区间就会把它覆盖掉。anchor 存在时
 * 显示 (anchor, anchor) 作为待定高亮，否则显示 value。
 */
export default function RangeCalendar({
  value,
  onSelect,
  onClear,
  busy = false,
}: {
  /** 当前区间；null 表示未排期 */
  value: RangeSelection | null;
  onSelect: (range: RangeSelection) => void;
  /** 传入则显示「清除日期」（编辑弹窗用；菜单弹层不排期走「取消排期」） */
  onClear?: () => void;
  busy?: boolean;
}) {
  const today = dayjs().format("YYYY-MM-DD");
  const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
  const [month, setMonth] = useState(() =>
    (value?.start ?? today).slice(0, 7),
  );
  const [select, setSelect] = useState<RangeSelectState>({ anchor: null });
  // 锚定中显示待定单日，否则显示外部值。
  const shown: RangeSelection | null = select.anchor
    ? { start: select.anchor, end: select.anchor }
    : value;
  const days = datesOfMonth(month);
  const leadBlanks = days.length ? (dayjs(days[0]).day() + 6) % 7 : 0;

  function tap(date: string) {
    if (busy) return;
    const { next, range } = reduceRangeSelect(select, date);
    setSelect(next);
    onSelect(range);
  }

  function pickTomorrow() {
    if (busy || shown?.start === tomorrow) return;
    const duration = shown ? dayjs(shown.end).diff(dayjs(shown.start), "day") : 0;
    setSelect({ anchor: null });
    onSelect({
      start: tomorrow,
      end: dayjs(tomorrow).add(duration, "day").format("YYYY-MM-DD"),
    });
  }

  function pickToday() {
    if (busy || shown?.start === today) return;
    const duration = shown ? dayjs(shown.end).diff(dayjs(shown.start), "day") : 0;
    setSelect({ anchor: null });
    onSelect({
      start: today,
      end: dayjs(today).add(duration, "day").format("YYYY-MM-DD"),
    });
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="上个月"
          disabled={busy}
          onClick={() => setMonth(dayjs(`${month}-01`).subtract(1, "month").format("YYYY-MM"))}
          className="min-h-8 min-w-8 rounded-lg border border-[var(--border)] text-xs disabled:opacity-40"
        >
          ‹
        </button>
        <p className="text-sm font-semibold" aria-live="polite">
          {Number(month.slice(0, 4))}年{Number(month.slice(5))}月
        </p>
        <button
          type="button"
          aria-label="下个月"
          disabled={busy}
          onClick={() => setMonth(dayjs(`${month}-01`).add(1, "month").format("YYYY-MM"))}
          className="min-h-8 min-w-8 rounded-lg border border-[var(--border)] text-xs disabled:opacity-40"
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-[2px]">
        {WEEKDAY_LABELS.map((label) => (
          <p
            key={label}
            className="text-center text-[10px] font-semibold text-[var(--muted-foreground)]"
          >
            {label}
          </p>
        ))}
        {Array.from({ length: leadBlanks }, (_, i) => (
          <div key={`blank-${i}`} className="min-h-9" />
        ))}
        {days.map((day) => {
          const inRange = shown !== null && day >= shown.start && day <= shown.end;
          const endpoint = shown !== null && (day === shown.start || day === shown.end);
          return (
            <button
              key={day}
              type="button"
              disabled={busy}
              aria-pressed={inRange}
              aria-current={day === today ? "date" : undefined}
              aria-label={day}
              onClick={() => tap(day)}
              className={clsx(
                "min-h-9 min-w-9 rounded-lg text-[13px] disabled:opacity-40",
                endpoint
                  ? "bg-[var(--primary)] font-semibold text-white"
                  : inRange
                    ? "bg-[#f2eeff] text-[#504b60]"
                    : "text-[#504b60] hover:bg-[var(--muted)]",
                day === today && !endpoint && "underline underline-offset-4",
              )}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={busy || shown?.start === today}
            onClick={pickToday}
            className="min-h-8 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs disabled:opacity-40"
          >
            今天
          </button>
          <button
            type="button"
            disabled={busy || shown?.start === tomorrow}
            onClick={pickTomorrow}
            className="min-h-8 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs disabled:opacity-40"
          >
            明天
          </button>
        </div>
        {onClear && (
          <button
            type="button"
            disabled={busy || value === null}
            onClick={onClear}
            className="min-h-8 rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)] disabled:opacity-40"
          >
            清除日期
          </button>
        )}
      </div>
    </div>
  );
}
