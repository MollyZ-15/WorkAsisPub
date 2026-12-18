"use client";

import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import useSWR, { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import { refreshTaskbook } from "@/lib/hooks/refreshTaskbook";
import { parseMetricSource } from "@/lib/goals/metric-source";
import { ANY_GOAL_LINK } from "@/lib/domain-data";
import type { Domain } from "@/lib/mode";
import type { JournalEntry, JournalSeries } from "@/lib/goals/journal";
import RecordingForm from "./RecordingForm";
import ReuseChips, { seriesLastValue } from "./ReuseChips";
import TrendChart from "./TrendChart";
import QuantityProgressForm, { fetchQuantityProgress, type QuantityProgressData } from "./QuantityProgressForm";
import type { QuantityRecord } from "@/lib/quantities/history";
import { resolveTint } from "@/components/ui/tints";
import { sourceProgressSeries } from "@/lib/taskbook/source-progress";

type Entry = JournalEntry & { sourceHref: string };
interface Data { entries: Entry[]; series: JournalSeries[]; sourceRecords?: JournalEntry[]; nextOffset: number | null }
interface Row { name: string; value: string; unit: string; hint?: string }
const button = "min-h-10 rounded-xl border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-50";
const flatButton = "min-h-8 rounded-lg border border-[var(--border)] px-3 py-1 text-xs disabled:opacity-50";
const inputClass = "min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
async function fetchJournal(url: string): Promise<Data> {
  const response = await fetch(url, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "随记加载失败");
  if (url.includes("&history=all")) {
    let next = data.nextOffset;
    while (next != null) {
      const page = await fetchJournal(`${url.replace("&history=all", "")}&offset=${next}`);
      data.entries.push(...page.entries);
      next = page.nextOffset;
    }
    data.nextOffset = null;
  }
  return data;
}

export { TrendChart as JournalTrend };

interface JournalProps { goalRel?: string; metricSource?: string; allHref?: string; fullHistory?: boolean; from?: string; to?: string; legacy?: boolean; hideComposer?: boolean; taskSeries?: JournalSeries | JournalSeries[]; presentation?: "taskbook"; goalTargets?: Record<string, { id: string; title: string; iconTint?: string }>; onGoalNavigate?: (goalId: string) => void; domain?: Domain }

export function LegacyGoalJournal(props: JournalProps) { return <GoalJournal {...props} legacy />; }

export default function GoalJournal({ goalRel = "", metricSource, allHref, fullHistory = false, from, to, legacy = false, hideComposer = false, taskSeries, presentation, goalTargets = {}, onGoalNavigate, domain = "life" }: JournalProps) {
  const taskbook = presentation === "taskbook" && !legacy;
  hideComposer = hideComposer || taskbook;
  const metric = parseMetricSource(metricSource ?? "");
  const quantity = legacy && metric.kind === "quantity" && metric.terms.length === 1;
  const ledger = legacy;
  const [page, setPage] = useState(0);
  const endpoint = `/api/goals/journal?goal=${encodeURIComponent(goalRel)}&domain=${domain}&limit=${ledger ? fullHistory ? 100 : 3 : 4}${ledger && fullHistory ? "&history=all" : ""}${!ledger ? `&offset=${page * 4}` : ""}${from ? `&from=${encodeURIComponent(from)}` : ""}${to ? `&to=${encodeURIComponent(to)}` : ""}`;
  const { data, error, mutate } = useSWR<Data>(endpoint, fetchJournal);
  const quantityEndpoint = quantity ? `/api/goals/quantity-progress?goalRel=${encodeURIComponent(goalRel)}${fullHistory ? "" : "&limit=3"}` : null;
  const { data: progress, error: progressError, mutate: mutateProgress } = useSWR<QuantityProgressData>(quantityEndpoint, fetchQuantityProgress);
  const { mutate: revalidate } = useSWRConfig();
  const router = useRouter();
  const [older, setOlder] = useState<Entry[]>([]);
  const [next, setNext] = useState<number | null | undefined>(undefined);
  const [text, setText] = useState("");
  const [date, setDate] = useState(() => dayjs().format("YYYY-MM-DD"));
  const [targetGoalRel, setTargetGoalRel] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState<Entry | null>(null);
  const [selectedSeries, setSelectedSeries] = useState(0);
  const [tab, setTab] = useState<"note" | "progress">("note");
  const [filter, setFilter] = useState<"all" | "note" | "progress">("all");
  const [visible, setVisible] = useState(20);
  const [editingProgress, setEditingProgress] = useState<QuantityRecord | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const pending = useRef(false);
  const retry = useRef<{ payload: string; id: string } | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [viewing, setViewing] = useState<Entry | null>(null);
  useEffect(() => {
    if (taskbook && (editing || viewing) && !dialog.current?.open) dialog.current?.showModal();
  }, [taskbook, editing, viewing]);
  useEffect(() => {
    function close(event: PointerEvent | KeyboardEvent) {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      section.current?.querySelectorAll<HTMLDetailsElement>("details[data-menu][open]").forEach(menu => {
        if (event instanceof KeyboardEvent || !menu.contains(event.target as Node)) menu.open = false;
      });
    }
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  useEffect(() => {
    const el = textarea.current;
    if (el !== null) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }
  }, [text]);
  const entries = !ledger ? (data?.entries ?? []).slice(0, 4) : fullHistory ? [...(data?.entries ?? []), ...older] : (data?.entries ?? []).slice(0, 3);
  const nextOffset = next === undefined ? data?.nextOffset : next;
  const trends = [...(data?.series ?? []), ...sourceProgressSeries(data?.sourceRecords ?? [], !legacy ? taskSeries : undefined, goalRel ? {} : Object.fromEntries(Object.entries(goalTargets).map(([rel, goal]) => [rel, goal.title])))].filter(series => series.points.length > 0);
  const history = [
    ...entries.filter(entry => filter === "all" || (filter === "progress" ? !!entry.automatic : !entry.automatic)).map(entry => ({ kind: "note" as const, date: entry.date, id: entry.blockId ?? `${entry.source}:${entry.start}`, entry })),
    ...(quantity && filter !== "note" ? (progress?.records ?? []).map(entry => ({ kind: "progress" as const, date: entry.date, id: entry.id, entry })) : []),
  ].sort((a, b) => b.date.localeCompare(a.date) || (Date.parse(b.entry.createdAt ?? "") || 0) - (Date.parse(a.entry.createdAt ?? "") || 0) || a.id.localeCompare(b.id));
  const shown = history.slice(0, !ledger ? 4 : fullHistory ? visible : 3);
  const heading = <div className="flex flex-wrap items-center gap-2"><h2 className="text-xs font-semibold">记一笔</h2>{quantity && <div role="tablist" aria-label="记录类型" className="flex gap-1">{(["note", "progress"] as const).map(value => <button key={value} type="button" role="tab" aria-selected={tab === value} disabled={busy} className={flatButton} onClick={() => setTab(value)}>{value === "note" ? "随记" : "进度"}</button>)}</div>}</div>;

  async function refreshProgress() {
    if (quantityEndpoint) await mutateProgress(await fetchQuantityProgress(quantityEndpoint), { revalidate: false });
    await refreshTaskbook(revalidate, () => router.refresh());
    await revalidate(key => typeof key === "string" && (key.startsWith("/api/goals/") || key.startsWith("/api/goals?")));
  }

  async function refresh(saved = false) {
    setOlder([]); setNext(undefined);
    try { await mutate(await fetchJournal(endpoint), { revalidate: false }); setRefreshFailed(false); setMessage(saved ? "已保存到日记" : ""); }
    catch { setRefreshFailed(true); setMessage(saved ? "已保存，列表刷新失败。请点击刷新重试，不要重复保存。" : "列表刷新失败，请重试"); }
  }

  async function save(action: "create" | "edit" | "unlink" | "delete", entry?: Entry) {
    if (pending.current || refreshFailed) return;
    pending.current = true; setBusy(true); setMessage("");
    try {
      if ((action === "create" || action === "edit") && rows.some(row => !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(row.value.trim()))) throw new Error("请输入有效的十进制数值");
      const body = { action, goalRel: goalRel || entry?.targets.find(target => ANY_GOAL_LINK.test(target)) || "", date: entry ? entry.source.slice(-13, -3) : date, text,
        ...(action === "edit" ? { targetDate: date, ...(taskbook ? { targetGoalRel } : {}) } : {}),
        measurements: rows.map(row => ({ name: row.name, value: Number(row.value), unit: row.unit })),
        ...(entry ? { blockId: entry.blockId, snapshot: entry.snapshot } : {}),
      };
      const payload = JSON.stringify(body);
      if (!retry.current || retry.current.payload !== payload) retry.current = { payload, id: crypto.randomUUID() };
      const response = await fetch("/api/goals/journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, operationId: retry.current.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "保存失败");
      retry.current = null;
      if (action === "create" || action === "edit") { setText(""); setRows([]); setEditing(null); }
      if (taskbook && (action === "delete" || action === "unlink")) { setEditing(null); setViewing(null); }
      setConfirm(null);
      await refresh(true);
    } catch (err) { setMessage(err instanceof Error ? err.message : "操作失败，草稿已保留"); }
    finally { pending.current = false; setBusy(false); }
  }

  function updateRow(index: number, patch: Partial<Row>) {
    setRows(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  function edit(entry: Entry) {
    if (refreshFailed) return;
    setDate(entry.date); setTargetGoalRel(goalRel || entry.targets.find(target => ANY_GOAL_LINK.test(target)) || "");
    setMessage(""); setEditing(entry); setText(entry.text); setRows(entry.measurements.map(m => ({ ...m, value: String(m.value) })));
  }

  const editor = editing && <form onSubmit={event => { event.preventDefault(); void save("edit", editing); }} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold">编辑笔记</h2>
        <input aria-label="随记日期" type="date" required max={dayjs().format("YYYY-MM-DD")} value={date} disabled={busy} onChange={event => setDate(event.target.value)} className="min-h-8 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs" />
      </div>
      <textarea ref={textarea} aria-label="随记文字" placeholder="写点什么……" rows={1} value={text} disabled={busy} onChange={event => setText(event.target.value)} className={`${inputClass} w-full resize-none overflow-hidden`} />
      {taskbook && <><select aria-label="关联目标" disabled={busy} value={targetGoalRel} onChange={event => setTargetGoalRel(event.target.value)} className={`${inputClass} w-full`}><option value="">不关联目标（仅移除当前关联）</option>{[...new Set([...Object.keys(goalTargets), ...editing.targets.filter(target => ANY_GOAL_LINK.test(target))])].map(target => <option key={target} value={target}>{goalTargets[target]?.title ?? target}</option>)}</select><p className="text-xs text-[var(--muted-foreground)]">仅替换当前关联：{goalTargets[goalRel || editing.targets.find(target => ANY_GOAL_LINK.test(target)) || ""]?.title ?? (goalRel || editing.targets.find(target => ANY_GOAL_LINK.test(target)) || "无")}。其他目标关联保留；文字和数值同步到所有关联视图。日期更正不会搬移源日记原文。</p></>}
      {rows.map((row, index) => <div key={index} className={taskbook ? "grid min-w-0 grid-cols-1 gap-2 md:grid-cols-4" : "grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4"}>
        <input aria-label="数值名称" placeholder="名称" value={row.name} disabled={busy} onChange={event => updateRow(index, { name: event.target.value })} className={inputClass} />
        <input aria-label="数值" inputMode="decimal" placeholder={row.hint ? `上次 ${row.hint}` : "数值"} value={row.value} disabled={busy} onChange={event => updateRow(index, { value: event.target.value })} className={inputClass} />
        <input aria-label="单位" placeholder="单位（可空）" value={row.unit} disabled={busy} onChange={event => updateRow(index, { unit: event.target.value })} className={inputClass} />
        <button type="button" disabled={busy} className={flatButton} onClick={() => setRows(rows.filter((_, i) => i !== index))}>移除数值</button>
      </div>)}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={flatButton} disabled={busy} onClick={() => setRows([...rows, { name: "", value: "", unit: "" }])}>记数值</button>
        {!!data?.series?.length && <ReuseChips series={data.series} disabled={busy} onPick={s => setRows([...rows, { name: s.name, unit: s.unit, value: "", hint: seriesLastValue(s) }])} />}
        <button type="submit" className={`${flatButton} bg-[var(--primary)] text-white`} disabled={busy || (!text.trim() && !rows.length)}>{busy ? "保存中…" : editing ? "保存修改" : "保存随记"}</button>
        {editing && <button type="button" className={flatButton} disabled={busy} onClick={() => { setEditing(null); setText(""); setRows([]); }}>取消编辑</button>}
      </div>
      {!!rows.length && <p className="text-xs text-[var(--muted-foreground)]">仅相同名称与单位归为同一序列；不同含义请使用不同名称。修改名称不会重命名历史记录。</p>}
    </form>;
  const content = <>
    {!editing ? !hideComposer && <>
      <div hidden={quantity && tab !== "note"}><RecordingForm key={goalRel} independent={!ledger} initialDate={to} heading={heading} goalRel={goalRel || undefined} series={data?.series} domain={domain} onSaved={async () => { setOlder([]); setNext(undefined); await mutate(await fetchJournal(endpoint), { revalidate: false }); setRefreshFailed(false); setMessage(""); }} onBusyChange={setBusy} /></div>
      {quantity && <div hidden={tab !== "progress"}>{progress ? <QuantityProgressForm goalRel={goalRel} data={progress} heading={heading} onSaved={refreshProgress} onBusyChange={setBusy} /> : <>{heading}<p role="status" className="text-xs">{progressError ? "进度加载失败，不代表累计为零" : "进度加载中…"}</p><button type="button" className={flatButton} onClick={() => void mutateProgress()}>重新加载进度</button></>}</div>}
    </> : !taskbook && editor}
    {(message || error) && <p role="status" className="mt-2 text-xs">{message || "随记加载失败，请稍后重试"}</p>}
     {!ledger && <h3 className={taskbook ? "text-sm font-semibold" : "mt-4 text-sm font-semibold"}>我的碎碎念</h3>}
    {taskbook && !data && !error && <p role="status">随记加载中…</p>}
    {taskbook && error && <button type="button" className={flatButton} onClick={() => void mutate()}>重新加载</button>}
    {!ledger && data && !error && !shown.length && <p className="py-3 text-sm text-[var(--muted-foreground)]">这段时间还没有记录，写下第一条碎碎念吧。</p>}
    {refreshFailed && <button type="button" className={`${flatButton} mt-2`} disabled={busy} onClick={async () => {
      if (pending.current) return;
      pending.current = true; setBusy(true);
      try { await refresh(true); } finally { pending.current = false; setBusy(false); }
    }}>仅刷新列表</button>}
    {!taskbook && filter !== "progress" && tab === "note" && !!trends.length && <details className="mt-3"><summary className="cursor-pointer text-xs text-[var(--muted-foreground)]">数值趋势</summary><div className="mt-2 max-h-64 space-y-2 overflow-y-auto"><div className="flex flex-wrap gap-2">{trends.map((series, i) => <button key={JSON.stringify([series.name, series.unit])} type="button" className={flatButton} aria-pressed={i === (selectedSeries < trends.length ? selectedSeries : 0)} onClick={() => setSelectedSeries(i)}>{series.name} {series.unit}</button>)}</div><TrendChart series={trends[selectedSeries] ?? trends[0]} /></div></details>}
    {!taskbook && (history.length > 0 || allHref || quantity) && <div className="mt-3 flex items-center gap-2"><h3 className="text-xs font-semibold text-[var(--muted-foreground)]">历史记录</h3>{quantity && <select aria-label="历史筛选" disabled={busy} className="min-w-0 bg-transparent text-xs" value={filter} onChange={event => { setFilter(event.target.value as typeof filter); setVisible(20); }}><option value="all">全部</option><option value="note">随记</option><option value="progress">进度</option></select>}{allHref && <a className="ml-auto text-xs text-[var(--primary)]" href={`${allHref.split("#")[0]}#journal`}>查看全部</a>}</div>}
    {quantity && progressError && <p role="status" className="mt-2 text-xs">进度历史加载失败，当前列表可能不完整。<button type="button" onClick={() => void mutateProgress()}>重试加载</button></p>}
    {shown.length > 0 && <div className="mt-2 space-y-2">{shown.map(item => {
      if (item.kind === "progress") {
        const entry = item.entry;
        return <article key={`quantity:${entry.id}`} className="min-w-0 border-t border-[var(--border)] pt-2">
          <header className="flex items-center gap-2"><p className="min-w-0 flex-1 text-xs text-[var(--muted-foreground)]">{entry.date} · {entry.kind === "legacy-day" ? "历史日汇总" : entry.kind === "adjustment" ? "月度调整" : "进度"}</p>
            {(entry.canEditNote ?? entry.editable) && editingProgress?.id !== entry.id && <button type="button" disabled={busy} className="shrink-0 text-xs text-[var(--muted-foreground)] disabled:opacity-50" onClick={() => setEditingProgress(entry)}>编辑</button>}
          </header>{editingProgress?.id === entry.id && progress ? <QuantityProgressForm key={entry.id} goalRel={goalRel} data={progress} record={editingProgress} onCancel={() => setEditingProgress(null)} onSaved={refreshProgress} onBusyChange={setBusy} /> : <p className="my-2 break-words text-sm">{entry.value > 0 ? "+" : ""}{entry.value} {progress?.unit}{entry.note && ` · ${entry.note}`}</p>}{entry.source === "ai" && <p className="text-xs text-[var(--muted-foreground)]">AI 录入</p>}{entry.blockedReason && <p className="text-xs text-[var(--muted-foreground)]">{entry.blockedReason}</p>}
        </article>;
      }
      const entry = item.entry;
      return <article key={`note:${entry.source}:${entry.start}`} className="min-w-0 border-t border-[var(--border)] pt-2">
      <header className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-[var(--muted-foreground)]">{entry.date}{entry.eventId && <span className="ml-2">⚑ {entry.eventStart ? `${entry.eventStart}${entry.eventEnd && entry.eventEnd !== entry.eventStart ? ` ~ ${entry.eventEnd}` : ""}` : "事件未完成或已移除"}</span>}</p>
        {taskbook ? <button className="shrink-0 text-xs text-[var(--primary)] disabled:opacity-50" disabled={busy || refreshFailed} onClick={() => entry.editable ? edit(entry) : setViewing(entry)}>查看 / 编辑</button> : entry.editable && <button className="shrink-0 text-xs text-[var(--muted-foreground)] disabled:opacity-50" disabled={busy || refreshFailed} onClick={() => edit(entry)}>{entry.measurements.length ? "编辑数值 / 文字" : "编辑"}</button>}
        {!taskbook && <details data-menu className="relative shrink-0"><summary className="cursor-pointer text-xs text-[var(--muted-foreground)]">更多</summary><div className="absolute right-0 top-full z-20 mt-2 flex w-56 max-w-[calc(100vw-3rem)] flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg"><a className={flatButton} href={`/diary?date=${entry.source.slice(-13, -3)}`}>打开源日记</a>
          {entry.editable && <>{entry.sourceHref && <a className={flatButton} href={entry.sourceHref}>查看原文 · Obsidian</a>}{goalRel && <button className={flatButton} disabled={busy || refreshFailed} onClick={() => void save("unlink", entry)}>解除关联</button>}<button className={flatButton} disabled={busy || refreshFailed} onClick={() => setConfirm(entry)}>删除原文</button></>}
          {entry.eventId && <p className="w-full text-xs text-[var(--muted-foreground)]">笔记操作不修改或删除独立事件。</p>}
          {!entry.blockId && <p className="w-full text-xs text-[var(--muted-foreground)]">打开完整源日记，按摘录查找。</p>}
        </div></details>}
      </header>
      {taskbook && <div className="flex flex-wrap gap-1">{entry.targets?.filter(target => ANY_GOAL_LINK.test(target)).map(target => {
        const goal = goalTargets[target];
        const tint = resolveTint(goal?.iconTint);
        return goal && onGoalNavigate ? <button key={target} type="button" onClick={() => onGoalNavigate(goal.id)} style={{ color: tint.fg, background: tint.bg }} className="min-h-5 max-w-full break-words rounded border border-[var(--border)] px-1.5 py-px text-[10px]">{goal.title}</button> : <span key={target} className="text-xs text-[var(--muted-foreground)]">{goal?.title ?? target.replace(/^.*\//, "").replace(/\.md$/, "")}</span>;
      })}</div>}
      <p className="my-2 whitespace-pre-wrap break-words text-sm">{entry.excerpt}</p>
      {!!entry.revisions?.length && <details className="my-2 text-xs"><summary>修改历史（{entry.revisions.length}）</summary>{entry.revisions.map((snapshot, i) => <pre key={i} className="my-2 whitespace-pre-wrap break-words">{snapshot}</pre>)}</details>}
      {(entry.targets?.filter(target => ANY_GOAL_LINK.test(target)).length ?? 0) > 1 && <p className="text-xs text-[var(--muted-foreground)]">这条原文关联多个目标；编辑会同步到所有关联视图。</p>}
      {!!entry.measurements?.length && <div className="flex flex-wrap items-center gap-2">
        {entry.measurements.map((m, i) => <span key={i} className="rounded-md bg-[var(--muted)] px-2 py-1 text-xs">{m.name} {m.value} {m.unit}</span>)}
      </div>}
      {!taskbook && confirm === entry && <div className="mt-2 rounded-xl border border-[var(--border)] p-3"><p className="mb-2 text-sm">这会从日记删除整条原文，所有关联目标都会失去这条笔记。独立事件会保留。</p><button className={button} disabled={busy} onClick={() => void save("delete", entry)}>确认删除原文</button> <button className={button} onClick={() => setConfirm(null)}>取消</button></div>}
    </article>; })}</div>}
    {!legacy && <nav aria-label="碎碎念分页" className="mt-3 flex items-center gap-2"><button type="button" className={flatButton} disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>上一页</button><span className="text-xs">第 {page + 1} 页</span><button type="button" className={flatButton} disabled={data?.nextOffset == null || busy || !!error} onClick={() => setPage(page + 1)}>下一页</button></nav>}
    {legacy && fullHistory && history.length > visible && <button type="button" className={`${button} mt-3`} onClick={() => setVisible(visible + 20)}>加载更多记录</button>}
    {legacy && fullHistory && nextOffset != null && <button className={`${button} mt-3`} disabled={busy} onClick={async () => {
      if (pending.current) return;
      pending.current = true; setBusy(true);
      try { const page = await fetchJournal(`${endpoint}&offset=${nextOffset}`); setOlder([...older, ...page.entries]); setNext(page.nextOffset); }
      catch { setMessage("更早记录加载失败，请重试"); }
      finally { pending.current = false; setBusy(false); }
    }}>加载更早记录</button>}
  </>;
  const panelClass = "min-w-0 scroll-mt-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3";
  const current = editing ?? viewing;
  if (taskbook) return <div className="min-w-0 space-y-3">
    {/* 趋势图只在目标页出现:全局日/周/月视图范围太短,FIRE 月度序列永远只有一个点,趋势名不副实。 */}
    {!!goalRel && !!trends.length && <section aria-label="数值趋势" className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">数值趋势</h3><label className="text-xs">指标 <select aria-label="指标" className={`${inputClass} max-w-full`} value={selectedSeries < trends.length ? selectedSeries : 0} onChange={event => setSelectedSeries(Number(event.target.value))}>{trends.map((series, index) => <option key={index} value={index}>{series.name} · {series.unit}</option>)}</select></label></div>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">来源数量按日汇总，FIRE 按月汇总；手动测量独立展示 · 点选数值查看详情</p>
      <TrendChart series={trends[selectedSeries] ?? trends[0]} presentation="taskbook" />
    </section>}
    {(shown.length > 0 || !data || error || message || page > 0) && <section ref={section} aria-label="我的碎碎念" id={fullHistory ? "journal" : undefined} className={panelClass}>{content}</section>}
    {current && <dialog ref={dialog} aria-label="查看 / 编辑记录" onCancel={event => { if (busy) event.preventDefault(); else { setEditing(null); setViewing(null); setConfirm(null); } }} className="fixed inset-0 m-auto max-h-[calc(100dvh-24px)] w-[min(600px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 text-[var(--foreground)] backdrop:bg-black/30">
      <header className="mb-4 flex items-center justify-between"><h2 className="font-semibold">查看 / 编辑记录</h2><button type="button" className={flatButton} disabled={busy} onClick={() => { setEditing(null); setViewing(null); setConfirm(null); }}>关闭</button></header>
      {editing ? editor : <><p className="text-xs">{current.date} · 只读记录，请在源日记中修改</p><p className="my-3 whitespace-pre-wrap break-words">{current.text}</p>{current.measurements.map((m, i) => <p key={i}>{m.name} {m.value} {m.unit}</p>)}</>}
      {message && <p role="status" className="my-2 text-sm">{message}</p>}
      <div className="mt-4 flex flex-wrap gap-2"><a className={flatButton} href={`/diary?date=${current.source.slice(-13, -3)}`}>打开源日记</a>{current.editable && <>{current.sourceHref && <a className={flatButton} href={current.sourceHref}>查看原文 · Obsidian</a>}{goalRel && <button className={flatButton} disabled={busy || refreshFailed} onClick={() => void save("unlink", current)}>解除关联</button>}<button className={flatButton} disabled={busy || refreshFailed} onClick={() => setConfirm(current)}>删除原文</button></>}</div>
      {!!current.revisions?.length && <details className="mt-3 text-xs"><summary>修改历史（{current.revisions.length}）</summary>{current.revisions.map((revision, index) => <pre key={index} className="whitespace-pre-wrap break-words">{revision}</pre>)}</details>}
      {current.eventId && <p className="mt-2 text-xs">笔记操作不修改或删除独立事件。</p>}
      {confirm === current && <div className="mt-3"><p className="mb-2 text-sm">这会从日记删除整条原文，所有关联目标都会失去这条笔记。独立事件会保留。</p><button className={button} disabled={busy} onClick={() => void save("delete", current)}>确认删除原文</button> <button className={button} disabled={busy} onClick={() => setConfirm(null)}>取消</button></div>}
    </dialog>}
  </div>;
  return <section ref={section} id={fullHistory ? "journal" : undefined} className={panelClass}>{content}</section>;
}
