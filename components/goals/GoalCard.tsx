"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gift, Pencil, Star } from "lucide-react";
import { modeFromPathname, modePath } from "@/lib/mode";
import IconChip from "@/components/ui/IconChip";
import GoalSourceLabel from "@/components/goals/GoalSourceLabel";
import { metricDescription } from "@/lib/goals/describe";
import { parseMetricSource, progressUnit } from "@/lib/goals/metric-source";
import type { GoalItem } from "@/lib/hooks/useGoals";

/** 全部目标的响应式列表行,主体进入任务书,编辑独立操作。 */
export default function GoalCard({
  goal,
  onEdit,
}: {
  goal: GoalItem;
  /** 传入时右缘显示编辑按钮。 */
  onEdit?: () => void;
}) {
  const mode = modeFromPathname(usePathname());
  const pct = Math.round(goal.progress.value * 100 + 1e-6);
  const barPct = Math.max(0, Math.min(pct, 100));
  const direction = goal.mode === "direction";
  const done = goal.status === "done";
  const unit = goal.metric ? progressUnit(parseMetricSource(goal.metric.source)) : "";
  const suffix = unit ? ` ${unit}` : "";
  const amount = direction
    ? `累计 ${goal.progress.current}${suffix}`
    : goal.progress.target > 0 && goal.metric?.source !== "manual"
      ? `${goal.progress.current}/${goal.progress.target}${suffix}`
      : "";
  return (
    <div className={`relative flex items-center gap-2 px-3 transition-colors hover:bg-[var(--muted)]/50 sm:px-4 lg:gap-4 ${done ? "bg-[var(--muted)]/30 text-[var(--muted-foreground)]" : ""}`}>
      <Link
        href={`${modePath(mode, "/taskbook")}?goal=${encodeURIComponent(goal.rel)}`}
        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-lg py-4 outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] lg:grid-cols-[minmax(0,1fr)_44px_130px_180px] lg:gap-x-4"
      >
        <div className="col-span-2 flex min-w-0 items-start gap-2.5 pr-12 lg:col-span-1 lg:pr-0">
          <IconChip name={goal.icon ?? "target"} tint={goal.iconTint} size={30} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="break-words text-[13px] font-semibold [overflow-wrap:anywhere]">{goal.title}</span>
              {done && <span className="rounded bg-[var(--muted)] px-1.5 py-0.5 text-[10px] font-medium">已完成</span>}
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-[var(--muted-foreground)] [overflow-wrap:anywhere]">
              {goal.year} · {direction ? "方向型" : <GoalSourceLabel source={metricDescription(goal.metric)} />}
            </p>
          </div>
        </div>
        <span className={`${goal.priority ? "flex" : "hidden lg:flex"} col-start-2 row-start-2 min-h-3 items-center justify-end gap-0.5 lg:col-start-auto lg:row-start-auto lg:justify-start`} aria-label={`优先级 ${goal.priority ?? 0}`}>
          {Array.from({ length: goal.priority ?? 0 }, (_, i) => (
            <Star key={i} size={11} className="fill-[#F5B82E] text-[#F5B82E]" />
          ))}
        </span>
        <span className={`${goal.reward ? "block" : "hidden lg:block"} col-start-1 row-start-2 min-w-0 lg:col-start-auto lg:row-start-auto`}>
          {goal.reward && (
            <span className="inline-flex max-w-full items-start gap-1 rounded-md bg-[#FBF3DC] px-2 py-1 text-[10.5px] leading-relaxed text-[#967016]">
              <Gift size={12} className="mt-0.5 flex-none" />
              <span className="[overflow-wrap:anywhere]">{goal.reward}</span>
            </span>
          )}
        </span>
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-[11px] tabular-nums">
            <span className="text-[var(--muted-foreground)]">{amount || "完成度"}</span>
            {!direction && <span className="font-semibold">{pct}%</span>}
          </div>
          {!direction && (
            <div role="progressbar" aria-label={`${goal.title}完成进度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={barPct} aria-valuetext={`${pct}%`} className="progress-track mt-1.5 h-1 overflow-hidden rounded-full">
              <div className={`h-full rounded-full ${done ? "bg-[var(--muted-foreground)]/40" : "bg-[var(--primary)]"}`} style={{ width: `${barPct}%` }} />
            </div>
          )}
        </div>
      </Link>
      {onEdit !== undefined && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`编辑「${goal.title}」`}
          className="absolute right-2 top-2.5 flex min-h-11 min-w-11 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] lg:static"
        >
          <Pencil size={15} />
        </button>
      )}
    </div>
  );
}
