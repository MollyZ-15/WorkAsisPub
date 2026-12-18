"use client";

import Link from "next/link";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import { parseMetricSource } from "@/lib/goals/metric-source";
import { freqKind, freqLabel } from "@/components/habits/freq";
import { dueOn } from "@/lib/habits/frequency";
import IconChip from "@/components/ui/IconChip";

export default function RelatedHabits({ habits, today, source, detailHref }: {
  habits: HabitViewItem[];
  today: string;
  source?: string;
  sources?: string[];
  detailHref: (name: string) => string;
}) {
  const parsed = source === undefined ? undefined : parseMetricSource(source);
  return (
    <div className="mt-2 divide-y divide-[var(--border)]">
      {[...habits]
        .sort((a, b) => Number(a.doneToday) - Number(b.doneToday))
        .map((habit) => {
          const metering = (parsed?.kind === "habit" && parsed.terms.some(t => t.name === habit.id)) ||
            (parsed?.kind === "quantity" && parsed.terms.some(t => t.name === habit.quantity));
          const kind = habit.periodKind ?? freqKind(habit.freq);
          const count = habit.periodCount ?? (kind === "daily" ? Number(habit.doneToday) : kind === "weekly" ? habit.week.filter(Boolean).length : 0);
          const target = habit.periodTarget ?? (typeof habit.freq === "number" ? habit.freq : typeof habit.freq === "object" ? habit.freq.count ?? 1 : 1);
          const period = kind === "daily" ? "今日" : kind === "weekly" ? "本周" : "本月";
          const schedule = habit.weekdays?.length
            ? `每周${habit.weekdays.map(day => "一二三四五六日"[day]).join("、")}`
            : habit.monthdays?.length ? `每月${habit.monthdays.join("、")}号` : undefined;
          const status = dueOn(habit, today)
            ? habit.doneToday ? "今日已完成" : "今日待完成"
            : habit.doneToday ? "今日额外完成" : "今日无需打卡";
          return (
            <Link key={habit.id} href={detailHref(habit.id)} className="flex min-w-0 items-center gap-2 rounded-lg py-2 hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]">
              <IconChip name={habit.icon} tint={habit.iconTint} size={26} />
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <p className="truncate text-sm font-medium">{habit.name}</p>
                <span className="text-[11px] text-[var(--muted-foreground)]">{schedule ? `${schedule} · ${status}` : `${freqLabel(habit.freq)} · ${period} ${count}/${target}`}</span>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">{metering ? "计量来源" : "关联"}</span>
            </Link>
          );
        })}
    </div>
  );
}
