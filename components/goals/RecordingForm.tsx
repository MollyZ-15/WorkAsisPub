"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import dayjs from "dayjs";
import { useGoalOptions, type GoalOption } from "@/lib/hooks/useGoals";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import { createEntityId } from "@/lib/identity";
import { buildEventFactRequest } from "@/components/events/event-form";
import { parseMetricSource } from "@/lib/goals/metric-source";
import type { JournalSeries } from "@/lib/goals/journal";
import { createGoalRecordingWriter } from "./recording-writer";
import ReuseChips, { seriesLastValue } from "./ReuseChips";
import type { Domain } from "@/lib/mode";
import { dialogAction } from "@/components/ui/DialogHeader";

const input = "min-w-0 rounded-lg border border-[var(--border)] bg-transparent p-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
const button = "min-h-8 rounded-lg border border-[var(--border)] px-3 py-1 text-xs disabled:opacity-50";

async function fetchSeriesList(url: string): Promise<JournalSeries[]> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("历史指标加载失败");
  const data = await res.json();
  return Array.isArray(data.series) ? data.series : [];
}

export default function RecordingForm({ goalRel, goals: providedGoals, independent = false, initialDate, today = dayjs().format("YYYY-MM-DD"), series = [], heading, onSaved, onBusyChange, active = true, associationValue, onAssociationChange, textValue, onTextChange, presentation = "inline", actionsTarget, onCancel, domain = "life" }: {
  goals?: GoalOption[];
  goalRel?: string; independent?: boolean; initialDate?: string; today?: string; presetType?: string; series?: JournalSeries[];
  onSaved?: () => Promise<void>; onBusyChange?: (busy: boolean) => void;
  heading?: ReactNode;
  active?: boolean; associationValue?: string; onAssociationChange?: (rel: string) => void;
  textValue?: string; onTextChange?: (text: string) => void;
  presentation?: "inline" | "dialog";
  actionsTarget?: HTMLElement | null;
  onCancel?: () => void;
  domain?: Domain;
}) {
  const allGoals = useGoalOptions(domain, !providedGoals);
  const goals = providedGoals ?? allGoals;
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const writer = useRef(createGoalRecordingWriter());
  const pending = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [date, setDate] = useState(initialDate && initialDate < today ? initialDate : today);
  const [localText, setLocalText] = useState("");
  const text = textValue ?? localText;
  const setText = onTextChange ?? setLocalText;
  const [rows, setRows] = useState<Array<{ name: string; value: string; unit: string; hint?: string }>>([]);
  const [expanded, setExpanded] = useState(false);
  const [start, setStart] = useState(today);
  const [title, setTitle] = useState("");
  const [end, setEnd] = useState("");
  const [peopleText, setPeople] = useState("");
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [message, setMessage] = useState("");
  const [localAssociation, setLocalAssociation] = useState(goalRel ?? "");
  const association = associationValue ?? localAssociation;
  const setAssociation = onAssociationChange ?? setLocalAssociation;
  // 历史指标复用:外部没传 series 时按当前关联目标自取(任务书「新增→记录」走这里)。
  const seriesRel = goalRel ?? (independent ? association : "");
  const { data: fetchedSeries } = useSWR(!series.length && seriesRel ? `/api/goals/journal?goal=${encodeURIComponent(seriesRel)}&limit=1` : null, fetchSeriesList);
  const reused = series.length ? series : fetchedSeries ?? [];
  const listId = useId();
  function reuse(s: JournalSeries) {
    setRows([...rows, { name: s.name, unit: s.unit, value: "", hint: seriesLastValue(s) }]);
  }
  useEffect(() => {
    const field = textarea.current;
    if (active && field) { field.style.height = "auto"; field.style.height = `${field.scrollHeight}px`; }
  }, [active, text]);
  const goal = goals.find(g => g.rel === goalRel);
  const metric = parseMetricSource(goal?.metric?.source ?? "");
  const type = metric.kind === "event" ? metric.terms[0].name : "goal-event";
  async function save() {
    if (pending.current) return;
    pending.current = true; setBusy(true); onBusyChange?.(true); setMessage("");
    try {
      if (rows.some(r => !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(r.value.trim()))) throw new Error("请输入有效的十进制数值");
      const eventTitle = title || text.trim().split("\n")[0] || goal?.title || "事件";
      const event = expanded && !independent ? buildEventFactRequest({ id: createEntityId("e"), type, title: eventTitle, start, multiDay: !!end, end, peopleText, note: text }) : undefined;
      if (event && "error" in event) throw new Error(event.error);
      setRetrying(true);
      await writer.current({ goalRel: goalRel ?? association, date, text: text || (expanded ? eventTitle : ""), measurements: rows.map(r => ({ name: r.name, value: Number(r.value), unit: r.unit })), event }, async () => {
        await refreshTaskbook(mutate, () => router.refresh());
        await mutate(key => typeof key === "string" && key.startsWith("/api/events?"));
        await mutate(key => typeof key === "string" && key.startsWith("/api/goals/journal?"));
        await onSaved?.();
      });
      setRetrying(false); setText(""); setRows([]); setStart(today); setTitle(""); setEnd(""); setPeople(""); setExpanded(false); setMessage("已保存到日记");
      if (textarea.current) textarea.current.style.height = "auto";
    } catch (error) { setRetrying(writer.current.hasPending()); setMessage(`${error instanceof Error ? error.message : "保存失败"}。草稿已保留；重试会继续同一条记录。`); }
    finally { pending.current = false; setBusy(false); onBusyChange?.(writer.current.hasPending()); }
  }
  if (presentation === "dialog") {
    const field = "min-w-0 w-full rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-[7px] text-base md:text-xs focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
    const formId = `${listId}-record`;
    const actions = <>
      {onCancel && <button type="button" disabled={busy || retrying} onClick={onCancel} className={dialogAction.neutral}>取消</button>}
      <button type="submit" form={formId} disabled={busy || (!text.trim() && !rows.length)} className={dialogAction.primary}>{busy ? "保存中…" : retrying ? "重试保存与刷新" : "保存记录"}</button>
    </>;
    return <form id={formId} className="text-xs" onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset disabled={busy || retrying} className="grid min-w-0 gap-3 md:gap-3.5">
        {independent && !goalRel && <label className="grid gap-1.5">关联目标
          <select aria-label="关联目标" value={association} onChange={e => setAssociation(e.target.value)} className={field}><option value="">不关联目标</option>{goals.map(g => <option key={g.rel} value={g.rel}>{g.title}</option>)}</select>
        </label>}
        <label className="grid gap-1.5">备注（可选）
          <textarea ref={textarea} aria-label="随记文字" placeholder="记下过程、感受或下一步" rows={1} value={text} onChange={e => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${e.target.scrollHeight}px`; }} className={`${field} resize-none overflow-hidden leading-normal`} />
        </label>
        <div className="grid gap-3">
          <label className="grid gap-1.5">记录日期
            <input aria-label="随记日期" required type="date" max={today} value={date} onChange={e => setDate(e.target.value)} className={field} />
          </label>
          <div>
            <div className="flex items-center justify-between gap-2"><span>测量数值（可选）</span><button type="button" className={button} onClick={() => setRows([...rows, { name: "", value: "", unit: "" }])}>添加数值</button></div>
            <div className="mt-2"><ReuseChips series={reused} onPick={reuse} /></div>
            {rows.map((row, index) => <div key={index} className="mt-2 grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,.7fr)_28px] gap-1.5">
              {(["name", "value", "unit"] as const).map((key, i) => <input key={key} list={key === "name" ? listId : undefined} aria-label={["数值名称", "数值", "单位"][i]} placeholder={key === "value" && row.hint ? `上次 ${row.hint}` : ["名称", "数值", "单位"][i]} inputMode={key === "value" ? "decimal" : "text"} value={row[key]} onChange={e => setRows(rows.map((r, j) => j === index ? { ...r, [key]: e.target.value } : r))} className={`${field} max-md:px-[5px]`} />)}
              <button type="button" aria-label="移除数值" className="rounded-lg border border-[var(--border)] p-0.5" onClick={() => setRows(rows.filter((_, j) => j !== index))}>×</button>
            </div>)}
            <datalist id={listId}>{reused.map(s => <option key={s.name} value={s.name} />)}</datalist>
          </div>
        </div>
      </fieldset>
      {message && <p role="status" className="mt-3 text-xs">{message}</p>}
      {actionsTarget ? createPortal(actions, actionsTarget) : actionsTarget === undefined && <div className="mt-3 flex justify-end gap-2">{actions}</div>}
    </form>;
  }
  return <form className="space-y-2" onSubmit={e => { e.preventDefault(); void save(); }}>
    <fieldset disabled={busy || retrying} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">{heading ?? <h2 className="text-xs font-semibold">记一笔</h2>}<input aria-label="随记日期" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} className={`${input} max-w-40 !py-1 !text-xs`} /></div>
      {independent && !goalRel && <select aria-label="关联目标" value={association} onChange={e => setAssociation(e.target.value)} className={input}><option value="">不关联目标</option>{goals.map(g => <option key={g.rel} value={g.rel}>{g.title}</option>)}</select>}
      <textarea ref={textarea} aria-label="随记文字" placeholder="写点什么……" rows={1} value={text} onChange={e => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${e.target.scrollHeight}px`; }} className={`${input} block w-full resize-none overflow-hidden`} />
    </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || retrying} className={button} onClick={() => setRows([...rows, { name: "", value: "", unit: "" }])}>＃数值</button>
        {!independent && <button type="button" disabled={busy || retrying} aria-expanded={expanded} aria-pressed={expanded} className={button} onClick={() => { setExpanded(!expanded); if (!expanded) setStart(date); }}>⚑事件</button>}
        <button type="submit" disabled={busy || (!text.trim() && !rows.length && !expanded)} className={`${button} ml-auto bg-[var(--primary)] text-white`}>{busy ? "保存中…" : retrying ? "重试保存与刷新" : "保存"}</button>
      </div>
    {!!reused.length && <div><ReuseChips series={reused} disabled={busy || retrying} onPick={reuse} /><datalist id={listId}>{reused.map(s => <option key={s.name} value={s.name} />)}</datalist></div>}
    {(rows.length > 0 || expanded) && <fieldset disabled={busy || retrying} className="min-w-0 space-y-2">
      {rows.map((row, index) => <div key={index} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(["name", "value", "unit"] as const).map((field, i) => <input key={field} list={field === "name" ? listId : undefined} aria-label={["数值名称", "数值", "单位"][i]} placeholder={field === "value" && row.hint ? `上次 ${row.hint}` : ["名称", "数值", "单位"][i]} inputMode={field === "value" ? "decimal" : "text"} value={row[field]} onChange={e => setRows(rows.map((r, j) => j === index ? { ...r, [field]: e.target.value } : r))} className={input} />)}
        <button type="button" className={button} onClick={() => setRows(rows.filter((_, j) => j !== index))}>移除数值</button>
      </div>)}
      {expanded && <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs">事件标题（可选）<input className={`${input} w-full`} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="text-xs">开始日期<input aria-label="事件开始日期" type="date" value={start} onChange={e => setStart(e.target.value)} className={`${input} w-full`} /></label>
        <label className="text-xs">结束日期（可选）<input aria-label="事件结束日期" type="date" min={start} value={end} onChange={e => setEnd(e.target.value)} className={`${input} w-full`} /></label>
        <label className="text-xs">和谁（逗号分隔）<input value={peopleText} onChange={e => setPeople(e.target.value)} className={`${input} w-full`} /></label>
        <p className="text-xs text-[var(--muted-foreground)] sm:col-span-2">仅关联本目标；可记录未来行程，不改变日记日期。{metric.kind === "event" ? "按开始日期计入目标周期，多日只计一次。" : "作为贡献记录，不改变主指标。"}</p>
      </div>}
    </fieldset>}
    {message && <p role="status" className="text-xs">{message}</p>}
  </form>;
}
