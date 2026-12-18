"use client";

import { useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import type { quantitySyncSettings, SyncPreview, SyncSource } from "@/lib/quantities/sync";
import { quantitySourceName } from "@/lib/quantities/display";

type Settings = Awaited<ReturnType<typeof quantitySyncSettings>>;
const field = "min-w-0 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-xs";
const button = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";

export default function QuantitySyncSettings({ source, onBusyChange }: { source: SyncSource; onBusyChange?: (busy: boolean) => void }) {
  const writing = useRef(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [goalRel, setGoal] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [habit, setHabit] = useState("");
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const url = `/api/quantities/sync?source=${source}`;
  function accept(data: Settings) {
    setSettings(data);
    if (data.binding) {
      setGoal(data.binding.goalRel ?? ""); setStart(data.binding.sync!.start); setEnd(data.binding.sync!.end); setHabit(data.binding.sync!.habit ?? "");
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then(async res => { const data = await res.json(); if (!res.ok) throw new Error(data.error); setError(""); accept(data); }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [url, loadAttempt]);
  async function run(action: string) {
    if (writing.current) return;
    writing.current = true; setBusy(true); onBusyChange?.(true); setError(""); let saved = false;
    try {
      const res = await fetch("/api/quantities/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, source, goalRel, start, end, habit: habit || undefined, token: preview?.token }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "同步失败，已有数据保留");
      if (action === "preview") setPreview(data);
      else {
        saved = true; accept(data); setPreview(null);
        window.dispatchEvent(new Event("quantity-sync-settings-changed"));
        await mutate(key => typeof key === "string" && /^\/api\/(goals|quantities|habits|dashboard|stats|taskbook)/.test(key));
        router.refresh();
      }
    } catch (e) { setError(saved ? "已保存，但刷新失败。请重新加载，不要重复确认。" : e instanceof Error ? e.message : "请求失败"); setPreview(null); }
    finally { writing.current = false; setBusy(false); onBusyChange?.(false); }
  }
  useEffect(() => {
    const refresh = () => { void fetch(url).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setSettings(data); }).catch(e => setError(e.message)); };
    window.addEventListener("quantity-sync-settings-changed", refresh);
    return () => window.removeEventListener("quantity-sync-settings-changed", refresh);
  }, [url]);
  const binding = settings?.binding;
  const goal = settings?.goals.find(g => g.rel === goalRel);
  return <section className="mt-4 min-w-0 space-y-3 border-t border-[var(--border)] pt-3 text-xs" aria-label={`${source}目标同步`}>
    <h3 className="font-semibold">每日新学 → 数量目标</h3>
    <p className="text-[var(--muted-foreground)]">仅新学计入数量；新学或复习大于零可完成关联习惯。请先在连接管理中确认账号。缺失数据不补零。已确认范围不会自动扩大。</p>
    <fieldset disabled={busy || !settings} className="space-y-2">
      <label className="block">绑定目标<select className={field} value={goalRel} disabled={!!binding} onChange={e => {
        const selected = settings?.goals.find(g => g.rel === e.target.value);
        setGoal(e.target.value); setStart(selected ? selected.start : ""); setEnd(selected ? selected.end : ""); setHabit(""); setPreview(null);
      }}><option value="">请选择数量目标</option>{settings?.goals.map(g => <option key={g.rel} value={g.rel} disabled={!g.eligible}>{g.title}{g.reason ? ` · ${g.reason}` : ""}</option>)}</select></label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>接管起点<input type="date" className={field} value={start} onChange={e => { setStart(e.target.value); setPreview(null); }} /></label>
        <label>接管终点<input type="date" className={field} value={end} onChange={e => { setEnd(e.target.value); setPreview(null); }} /></label>
      </div>
      <label className="block">关联习惯（可选）<select className={field} value={habit} onChange={e => { setHabit(e.target.value); setPreview(null); }}><option value="">继承现有 BBDC 绑定习惯</option>{settings?.habits.filter(h => h.quantity === goal?.quantity || h.id === binding?.sync?.habit).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!goalRel || !start || !end} onClick={() => void run("preview")}>{binding?.mode === "manual" ? "预览恢复差异" : "预览接管"}</button>
        {binding?.mode === "sync" && <><button type="button" className={button} onClick={() => void run("sync")}>立即同步</button><button type="button" className={button} onClick={() => void run("fallback")}>切换手动兜底</button></>}
      </div>
      {preview && <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
        <p>{goal?.title} · BBDC</p>
        <p>{preview.start} 至 {preview.end}；本次返回 {preview.rows.length} 个日期。</p>
        <p>重叠有效记录 {preview.overlap} 条；覆盖部分累计 {preview.before} {preview.unit} → {preview.after} {preview.unit}，差额 {preview.after - preview.before} {preview.unit}。</p>
        <p>仅实际返回的日期/月替代人工计数，原记录保留但不双计；其余日期不变。确认后数量入口锁定，需手动兜底才能补录。</p>
        <div className="max-h-40 overflow-auto"><table className="w-full text-left"><thead><tr><th>归属日期</th><th>数量</th><th>复习</th></tr></thead><tbody>{preview.rows.map(r => <tr key={r.date}><td>{r.date}</td><td>{r.value} {preview.unit}</td><td>{r.reviewed ?? 0}</td></tr>)}</tbody></table></div>
        <button type="button" className={button} onClick={() => void run("confirm")}>确认差异并接管</button>
      </div>}
    </fieldset>
    {!settings && error && <button type="button" className={button} onClick={() => setLoadAttempt(n => n + 1)}>重新加载同步设置</button>}
    {!!settings?.history.length && <details><summary className="cursor-pointer py-2">来源与被替代历史（{settings.history.length} 条）</summary><div className="max-h-60 space-y-1 overflow-auto">{settings.history.map((r, i) => <p key={`${r.id}:${i}`} className={r.effective === false ? "text-[var(--muted-foreground)]" : ""}>{r.date} · {r.value} {binding?.unit} · {quantitySourceName(r.source)} · {r.effective === false ? "已替代，不计入" : "有效"}{r.note ? ` · ${r.note}` : ""}</p>)}</div></details>}
    <div aria-live="polite" className="space-y-1 break-words">
      <p>{busy ? "处理中…" : binding ? binding.mode === "sync" ? "同步模式：后台每 30 分钟更新" : "手动兜底：已停止自动覆盖，恢复必须预览并确认" : "尚未绑定"}</p>
      {binding?.sync?.lastSuccessAt && <p>最近成功：{new Date(binding.sync.lastSuccessAt).toLocaleString("zh-CN")}</p>}
      {(error || binding?.sync?.error) && <p role="alert" className="text-red-600">{error || binding?.sync?.error}</p>}
    </div>
  </section>;
}
