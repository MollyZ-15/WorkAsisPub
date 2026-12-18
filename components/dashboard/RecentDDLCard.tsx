"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import dayjs from "dayjs";
import { CalendarDays, Pencil, EyeOff, Plus } from "lucide-react";
import Card from "@/components/ui/Card";
import PlanDialog from "@/components/taskbook/PlanDialog";
import { useTaskbook } from "@/lib/hooks/useTaskbook";
import { useGoalOptions } from "@/lib/hooks/useGoals";
import { usePathname } from "next/navigation";
import { modeFromPathname } from "@/lib/mode";
import { recentReminders } from "@/lib/taskbook/reminders";
import type { TaskbookCommand, TaskPlan } from "@/lib/taskbook/types";
import { createEntityId } from "@/lib/identity";

/**
 * 保存成功后的一句提示。今天到期的会落在「今日计划」,不在这张卡上重复出现;
 * 7 天窗口之外的则等它进窗口。
 */
function savedNotice(plan: TaskPlan, date: string): string {
  if (!plan.ddl) return "已保存到任务本。";
  const due = recentReminders([plan], date)[0]?.date;
  if (due === undefined) return "已保存到任务本，临近截止日期（7天内）会显示在近期 DDL。";
  return due === date ? "已保存到任务本，今天到期，已列在「今日计划」。" : "已保存到任务本，并加入近期 DDL。";
}

