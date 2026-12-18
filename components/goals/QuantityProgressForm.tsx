"use client";

import { useRef, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import type { QuantityRecord } from "@/lib/quantities/history";
import type { QuantitySyncConfig } from "@/lib/quantities/definitions";

export interface QuantityProgressData {
  records: QuantityRecord[];
  total: number;
  monthTotals: Record<string, number>;
  unit: string;
  allowNegative: boolean;
  mode: "manual" | "sync";
  sync?: QuantitySyncConfig | null;
}

export async function fetchQuantityProgress(url: string): Promise<QuantityProgressData> {
  const response = await fetch(url, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "进度加载失败");
  return data;
}

const input = "min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
const button = "min-h-8 rounded-lg border border-[var(--border)] px-3 py-1 text-xs disabled:opacity-50";

export default function QuantityProgressForm({ goalRel, data, today = dayjs().format("YYYY-MM-DD"), initialMonth, heading, onSaved, onBusyChange, record, onCancel }: {
  goalRel: string; data: QuantityProgressData; today?: string; initialMonth?: string; heading?: ReactNode;
  onSaved: () => Promise<void>; onBusyChange?: (busy: boolean) => void;
  record?: QuantityRecord; onCancel?: () => void;
}) {
  const [mode, setMode] = useState<"add" | "adjust-month">(initialMonth ? "adjust-month" : "add");
  const [date, setDate] = useState(record?.date ?? initialMonth ?? today);
  const [value, setValue] = useState(record ? String(record.value) : "");
  const [note, setNote] = useState(record?.note ?? "");
  const [expectedTotal, setExpectedTotal] = useState(data.monthTotals[(initialMonth ?? today).slice(0, 7)] ?? 0);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [savedPending, setSavedPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<{ body: string; saved: boolean } | null>(null);
  const inFlight = useRef(false);
  const monthTotal = data.monthTotals[date.slice(0, 7)] ?? 0;
  const validValue = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value));
  const delta = Number(value) - expectedTotal;
  const canEditValue = record ? (record.canEditValue ?? record.editable) && data.mode !== "sync" : data.mode === "manual";

  async function save() {
    if (inFlight.current || conflict || (record ? !(record.canEditNote ?? record.editable) : !canEditValue)) return;
    inFlight.current = true; setBusy(true); onBusyChange?.(true); setMessage("");
    try {
      if (!pending.current) {
        if (canEditValue && (!validValue || (mode === "add" && record?.kind !== "adjustment" && !data.allowNegative && Number(value) < 0))) throw new Error("请输入有效且允许的十进制数值");
        if (!record && (mode === "add" ? !/^\d{4}-\d{2}-\d{2}$/.test(date) || !dayjs(date).isValid() || dayjs(date).format("YYYY-MM-DD") !== date || date > today : !/^\d{4}-(0[1-9]|1[0-2])$/.test(date) || date > today.slice(0, 7))) throw new Error("请输入不晚于今天的日期或月份");
        pending.current = { body: JSON.stringify({ goalRel, date, value: record && !canEditValue ? record.value : Number(value), mode: record ? "edit-record" : mode, note, operationId: crypto.randomUUID(), ...(record ? { recordId: record.id, expectedSnapshot: record.snapshot } : mode === "adjust-month" ? { expectedTotal } : {}) }), saved: false };
      }
      if (!pending.current.saved) {
        const response = await fetch("/api/goals/quantity-progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: pending.current.body });
        const result = await response.json();
        if (result.saved === true) pending.current.saved = true;
        if (!response.ok) {
          if (response.status >= 400 && response.status < 500) pending.current = null;
          if (response.status === 409) setConflict(true);
          throw new Error(result.error ?? "进度保存失败");
        }
        pending.current.saved = true;
      }
      await onSaved();
      pending.current = null; setValue(""); setNote(""); setMessage("已保存进度");
      if (record) onCancel?.();
    } catch (error) {
      setMessage(`${pending.current?.saved ? "已保存，刷新失败；重试仅刷新。" : ""}${error instanceof Error ? error.message : "保存失败"}`);
    } finally {
      inFlight.current = false; setBusy(false); setRetrying(!!pending.current); setSavedPending(pending.current?.saved ?? false); onBusyChange?.(!!pending.current);
    }
  }

  if (data.mode === "sync" && !record) return <div className="space-y-2">
    {heading}
    <p role="status" className="text-xs">同步托管：保留最后成功数据，不能直接修改托管数量。随记仍可正常记录。</p>
    <p className="text-xs">累计 {data.total} {data.unit}</p>
    <p className="break-words text-xs">来源：{data.sync?.source === "bbdc" ? "不背单词" : "未提供来源信息"}</p>
    {data.sync?.error && <p role="alert" className="break-words text-xs">同步失败：{data.sync.error}。保留最后成功数据。</p>}
    <p className="break-words text-xs">最近成功：{data.sync?.lastSuccessAt ? <time dateTime={data.sync.lastSuccessAt}>{data.sync.lastSuccessAt}</time> : "暂无成功同步记录"}</p>
    <a href="/settings" className="text-xs text-[var(--primary)]">同步设置 / 手动兜底</a>
    <p className="text-xs text-[var(--muted-foreground)]">手动兜底需在同步设置中确认；此入口不会自动切换模式。</p>
  </div>;

  return <form className="space-y-2" onSubmit={async event => { event.preventDefault(); await save(); }}>
    <fieldset disabled={busy || retrying || conflict} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">{heading}{record ? <time className="text-xs">{record.date}</time> : <input aria-label={mode === "add" ? "进度日期" : "调整月份"} type={mode === "add" ? "date" : "month"} max={mode === "add" ? today : today.slice(0, 7)} value={date} onChange={event => { setDate(event.target.value); setExpectedTotal(data.monthTotals[event.target.value.slice(0, 7)] ?? 0); }} className={`${input} max-w-40 !py-1 !text-xs`} />}</div>
      <div className="flex flex-wrap items-center gap-2"><label className="flex min-w-0 items-center gap-2 text-xs">{record ? "记录数量" : mode === "add" ? "本次新增" : "正确月累计"}<input aria-label={record ? "记录数量" : mode === "add" ? "本次新增" : "正确月累计"} readOnly={!canEditValue} inputMode="decimal" value={value} onChange={event => { setValue(event.target.value); setExpectedTotal(monthTotal); }} className={`${input} w-24 max-w-full`} /></label><span className="text-sm">{data.unit}</span></div>
      {record && !canEditValue && <p className="text-xs">{record.blockedReason ?? "数量只读，备注可编辑"}</p>}
      {mode === "adjust-month" && <p role="status" className="text-xs">当前月累计 {monthTotal} {data.unit}；{monthTotal !== expectedTotal && `预览基准 ${expectedTotal} ${data.unit}（累计已变化，请重新输入确认）；`}{validValue ? `确认差额 ${delta >= 0 ? "+" : ""}${delta} ${data.unit}` : "输入正确累计以预览差额"}。保留原记录，新增固定调整。</p>}
      <input aria-label="进度备注" placeholder="备注（可选）" value={note} onChange={event => setNote(event.target.value)} className={`${input} w-full`} />
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      {!record && <details data-menu className="relative"><summary className="cursor-pointer text-xs">更多</summary><div className="absolute left-0 bottom-full z-20 mb-2 w-36 rounded-lg border border-[var(--border)] bg-[var(--card)] p-2 shadow-lg"><button type="button" className={button} disabled={busy || retrying || conflict} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setMode(mode === "add" ? "adjust-month" : "add"); setDate(mode === "add" ? date.slice(0, 7) : today); setValue(""); setExpectedTotal(data.monthTotals[(mode === "add" ? date : today).slice(0, 7)] ?? 0); }}>{mode === "add" ? "月度调整" : "本次新增"}</button></div></details>}
      {record && <button type="button" className={button} disabled={busy || retrying} onClick={onCancel}>取消</button>}
      <button type="submit" className={`${button} ml-auto bg-[var(--primary)] text-white`} disabled={busy || conflict || (!retrying && !value.trim())}>{busy ? "保存中…" : retrying ? savedPending ? "重试刷新" : "重试保存" : "保存"}</button>
    </div>
    {conflict && <button type="button" className={button} disabled={busy} onClick={async () => { setBusy(true); try { await onSaved(); setConflict(false); setValue(""); setMessage("已刷新，请重新打开记录或确认月累计"); if (record) onCancel?.(); } catch { setMessage("刷新失败，请重试"); } finally { setBusy(false); } }}>刷新后重新确认</button>}
    {message && <p role="status" className="text-xs">{message}</p>}
  </form>;
}
