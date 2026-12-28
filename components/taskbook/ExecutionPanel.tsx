"use client";

import { useEffect, useRef, type ReactNode } from "react";
import dayjs from "dayjs";
import { calendarDays, calendarPlansOnDate } from "@/lib/plan-view";
import type { SchedulablePlan } from "@/lib/plan-view";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import HabitStrip from "./HabitStrip";
import WeekBoard from "./WeekBoard";
import MonthBoard from "./MonthBoard";
import type { MarkerKey } from "./CalendarPreview";

const toolBase =
  "rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
const tool = `${toolBase} min-h-8`;
const dayTool = `${toolBase} min-w-11 min-h-11`;
const panel = "rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3";

export default function ExecutionPanel<T extends SchedulablePlan>({
  exec,
  today,
  month,
  date,
  plans,
  overdue,
  habits,
  habitsError,
  busy,
  batchDate,
  onBatchDate,
  onNavigate,
  onBackToDay,
  onPickDate,
  onCreateDate,
  onReschedule,
  onManageHabits,
  renderPlan,
  detailHref,
  dayJournalHref,
  periodSummary,
  selectedDate,
  eventTimes,
  markerKey,
}: {
  exec: "today" | "week" | "month";
  today: string;
  month: string;
  date: string;
  plans: T[];
  overdue: T[];
  /** 这个域没有习惯这个概念就不传——面板据此不出「今日打卡」整节。传空数组会渲染出「暂无活跃习惯」的提示。 */
  habits?: HabitViewItem[];
  habitsError: boolean;
  busy: boolean;
  batchDate: string;
  onBatchDate: (date: string) => void;
  onTab: (exec: "today" | "week" | "month") => void;
  onNavigate: (patch: { month?: string; date?: string }) => void;
  /** 周/月视图头部:切回真正的今天安排 */
  onBackToDay: () => void;
  /** 周/月视图点日期:打开当日详情，保留当前日历 */
  onPickDate: (date: string) => void;
  onCreateDate?: (date: string) => void;
  onReschedule: (items: T[], date: string) => void;
  onManageHabits: () => void;
  onRecordEvent: () => void;
  renderPlan: (plan: T, compact?: boolean | "cell" | "row") => ReactNode;
  detailHref: (name: string) => string;
  /** 日视图上的「看当天日记」去处；不传则不出这个链接（该域没有日记这个概念） */
  dayJournalHref?: (date: string) => string;
  periodSummary?: ReactNode;
  selectedDate?: string;
  eventTimes?: Readonly<Record<string, string>>;
  /** 颜色键的出处；不传就用 plan.colorKey（见 CalendarPreview） */
  markerKey?: MarkerKey<T>;
}) {
  const pendingDateClick = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancelDateClick() {
    if (pendingDateClick.current !== null) clearTimeout(pendingDateClick.current);
    pendingDateClick.current = null;
  }
  useEffect(() => cancelDateClick, [exec, date, month, busy]);
  function pickCalendarDate(value: string, clickCount = 0) {
    cancelDateClick();
    // Keyboard activation stays immediate. Pointer clicks wait for a second click.
    if (!onCreateDate || clickCount === 0) onPickDate(value);
    else if (clickCount === 1) pendingDateClick.current = setTimeout(() => {
      pendingDateClick.current = null;
      onPickDate(value);
    }, 350);
  }
  function createCalendarDate(value: string) {
    cancelDateClick();
    if (!busy) onCreateDate?.(value);
  }
  const viewingToday = date === today;
  // 打钩的沉底：稳定排序，todo 保持原相对顺序在前。
  const dayItems = calendarPlansOnDate(plans, date).map((p, i) => [p, i] as const)
    .sort(([a, ai], [b, bi]) => Number(a.state === "done") - Number(b.state === "done") || ai - bi)
    .map(([p]) => p);
  const dayTasks = dayItems.filter(p => !p.importedEvent);
  const days = calendarDays(exec === "month" ? `${month}-01` : date, exec === "month" ? "month" : "week");
  const parents = new Set(plans.map(p => p.parentId));
  const contextPlans = plans.filter(p => p.schedule.precision === "day" && p.schedule.start <= days[days.length - 1] && p.schedule.end >= days[0] && (parents.has(p.id) || p.schedule.start !== p.schedule.end));

  function shiftDay(offset: -1 | 1) {
    onNavigate({ date: dayjs(date).add(offset, "day").format("YYYY-MM-DD") });
  }

  function boardHeader(view: "week" | "month") {
    const anchor = date;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm">
          {view === "month" ? month : `${dayjs(calendarDays(date, "week")[0]).format("M/D")}–${dayjs(calendarDays(date, "week")[6]).format("M/D")}`}
        </h3>
        <div className="flex gap-2">
          <button
            aria-label={`上一${view === "month" ? "月" : "周"}`}
            className={tool}
            onClick={() => {
              const target = view === "month" ? dayjs(`${month}-01`).subtract(1, "month") : dayjs(anchor).subtract(1, "week");
              const d = view === "month" ? target.date(Math.min(dayjs(anchor).date(), target.daysInMonth())) : target;
              onNavigate({
                date: d.format("YYYY-MM-DD"),
                month: d.format("YYYY-MM"),
              });
            }}
          >
            ‹
          </button>
          <button
            className={tool}
            onClick={() =>
              onNavigate({ date: today, month: today.slice(0, 7) })
            }
          >
            今天
          </button>
          <button
            aria-label={`下一${view === "month" ? "月" : "周"}`}
            className={tool}
            onClick={() => {
              const target = view === "month" ? dayjs(`${month}-01`).add(1, "month") : dayjs(anchor).add(1, "week");
              const d = view === "month" ? target.date(Math.min(dayjs(anchor).date(), target.daysInMonth())) : target;
              onNavigate({
                date: d.format("YYYY-MM-DD"),
                month: d.format("YYYY-MM"),
              });
            }}
          >
            ›
          </button>
        </div>
      </div>
    );
  }

  const dropPlan = (planId: string, day: string) => {
    const p = plans.find((p) => p.id === planId);
    if (p && p.state === "todo" && !busy) onReschedule([p], day);
  };

  return (
    <div className="space-y-4">
      {exec === "today" && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h3 aria-live="polite" className="text-sm font-medium">
            {dayjs(date).format("M月D日")} · 周{"日一二三四五六"[dayjs(date).day()]}
          </h3>
          <div className="flex gap-1">
            <button type="button" aria-label="上一天" className={dayTool} onClick={() => shiftDay(-1)}>‹</button>
            <button type="button" className={dayTool} onClick={onBackToDay}>今天</button>
            <button type="button" aria-label="下一天" className={dayTool} onClick={() => shiftDay(1)}>›</button>
          </div>
        </div>
      )}

      {exec !== "today" && periodSummary}

      {exec === "today" && (
        <>
          {habits !== undefined && (
          <section className={panel}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">
                {viewingToday
                  ? "今日打卡"
                  : `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日打卡`}
              </h3>
              <div className="flex items-center gap-2">
                {dayJournalHref !== undefined && (
                  <a
                    href={dayJournalHref(date)}
                    className="text-xs text-[var(--primary)] underline"
                  >
                    看当天日记
                  </a>
                )}
                <button className={tool} onClick={onManageHabits}>
                  管理习惯
                </button>
              </div>
            </div>
            {habitsError ? (
              <p role="alert" className="mt-2 text-xs text-red-600">
                习惯加载失败，请在习惯管理中重试。
              </p>
            ) : habits.length ? (
              <HabitStrip
                habits={habits}
                date={date}
                detailHref={detailHref}
              />
            ) : (
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                暂无活跃习惯；可在习惯管理中新建。
              </p>
            )}
          </section>
          )}
          <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">
              {viewingToday
                ? "今日事项"
                : `${dayjs(date).format("MM-DD")} · 周${"日一二三四五六"[dayjs(date).day()]} 事项`}
            </h3>
            <small className="text-[11px] text-[var(--muted-foreground)]">{`${dayTasks.filter(p => p.state === "done").length}/${dayTasks.length} 任务 · ${dayItems.length - dayTasks.length} 事件`}</small>
            </div>
            <div className="mt-2 min-w-0 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {dayItems.map((p) => renderPlan(p, "row"))}
            </div>
            {!dayItems.length && (
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                {viewingToday
                  ? "今天没有排期事项。使用上方「新增」创建任务。"
                  : "这一天没有排期事项。"}
              </p>
            )}
          </section>
          {viewingToday && overdue.length > 0 && (
            <details className={panel}>
              <summary className="cursor-pointer text-sm">
                之前没做的 ({overdue.length})
              </summary>
              <div className="my-2 flex flex-wrap items-center justify-end gap-2">
                <label className="text-xs">
                  批量改期至{" "}
                  <input
                    type="date"
                    value={batchDate}
                    onChange={(e) => onBatchDate(e.target.value)}
                    className={tool}
                  />
                </label>
                <button
                  className={tool}
                  disabled={
                    busy ||
                    !batchDate ||
                    !overdue.some((p) => p.schedule.precision === "day")
                  }
                  onClick={() => onReschedule(overdue, batchDate)}
                >
                  重新安排全部
                </button>
              </div>
              <div className="min-w-0 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                {overdue.map((p) => renderPlan(p, "row"))}
              </div>
            </details>
          )}
        </>
      )}

      {exec === "week" && (
        <section className="space-y-3">
          {boardHeader("week")}
          <WeekBoard
            eventTimes={eventTimes}
            days={calendarDays(date, "week")}
            today={today}
            selectedDate={selectedDate}
            plans={plans}
            busy={busy}
            onPickDate={pickCalendarDate}
            onCreateDate={onCreateDate ? createCalendarDate : undefined}
            onDropPlan={dropPlan}
            renderPlan={renderPlan}
            markerKey={markerKey}
          />
        </section>
      )}
      {exec === "month" && (
        <section className="space-y-3">
          {boardHeader("month")}
          <MonthBoard
            eventTimes={eventTimes}
            busy={busy}
            month={month}
            today={today}
            selectedDate={selectedDate}
            plans={plans}
            onPickDate={pickCalendarDate}
            onCreateDate={onCreateDate ? createCalendarDate : undefined}
            onDropPlan={dropPlan}
            renderPlan={renderPlan}
            markerKey={markerKey}
          />
          <section className="space-y-2">
            <h3 className="text-xs text-[var(--muted-foreground)]">
              月份计划
            </h3>
            <div className="min-w-0 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {plans
                .filter(
                  (p) =>
                    p.schedule.precision === "month" &&
                    p.schedule.start <= month &&
                    p.schedule.end >= month,
                )
                .map((p) => renderPlan(p, "row"))}
            </div>
          </section>
        </section>
      )}
      {exec !== "today" && <>
        {plans.some(p => p.schedule.precision === "none") && <section className="space-y-2">
          <h3 id="unscheduled" className="text-xs text-[var(--muted-foreground)]">未排期</h3>
          <div className="min-w-0">{plans.filter(p => p.schedule.precision === "none").map(p => renderPlan(p, "row"))}</div>
        </section>}
        {!!contextPlans.length && <section aria-label="跨期任务" className="space-y-2">
          <h3 className="text-xs text-[var(--muted-foreground)]">跨期任务</h3>
          {contextPlans.map(p => <div key={p.id}>{renderPlan(p, "row")}{parents.has(p.id) && <p className="px-2 text-[11px] text-[var(--muted-foreground)]">{p.title} · 仅时间跨度，不作为每日任务</p>}</div>)}
        </section>}
      </>}
    </div>
  );
}
