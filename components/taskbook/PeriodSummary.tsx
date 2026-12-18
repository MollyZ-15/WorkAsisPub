"use client";

import type { TaskbookPeriodSummary } from "@/lib/taskbook/summary";
import { useHabitPeriodSummary } from "@/lib/hooks/useHabitPeriodSummary";
import { resolveTint } from "@/components/ui/tints";

const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

export default function PeriodSummary({ summary, view, onPickDate, goalNames, goalTints }: {
  summary: TaskbookPeriodSummary;
  view: "week" | "month";
  onPickDate: (date: string) => void;
  goalNames?: Readonly<Record<string, string>>;
  goalTints?: Readonly<Record<string, string | undefined>>;
}) {
  const habits = useHabitPeriodSummary(summary.from, summary.to);
  const percent = summary.ratio === null ? null : Math.round(summary.ratio * 100);
  return <section aria-label="周期摘要" className="mt-3 mb-4 grid min-w-0 grid-cols-1 items-center gap-[7px] rounded-xl border border-[var(--border)] bg-white px-[10px] py-[9px] text-xs text-[var(--foreground)] md:grid-cols-2 md:gap-[18px] md:px-3 md:py-2.5">
    <div className="min-w-0">
      <h3 className="text-xs font-semibold">{view === "week" ? "周" : "月"} · {shortDate(summary.from)}–{shortDate(summary.to)}</h3>
      <p className="my-[3px] flex flex-wrap gap-x-3 gap-y-[6px] md:my-1">
        <span>按完成日期 <b data-period-actual>{summary.actual}</b> 项</span>
        <span>本期待完成 <b data-period-remaining>{summary.remaining}</b> 项</span>
      </p>
      <p data-period-planned className="text-[11px] text-[var(--muted-foreground)]">安排完成 {summary.completed} / {summary.planned} 项 · 分母：本期安排的末级任务</p>
      {percent === null ? <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">无安排，不计算完成率</p> :
        <div role="progressbar" aria-label="本期安排完成率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-1 h-[5px] overflow-hidden rounded bg-[#e5dcf5] md:max-w-[220px]">
          <div className="h-full bg-[var(--primary)]" style={{ width: `${percent}%` }} />
        </div>}
      {summary.unknownCompletionDates > 0 && <p className="mt-1 text-[10px] text-[var(--muted-foreground)]">历史完成日期未知 {summary.unknownCompletionDates} 项（全部日期），未计入本期实际完成</p>}
    </div>
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {habits.error ? <p role="alert" className="text-[11px] text-[var(--muted-foreground)]">习惯统计加载失败 · <button type="button" className="min-h-8 text-[var(--primary-strong)] underline" onClick={() => { void habits.mutate().catch(() => {}); }}>重试</button></p> :
          habits.isLoading ? <p role="status" className="text-[11px] text-[var(--muted-foreground)]">习惯统计加载中</p> :
            habits.data?.habits.length ? <ul role="list" aria-label="本期习惯统计" className="contents">
              {habits.data.habits.map(habit => <li key={habit.id} title="实际/应打卡次数；应打卡次数按当前规则回算所选完整区间，非历史规则；约表示跨频次折算" className="max-w-full break-words rounded-xl bg-[#f5f3fa] px-2 py-[3px] text-[11px] [overflow-wrap:anywhere]">
                {`${habit.name} · ${habit.count}/${habit.targetApproximate ? "约" : ""}${habit.target ?? "未知"}次${habit.quantity ? ` · ${habit.quantity.total} ${habit.quantity.unit ?? "（单位未知）"}` : ""}`}
                {habit.deleted ? "（已删除）" : habit.archived ? "（已归档）" : ""}
              </li>)}
            </ul> : <p className="text-[11px] text-[var(--muted-foreground)]">本期暂无习惯记录</p>}
        {summary.goalGains.length > 0 && <ul role="list" aria-label="本期目标贡献" className="contents">
          {summary.goalGains.map(gain => {
            const tint = resolveTint(goalTints?.[gain.goalRel]);
            return <li key={JSON.stringify([gain.goalRel, gain.source, gain.unit])} title={gain.source} style={{ color: tint.fg, background: tint.bg }} className="max-w-full break-words rounded-xl px-2 py-[3px] text-[11px] [overflow-wrap:anywhere]">
              {`${goalNames?.[gain.goalRel] ?? gain.goalRel} +${gain.value}${gain.unit ?? "（单位未知）"}`}
            </li>;
          })}
        </ul>}
      </div>
      <p className="mt-1 text-xs [overflow-wrap:anywhere] md:mt-[5px]">{summary.next ? <>
        最近待办 · {shortDate(summary.next.date)} {summary.next.plan.title}{" "}
        <button type="button" aria-label="查看最近待办" className="min-h-8 px-0.5 text-[11px] text-[var(--primary-strong)] underline focus-visible:outline-2" onClick={() => onPickDate(summary.next!.date)}>查看</button>
      </> : summary.remaining ? "本期仍有待办，尚未指定执行日期" : summary.planned ? "本期安排已完成" : summary.actual ? "本期无安排，有完成记录" : "本期暂无安排"}</p>
    </div>
  </section>;
}
