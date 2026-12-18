"use client";

import type { ReactNode } from "react";
import dayjs from "dayjs";
import clsx from "clsx";
import { calendarPlansOnDate } from "@/lib/plan-view";
import type { SchedulablePlan } from "@/lib/plan-view";
import CalendarPreview, { CalendarSpans, CalendarSpanLegend, type MarkerKey } from "./CalendarPreview";

const PLAN_MIME = "application/x-taskbook-plan";
/** Seven task-only columns; date selection and task scheduling stay in the parent. */
export default function WeekBoard<T extends SchedulablePlan>({
  days,
  today,
  plans,
  busy,
  onPickDate,
  onCreateDate,
  onDropPlan,
  selectedDate,
  eventTimes,
  markerKey,
}: {
  days: string[];
  today: string;
  plans: T[];
  busy: boolean;
  /** 列头点按:打开当日详情 */
  onPickDate: (date: string, clickCount?: number) => void;
  onCreateDate?: (date: string) => void;
  /** 事项拖入某列:父级据此发 schedule 命令 */
  onDropPlan: (planId: string, date: string) => void;
  renderPlan: (plan: T, compact: "cell") => ReactNode;
  selectedDate?: string;
  eventTimes?: Readonly<Record<string, string>>;
  markerKey?: MarkerKey<T>;
}) {
  return (
    <div className="min-w-0"><div role="region" aria-label="七列周历，可横向滚动" tabIndex={0} className="max-w-full overflow-x-auto overscroll-x-contain rounded-[14px] border border-[#f0edf6] bg-white p-1 md:p-2"><div className="grid grid-cols-[repeat(7,minmax(106px,1fr))] gap-[2px] md:gap-[3px]">
      {days.map((day) => (
        <WeekBoardDay
          key={day}
          date={day}
          today={today}
          plans={calendarPlansOnDate(plans, day)}
          allPlans={plans}
          busy={busy}
          onPickDate={onPickDate}
          onCreateDate={onCreateDate}
          onDropPlan={onDropPlan}
          selectedDate={selectedDate}
          eventTimes={eventTimes}
          markerKey={markerKey}
        />
      ))}
    </div></div><CalendarSpanLegend plans={plans} from={days[0]} to={days[days.length - 1]} markerKey={markerKey} /></div>
  );
}

function WeekBoardDay<T extends SchedulablePlan>({
  date,
  today,
  plans,
  allPlans,
  busy,
  onPickDate,
  onCreateDate,
  onDropPlan,
  selectedDate,
  eventTimes,
  markerKey,
}: {
  date: string;
  today: string;
  plans: T[];
  allPlans: T[];
  busy: boolean;
  onPickDate: (date: string, clickCount?: number) => void;
  onCreateDate?: (date: string) => void;
  onDropPlan: (planId: string, date: string) => void;
  selectedDate?: string;
  eventTimes?: Readonly<Record<string, string>>;
  markerKey?: MarkerKey<T>;
}) {
  const isToday = date === today;

  const drop = (e: {
    preventDefault: () => void;
    dataTransfer: { types: { includes: (t: string) => boolean }; getData: (t: string) => string };
  }) => {
    e.preventDefault();
    if (busy) return;
    if (e.dataTransfer.types.includes(PLAN_MIME)) {
      const id = e.dataTransfer.getData(PLAN_MIME);
      if (id) onDropPlan(id, date);
    }
  };

  return (
    <div
      data-date={date}
      onDoubleClick={event => {
        const control = (event.target as HTMLElement).closest("button, a, input, textarea, select");
        if (control && !control.hasAttribute("data-calendar-date")) return;
        if (!busy) onCreateDate?.(date);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(PLAN_MIME))
          e.preventDefault();
      }}
      onDrop={drop}
      className={clsx(
        "min-h-[72px] min-w-0 rounded-lg p-2",
        date === selectedDate ? "bg-[#f2eeff] shadow-[inset_0_0_0_1px_#bfb2f3]" : isToday && "bg-[#faf8ff]",
      )}
    >
      <button
        type="button"
        aria-label={`查看 ${date} 的安排`}
        aria-pressed={date === selectedDate}
        aria-current={isToday ? "date" : undefined}
        data-calendar-date
        title="查看当日安排"
        onClick={event => onCreateDate ? onPickDate(date, event.detail) : onPickDate(date)}
        className={clsx("mb-[7px] block min-h-8 w-full rounded-lg border-0 bg-transparent px-2.5 py-1 text-left text-[13px] font-semibold md:text-sm", isToday ? "text-[var(--primary-strong)] underline underline-offset-[5px]" : "text-[#504b60]")}
      >
        周{"日一二三四五六"[dayjs(date).day()]} · {Number(date.slice(8))}
      </button>
      <CalendarSpans plans={allPlans} date={date} week markerKey={markerKey} />
      {plans.slice(0, 3).map(p => <CalendarPreview key={p.id} plan={p} plans={allPlans} date={date} week busy={busy} eventTime={eventTimes?.[p.id]} onPickDate={onPickDate} markerKey={markerKey} />)}
      {plans.length > 3 && <button type="button" aria-label={`查看 ${date} 剩余 ${plans.length - 3} 项`} onClick={() => onPickDate(date)} className="min-h-6 w-full py-0.5 text-left text-[10px] text-[var(--primary-strong)]">+{plans.length - 3} 项</button>}
    </div>
  );
}
