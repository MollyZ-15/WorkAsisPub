import clsx from "clsx";
import type { WeekDay } from "@/lib/stats/week";

const WEEK_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

/** 周节奏条：7 圆点显示这周每天完成打卡数，选中日描边高亮，未来日期置灰。 */
export default function WeekRhythm({
  days,
  total,
  selectedDate,
  onSelect,
  disabled = false,
}: {
  days: WeekDay[];
  /** 习惯总数，用于判断 full（全部完成）；0 时永不 full */
  total: number;
  selectedDate?: string;
  onSelect?: (date: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mb-4 flex gap-2">
      {days.map((d, i) => {
        const state =
          d.count <= 0 ? "none" : total > 0 && d.count >= total ? "full" : "part";
        return (
          <button
            type="button"
            key={d.date}
            disabled={disabled || d.isFuture}
            onClick={() => onSelect?.(d.date)}
            aria-pressed={d.date === (selectedDate ?? days.find((day) => day.isToday)?.date)}
            aria-label={`${d.date}，已打卡 ${d.count} 项${d.isToday ? "，今天" : ""}`}
            className={clsx(
              "min-w-0 flex-1 rounded-md py-1 text-center text-[10.5px] text-[var(--muted-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] enabled:cursor-pointer",
              d.isFuture && "opacity-40"
            )}
          >
            <span
              className={clsx(
                "mx-auto mb-1 flex h-[26px] w-[26px] items-center justify-center rounded-full text-[11px] font-bold",
                state === "full" && "bg-[var(--primary)] text-white",
                state === "part" &&
                  "bg-[var(--violet-soft)] text-[var(--primary-strong)]",
                state === "none" &&
                  "bg-[var(--muted)] text-[var(--muted-foreground)]"
              )}
              style={
                (selectedDate ? d.date === selectedDate : d.isToday)
                  ? { outline: "2px solid var(--primary)", outlineOffset: 2 }
                  : undefined
              }
            >
              {d.count}
            </span>
            {WEEK_LABELS[i]}
            <span className="block text-[9px]">{d.date.slice(5)}</span>
          </button>
        );
      })}
    </div>
  );
}
