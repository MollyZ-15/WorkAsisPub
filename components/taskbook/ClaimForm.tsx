"use client";

import { useState } from "react";
import dayjs from "dayjs";
import type { GoalItem } from "@/lib/hooks/useGoals";
import type { Schedule } from "@/lib/taskbook/types";

const button =
  "min-h-10 rounded-xl border border-[var(--border)] px-3 py-2 text-xs hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]";

/** 领取极简气泡：时间 chips + 目标下拉，确认即一条原子 claim。 */
export default function ClaimForm({
  today,
  goals,
  defaultGoal = "",
  busy,
  onConfirm,
  onCancel,
}: {
  today: string;
  goals: GoalItem[];
  defaultGoal?: string;
  busy: boolean;
  onConfirm: (schedule: Schedule, goalRel: string | null) => void;
  onCancel: () => void;
}) {
  const [when, setWhen] = useState<"today" | "week" | "date">("today");
  const [date, setDate] = useState(today);
  const [goalRel, setGoalRel] = useState(defaultGoal);

  function confirm() {
    let schedule: Schedule;
    if (when === "today")
      schedule = { precision: "day", start: today, end: today };
    else if (when === "week") {
      const weekdayIndex = (dayjs(today).day() + 6) % 7;
      schedule = {
        precision: "day",
        start: today,
        end: dayjs(today)
          .add(6 - weekdayIndex, "day")
          .format("YYYY-MM-DD"),
      };
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      schedule = { precision: "day", start: date, end: date };
    }
    onConfirm(schedule, goalRel || null);
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 shadow-sm">
      <p className="text-[11px] text-[var(--muted-foreground)]">什么时候做？</p>
      <div className="flex flex-wrap gap-1">
        {(
          [
            ["today", "今天"],
            ["week", "本周"],
            ["date", "选日期"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={when === key}
            className={`${button} ${when === key ? "bg-[var(--muted)] font-semibold text-[var(--primary)]" : ""}`}
            onClick={() => setWhen(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {when === "date" && (
        <input
          aria-label="领取日期"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={button}
        />
      )}
      <p className="text-[11px] text-[var(--muted-foreground)]">挂到目标？</p>
      <select
        aria-label="领取到目标"
        value={goalRel}
        onChange={(e) => setGoalRel(e.target.value)}
        className={`${button} w-full`}
      >
        <option value="">不挂目标</option>
        {goals.map((g) => (
          <option key={g.rel} value={g.rel}>
            {g.title}
          </option>
        ))}
      </select>
      <div className="flex gap-2">
        <button
          className={`${button} bg-[var(--primary)] text-white`}
          disabled={busy}
          onClick={confirm}
        >
          领取
        </button>
        <button className={button} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}
