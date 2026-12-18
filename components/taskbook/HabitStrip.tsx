"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useSWRConfig } from "swr";
import { createHabitFactWriter } from "@/lib/habits/client-facts";
import { publishHabitFacts } from "@/lib/hooks/refreshTaskbook";
import type { HabitViewItem } from "@/lib/hooks/useHabits";
import IconChip from "@/components/ui/IconChip";
import { completionLockReason, completionSourceLabel } from "@/lib/habits/completion-sources";

/** 今日习惯扁条：一行放下，次数型点击即打卡，数量型显示当日累计并进详情录入。 */
export default function HabitStrip({
  habits,
  date,
  detailHref,
}: {
  habits: HabitViewItem[];
  /** 写入的打卡日期(日页可打卡任意日期)。 */
  date: string;
  detailHref: (name: string) => string;
}) {
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const [writeFact] = useState(() => createHabitFactWriter());
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function toggle(habit: HabitViewItem) {
    if (pending || completionLockReason(habit.completionSources)) return;
    setPending(habit.id);
    setError("");
    try {
      await writeFact(
        {
          name: habit.id,
          date,
          done: !habit.doneToday,
          expectedValue: habit.doneToday,
        },
        result => publishHabitFacts(mutate, () => router.refresh(), date, result),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "打卡失败");
    } finally {
      setPending(null);
    }
  }

  return (
    <div>
      <div className="mt-3 flex flex-wrap gap-2">
        {[...habits]
          .sort((a, b) => Number(a.doneToday) - Number(b.doneToday))
          .map((habit) => {
            const period =
              habit.periodTarget !== undefined && habit.periodCount !== undefined
                ? ` ${habit.periodCount}/${habit.periodTarget}`
                : "";
            if (habit.quantity) {
              return (
                <Link
                  key={habit.id}
                  href={detailHref(habit.id)}
                  className="flex min-h-9 items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs hover:bg-[var(--muted)]"
                >
                  <IconChip
                    name={habit.icon}
                    tint={habit.iconTint}
                    size={18}
                  />
                  {habit.name}
                  <span className="text-[var(--muted-foreground)]">
                    {habit.quantityTotal ?? 0} {habit.quantityUnit || habit.quantityName || "数量"}
                    {habit.completionSources?.length ? ` · 来源：${completionSourceLabel(habit.completionSources)}` : ""}
                  </span>
                </Link>
              );
            }
            return (
              <button
                key={habit.id}
                aria-pressed={habit.doneToday}
                disabled={pending !== null || !!completionLockReason(habit.completionSources)}
                title={completionLockReason(habit.completionSources) || undefined}
                aria-label={completionLockReason(habit.completionSources) ? `${habit.name}：${completionLockReason(habit.completionSources)}` : undefined}
                aria-busy={pending === habit.id}
                onClick={() => void toggle(habit)}
                className={`flex min-h-9 items-center gap-2 rounded-full border px-3 py-1.5 text-xs disabled:cursor-wait ${pending === habit.id ? "opacity-50" : ""} ${
                  habit.doneToday
                    ? "border-[var(--primary)] bg-[var(--muted)] text-[var(--primary)]"
                    : "border-[var(--border)] hover:bg-[var(--muted)]"
                }`}
              >
                <IconChip
                  name={habit.icon}
                  tint={habit.iconTint}
                  size={18}
                />
                {habit.name}
                <span className="text-[var(--muted-foreground)]">
                  {habit.doneToday ? "✓" : "○"}
                  {period}
                  {habit.completionSources?.length ? ` · 来源：${completionSourceLabel(habit.completionSources)}` : ""}
                </span>
              </button>
            );
          })}
      </div>
      {habits.some(h => h.completionSources?.length) && <p className="mt-2 text-[11px] text-[var(--muted-foreground)]">来源已完成的打卡不可手动取消，请到对应来源调整；备注仍可在详情编辑。</p>}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