export default function RecentDDLCard({ date }: { date: string }) {
  const mode = modeFromPathname(usePathname());
  const taskbook = useTaskbook(mode);
  const goals = useGoalOptions(mode).filter(goal => goal.status === "active");
  const settings = useSWR<{ hidden: string[] }>("/api/settings/reminders", async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("提醒偏好加载失败");
    return res.json();
  });
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<TaskPlan | null>(null);
  const [creating, setCreating] = useState<TaskPlan | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const plans = taskbook.data?.document.plans ?? [];
  // 只留在途与逾期:今天到期的已经列在「今日计划」,两侧重复显示没有意义。
  const reminders = recentReminders(plans, date, taskbook.data?.appleEvents).filter(item => item.date !== date);
  const hidden = new Set(settings.data?.hidden ?? []);
  const visible = reminders.filter(item => !item.calendar || !hidden.has(item.plan.id));
  const hiddenCount = reminders.length - visible.length;
  const items = expanded ? reminders : visible.slice(0, 3);

  async function run(action: () => Promise<unknown>) {
    if (lock.current) throw new Error("请等待当前操作完成");
    lock.current = true; setBusy(true); setError("");
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : "操作失败，请重试"); throw err; }
    finally { lock.current = false; setBusy(false); }
  }
  const write = (command: TaskbookCommand) => run(() => taskbook.mutate(command));
  const hide = (id: string, value: boolean) => run(async () => {
    const res = await fetch("/api/settings/reminders", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, hidden: value }),
    });
    if (!res.ok) throw new Error("提醒偏好保存失败，请重试");
    await settings.mutate();
  });

  const loading = taskbook.isLoading || settings.isLoading;
  return <Card title="近期 DDL" className="min-w-0" right={
    <span className="flex flex-none items-center gap-2">
      {reminders.length > 0 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="text-[var(--primary)]">{expanded ? "收起" : "查看全部"}</button>}
      <button type="button" aria-label="添加DDL" title="添加DDL" disabled={busy || taskbook.isLoading || !taskbook.data}
        className="flex size-8 flex-none items-center justify-center rounded-lg text-[var(--primary)] hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:opacity-40"
        onClick={() => {
          setNotice(""); setError("");
          setCreating({ id: createEntityId("t"), title: "", notes: "", goal: null, parentId: null, state: "todo", ddl: true,
            schedule: { precision: "day", start: date, end: date } });
        }}><Plus size={16} aria-hidden="true" /></button>
    </span>
  }>
    {notice && <p role="status" className="mb-2 text-xs text-[var(--primary)]">{notice}</p>}
    {(error || taskbook.error || settings.error) && <p role="alert" className="text-xs text-red-600">
      {error || "提醒加载失败，请重试"} <button type="button" onClick={() => { void taskbook.refresh(); void settings.mutate(); }}>刷新</button>
    </p>}
    {!taskbook.error && !settings.error && !error && (loading ?
      <p role="status" className="text-xs text-[var(--muted-foreground)]">提醒加载中…</p> :
      !reminders.length && <p className="text-xs text-[var(--muted-foreground)]">暂无近期 DDL（今天到期的在「今日计划」）。点击右上角 + 加入DDL列表；日历同步的近期日程会自动显示。普通计划设置日期不会加入提醒。</p>)}
    <ul className="divide-y divide-[var(--border)]/50">
      {items.map(({ plan, calendar, date: due }) => {
        const isHidden = calendar && hidden.has(plan.id);
        const derived = plans.some(child => child.parentId === plan.id);
        return <li key={plan.id} className={`flex items-center gap-2 py-1.5 text-[13px] ${isHidden ? "text-[var(--muted-foreground)]" : ""}`}>
          {calendar ? <span aria-hidden="true" className="flex size-8 flex-none items-center justify-center text-[var(--muted-foreground)]"><CalendarDays size={15} /></span>
          : <button type="button" aria-label={`完成 ${plan.title}`} disabled={busy || derived}
            title={derived ? "完成状态由子计划决定" : "完成"}
            className="flex size-8 flex-none items-center justify-center disabled:opacity-40"
            onClick={() => void write({ kind: "state", id: plan.id, state: "done" }).catch(() => {})}>☐</button>}
          <span className={`w-24 flex-none text-xs tabular-nums ${!calendar && due < date ? "text-red-600" : "text-[var(--muted-foreground)]"}`}>
            {!calendar && due < date ? "逾期 " : ""}{due === date ? "今天" : due === dayjs(date).add(1, "day").format("YYYY-MM-DD") ? "明天" : `${Number(due.slice(5, 7))}月${Number(due.slice(8))}日`}{calendar ? " 日程" : ""}
          </span>
          <span className="min-w-0 flex-1 truncate" title={plan.title}>{plan.title}</span>
          {calendar ? <button type="button" disabled={busy || !settings.data} aria-label={`${isHidden ? "恢复" : "隐藏"} ${plan.title} 提醒`}
            className="flex min-h-8 min-w-8 flex-none items-center justify-center rounded-lg hover:bg-[var(--muted)]"
            onClick={() => void hide(plan.id, !isHidden).catch(() => {})}>
            {isHidden ? "恢复" : <EyeOff size={14} aria-hidden="true" />}
          </button> : <button type="button" disabled={busy} aria-label={`编辑 ${plan.title}`} title="编辑 / 改期"
            className="flex size-8 flex-none items-center justify-center rounded-lg hover:bg-[var(--muted)]"
            onClick={() => setEditing(plan)}><Pencil size={14} aria-hidden="true" /></button>}
        </li>;
      })}
    </ul>
    {!expanded && visible.length > 3 && <button type="button" className="mt-2 text-xs text-[var(--primary)]" onClick={() => setExpanded(true)}>还有 {visible.length - 3} 项，查看全部</button>}
    {hiddenCount > 0 && <p className="mt-2 text-xs text-[var(--muted-foreground)]">已隐藏 {hiddenCount} 项{!expanded && "，查看全部可恢复"}</p>}
    {editing && <PlanDialog plan={editing} goals={goals} onClose={() => setEditing(null)}
      hasChildren={plans.some(plan => plan.parentId === editing.id)}
      quantity={editing.contribution?.source.startsWith("quantity:")}
      synced={taskbook.data?.appleSynced?.includes(editing.id) || undefined}
      onDelete={() => write({ kind: "remove", id: editing.id })}
      onSave={plan => write({ kind: "edit", id: plan.id, patch: {
        title: plan.title, notes: plan.notes, schedule: plan.schedule, ddl: plan.ddl ?? false,
        ...(plan.goal?.rel !== editing.goal?.rel ? { goal: plan.goal } : {}),
        ...(plan.amount !== editing.amount ? { amount: plan.amount } : {}),
        ...(plan.quantityDate !== editing.quantityDate ? { quantityDate: plan.quantityDate } : {}),
      } })} />}
    {creating && <PlanDialog plan={creating} goals={goals} onClose={() => setCreating(null)} onSave={async plan => {
      await write({ kind: "create", plan });
      setNotice(savedNotice(plan, date));
    }} />}
  </Card>;
}
