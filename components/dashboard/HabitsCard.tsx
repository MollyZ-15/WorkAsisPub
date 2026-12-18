"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRef, useState } from "react";
import { Check, Plus } from "lucide-react";
import Card from "@/components/ui/Card";
import WeekRhythm from "./WeekRhythm";
import { useHabits, type HabitViewItem } from "@/lib/hooks/useHabits";
import type { WeekDay } from "@/lib/stats/week";
import HabitNoteDialog from "@/components/habits/HabitNoteDialog";
import { completionLockReason } from "@/lib/habits/completion-sources";
import { dueOn } from "@/lib/habits/frequency";

/** 卡片进入详情，独立圆圈按钮打卡/取消，SWR 乐观更新。 */
export default function HabitsCard({
  date,
  week,
  previousWeek = [],
  total,
}: {
  date: string;
  week: WeekDay[];
  previousWeek?: WeekDay[];
  total: number;
}) {
  const [selectedDate, setSelectedDate] = useState(date);
  const { habits, isLoading, error: loadError, check, uncheck } = useHabits(selectedDate);
  const [noteTarget, setNoteTarget] = useState<{ id: string; name: string; date: string } | null>(null);
  const [pending, setPending] = useState<{ id: string; done: boolean } | null>(null);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const previousSunday = previousWeek.at(-1)?.date;
  const showingPrevious = previousSunday !== undefined && selectedDate <= previousSunday;
  const switchingDisabled = pending !== null || noteTarget !== null;

  function selectDate(day: string) {
    setSelectedDate(day);
    setError(null);
  }

  const toggle = async (h: HabitViewItem) => {
    if (busy.current || noteTarget || completionLockReason(h.completionSources)) return;
    busy.current = true;
    setPending({ id: h.id, done: !h.doneToday });
    setError(null);
    try {
      if (h.doneToday) {
        await uncheck(h.id);
      } else {
        await check(h.id);
        if (h.promptForNote !== false) setNoteTarget({ id: h.id, name: h.name, date: selectedDate });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "打卡失败，请重试");
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  return (
    <Card
      title={selectedDate === date ? "今日打卡" : `${selectedDate} 打卡`}
      right={previousSunday && (
        <span role="group" aria-label="选择打卡周" className="inline-flex shrink-0 rounded-full bg-[var(--muted)] p-0.5 tracking-normal">
          {[
            { label: "上周", day: previousSunday, active: showingPrevious },
            { label: "本周", day: date, active: !showingPrevious },
          ].map(({ label, day, active }) => (
            <button
              key={label}
              type="button"
              aria-pressed={active}
              disabled={switchingDisabled}
              onClick={() => { if (!active) selectDate(day); }}
              className={clsx(
                "min-h-8 cursor-pointer rounded-full px-2.5 text-xs focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-60",
                active && "bg-[var(--card)] font-semibold text-[var(--primary-strong)]"
              )}
            >
              {label}
            </button>
          ))}
        </span>
      )}
    >
      <WeekRhythm days={showingPrevious ? previousWeek : week} total={total} selectedDate={selectedDate}
        disabled={switchingDisabled} onSelect={selectDate} />
      {loadError ? (
        <p role="alert" className="text-sm text-[var(--muted-foreground)]">打卡加载失败，请刷新重试。</p>
      ) : isLoading ? (
        <p className="text-sm text-[var(--muted-foreground)]">加载中…</p>
      ) : habits.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">
          还没有习惯。去<Link href="/habits" className="text-[var(--primary)] underline underline-offset-2">习惯打卡页</Link>添加，即可在这里打卡。
        </p>
      ) : (
        <div className="flex gap-2 overflow-x-auto">
          {habits.map((h) => {
            const saving = pending !== null && pending.id === h.id;
            const done = saving ? pending.done : h.doneToday;
            const due = dueOn(h, selectedDate);
            const lockReason = completionLockReason(h.completionSources);
            const action = done ? "取消打卡" : "打卡";
            return (
              <div
                key={h.id}
                className={clsx("relative isolate min-w-[64px] flex-1 rounded-[14px] bg-[var(--muted)] px-1.5 py-2 text-center text-[13px] font-semibold transition-colors hover:bg-[var(--violet-soft)]", !due && "opacity-60")}
              >
                <Link
                  href={`/habits/${encodeURIComponent(h.id)}?from=home`}
                  aria-label={`查看${h.name}详情`}
                  className="absolute inset-0 z-10 rounded-[14px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)]"
                />
                <button
                  type="button"
                  onClick={() => void toggle(h)}
                  disabled={pending !== null || noteTarget !== null || !!lockReason}
                  aria-busy={saving}
                  aria-pressed={done}
                  aria-label={lockReason || `${action}：${h.name}`}
                  title={lockReason || action}
                  className={clsx(
                    "relative z-20 mx-auto mb-1 flex h-11 w-11 items-center justify-center rounded-full transition-transform enabled:active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]",
                    done
                      ? "bg-[var(--primary)] text-white"
                      : "border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]"
                  )}
                >
                  {done ? (
                    <Check size={20} strokeWidth={3} />
                  ) : (
                    <Plus size={20} />
                  )}
                </button>
                {h.name}
                {!due && <span className="mt-1 block text-[11px] font-normal text-[var(--muted-foreground)]">非到期日</span>}
              </div>
            );
          })}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-[var(--muted-foreground)]">{error}</p>}
      {noteTarget && <HabitNoteDialog habitId={noteTarget.id} displayName={noteTarget.name} date={noteTarget.date} onClose={() => setNoteTarget(null)} />}
    </Card>
  );
}
