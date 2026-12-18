"use client";

import { useRef, useState } from "react";
import dayjs from "dayjs";
import useSWR from "swr";
import type { QuantityDefinition } from "@/lib/quantities/definitions";

export default function QuantityEntry({ name, date = dayjs().format("YYYY-MM-DD"), total, historicalHabitId, sourceManaged = false, disabled = false, onBusyChange, onSaved }: {
  name: string; date?: string; total?: number; historicalHabitId?: string; sourceManaged?: boolean; disabled?: boolean; onBusyChange?: (busy: boolean) => void; onSaved?: () => Promise<void>;
}) {
  const { data } = useSWR<{ quantities: QuantityDefinition[] }>("/api/quantities/definitions", async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("数量定义读取失败");
    return response.json();
  });
  const displayName = data?.quantities.find(quantity => quantity.id === name)?.name;
  const [value, setValue] = useState(historicalHabitId && total !== undefined ? String(total) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedTotal, setSavedTotal] = useState<number>();
  const pending = useRef<{ name: string; date: string; mode: "add" | "replace"; value: number; operationId: string; expectedValue?: number; historicalHabitId?: string } | null>(null);
  const lock = useRef(false);
  const save = async (mode: "add" | "replace") => {
    if (lock.current || disabled || sourceManaged || (historicalHabitId && (mode !== "replace" || total === undefined))) return;
    const amount = Number(value);
    if (!value.trim() || !Number.isFinite(amount) || amount < 0) { setError("请输入非负数量"); return; }
    if (pending.current && (pending.current.mode !== mode || pending.current.value !== amount)) { setError("上次请求结果未确认，请先重试原操作"); return; }
    pending.current ??= { name, date, mode, value: amount, operationId: crypto.randomUUID(), ...(historicalHabitId ? { historicalHabitId } : {}), ...(mode === "replace" && (savedTotal ?? total) !== undefined ? { expectedValue: savedTotal ?? total } : {}) };
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const res = await fetch("/api/quantities", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pending.current) });
      const data = await res.json();
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) pending.current = null;
        throw new Error(data.error ?? "数量保存失败");
      }
      setSavedTotal(data.total);
      // Keep the receipt through refresh failure; retry must not add twice.
      await onSaved?.();
      pending.current = null;
      setValue(historicalHabitId ? String(data.total) : "");
    } catch (err) { setError(err instanceof Error ? err.message : "数量保存失败，请重试原操作"); }
    finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  if (sourceManaged || (historicalHabitId && total === undefined)) return <div className="mt-3 rounded-xl bg-[var(--muted)] p-3 text-xs">
    <p>{displayName ?? "关联数量"} · {date} · 总量：{total ?? "未记录"}</p>
    <p>{sourceManaged ? "此数量由来源管理，只能通过原来源纠正，不能覆盖总量。" : "此日期没有关联数量记录，不可新增。"}</p>
  </div>;
  return <div className="relative z-10 mt-3 rounded-xl bg-[var(--muted)] p-3">
    <label className="block text-xs font-semibold">{displayName ? `${displayName} · 数量` : "数量"}
      <input aria-label={displayName ? `${displayName}数量` : "数量"} type="number" min="0" step="any" value={value} disabled={busy || disabled} onChange={e => setValue(e.target.value)} className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-2" />
    </label>
    <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{historicalHabitId ? `${date} 总量` : "今日总量"}：{savedTotal ?? total ?? "未读取"}</p>
    {historicalHabitId && <p className="mt-2 text-xs text-[var(--muted-foreground)]">纠正共享数量会影响使用此数量的其他习惯和其他目标。仅替换已有总量；输入 0 保存可清零。</p>}
    <div className="mt-2 flex flex-wrap gap-2">
      {!historicalHabitId && <button type="button" disabled={busy || disabled} onClick={() => void save("add")} className="min-h-11 rounded-full bg-[var(--primary)] px-3 py-2 text-xs text-white disabled:opacity-50">增加数量</button>}
      <button type="button" disabled={busy || disabled} onClick={() => void save("replace")} className="min-h-11 rounded-full border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-50">{historicalHabitId ? `替换 ${date} 总量` : "替换今日总量"}</button>
    </div>
    {error && <p role="alert" className="mt-2 text-xs text-red-500">{error}</p>}
  </div>;
}
