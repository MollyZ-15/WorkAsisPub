"use client";

import type { ReactNode } from "react";
import dayjs from "dayjs";
import clsx from "clsx";
import { datesOfMonth } from "@/lib/dates";
import { calendarPlansOnDate } from "@/lib/plan-view";
import type { SchedulablePlan } from "@/lib/plan-view";
import CalendarPreview, { CalendarSpans, CalendarSpanLegend, type MarkerKey } from "./CalendarPreview";

const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];
const PLAN_MIME = "application/x-taskbook-plan";

/**
 * 任务书 month tier 的月历:周一起 7 列网格,只画当月日期,每格显示当日事项
 * chip。点日期打开当日详情;桌面拖拽事项入格改期(schedule 命令,由父级发出)。
 */
export default function MonthBoard<T extends SchedulablePlan>({
  month,
  today,
  plans,
  onPickDate,
  onCreateDate,
  onDropPlan,
  selectedDate,
  busy = false,
  eventTimes,
  markerKey,
}: {
  month: string;
  today: string;
  plans: T[];
  /** 点日期:打开当日详情 */
  onPickDate: (date: string, clickCount?: number) => void;
  onCreateDate?: (date: string) => void;
  /** 事项拖入某格:父级据此发 schedule 命令 */
  onDropPlan: (planId: string, date: string) => void;
  renderPlan: (plan: T, compact: "cell") => ReactNode;
  selectedDate?: string;
  busy?: boolean;
  eventTimes?: Readonly<Record<string, string>>;
  markerKey?: MarkerKey<T>;
}) {
  const days = datesOfMonth(month);
  if (days.length === 0) return null;
  const leadBlanks = (dayjs(days[0]).day() + 6) % 7;
  return (
    <div className="min-w-0">
      <div data-weekday-labels className="mb-1 grid grid-cols-7 gap-[2px] md:gap-[3px]">
        {WEEKDAY_LABELS.map((label) => (
          <p
            key={label}
            className="text-center text-[10px] font-semibold text-[var(--muted-foreground)]"
          >
            {label}
          </p>
        ))}
      </div>
      <div role="region" aria-label="月历" tabIndex={0} className="max-w-full rounded-[14px] border border-[#f0edf6] bg-white p-1 md:p-2"><div className="grid auto-rows-[minmax(52px,auto)] grid-cols-7 gap-[2px] md:gap-[3px]">
        {Array.from({ length: leadBlanks }, (_, i) => (
          <div key={`blank-${i}`} data-calendar-blank className="min-h-[52px] rounded-lg bg-[#fcfbfd] p-[3px] md:p-[6px]" />
        ))}
        {days.map((day) => {
          const isToday = day === today;
          const dayPlans = calendarPlansOnDate(plans, day);
          return (
            <div
              key={day}
              data-date={day}
              onDoubleClick={event => {
                const control = (event.target as HTMLElement).closest("button, a, input, textarea, select");
                if (control && !control.hasAttribute("data-calendar-date")) return;
                if (!busy) onCreateDate?.(day);
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(PLAN_MIME)) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData(PLAN_MIME);
                if (id) onDropPlan(id, day);
              }}
              className={clsx(
                "min-h-[52px] min-w-0 rounded-lg p-[3px] md:p-[6px]",
                day === selectedDate ? "bg-[#f2eeff] shadow-[inset_0_0_0_1px_#bfb2f3]" : isToday && "bg-[#faf8ff]",
              )}
            >
              <button
                type="button"
                aria-label={`查看 ${day} 的安排`}
                aria-pressed={day === selectedDate}
                aria-current={isToday ? "date" : undefined}
                data-calendar-date
                title="查看当日安排"
                onClick={event => onCreateDate ? onPickDate(day, event.detail) : onPickDate(day)}
                className={clsx(
                  "mb-[7px] min-h-7 w-full rounded-lg border-0 bg-transparent px-2.5 py-1 text-left text-[13px] font-semibold md:text-sm",
                  isToday
                    ? "text-[var(--primary-strong)] underline underline-offset-[5px]"
                    : "text-[#504b60]",
                )}
              >
                {Number(day.slice(8))}
              </button>
              <CalendarSpans plans={plans} date={day} markerKey={markerKey} />
              {dayPlans.slice(0, 3).map(p => <CalendarPreview key={p.id} plan={p} plans={plans} date={day} busy={busy} eventTime={eventTimes?.[p.id]} onPickDate={onPickDate} markerKey={markerKey} />)}
              {dayPlans.length > 3 && <button type="button" aria-label={`查看 ${day} 剩余 ${dayPlans.length - 3} 项`} onClick={() => onPickDate(day)} className="min-h-[22px] w-full truncate py-px text-left text-[10px] text-[var(--primary-strong)] md:text-[11px]">+{dayPlans.length - 3} 项</button>}
            </div>
          );
        })}
        {Array.from({ length: (7 - (leadBlanks + days.length) % 7) % 7 }, (_, i) => <div key={`trailing-${i}`} data-calendar-blank className="min-h-[52px] rounded-lg bg-[#fcfbfd] p-[3px] md:p-[6px]" />)}
      </div></div>
      <CalendarSpanLegend plans={plans} from={days[0]} to={days[days.length - 1]} markerKey={markerKey} />
    </div>
  );
}
