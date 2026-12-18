"use client";

import { useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import type { libraryProgressSettings, LibraryPreview } from "@/lib/library/progress";

type Settings = Awaited<ReturnType<typeof libraryProgressSettings>>;
const url = "/api/library/progress";
const button = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";
async function load(): Promise<Settings> {
  const response = await fetch(url, { cache: "no-store" }), data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "图书馆设置加载失败");
  return data;
}
const reasons = { undated: "缺少完成日期", "invalid-date": "日期无效", future: "未来日期", pending: "导入未完成", "not-done": "尚未读完", "outside-period": "不在目标周期" };
export function LibraryProgressSummary() {
  const { data, error } = useSWR(url, load), state = data?.state;
  return <>
    <p className="mt-2 break-words text-xs">{error ? "设置加载失败，请打开管理重试" : !state ? "加载中" : state.binding ? `${data?.goals.find(g => g.rel === state.binding?.goalRel)?.title ?? state.binding.goalRel} · ${state.records.filter(r => r.effective).length} 本 · ${state.binding.mode === "paused" ? "已暂停" : "自动记录"} · 待更正 ${state.pending}` : "尚未绑定阅读目标"}</p>
    {state && <p className="mt-1 text-xs text-[var(--muted-foreground)]">缺少日期 {state.skipped.filter(s => s.reason === "undated").length} · 导入中 {state.skipped.filter(s => s.reason === "pending").length}{state.binding?.lastSuccessAt && ` · ${new Date(state.binding.lastSuccessAt).toLocaleString("zh-CN")}`}</p>}
    {state?.error && <p role="alert" className="text-xs text-red-600">{state.error}</p>}
  </>;
}
export function LibrarySyncSettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const writing = useRef(false);
  const { data, error, mutate: refresh } = useSWR(url, load), { mutate } = useSWRConfig(), router = useRouter();
  const [selected, setSelected] = useState(""), [preview, setPreview] = useState<LibraryPreview | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const state = data?.state, goalRel = state?.binding?.goalRel ?? selected, goal = data?.goals.find(g => g.rel === goalRel);
  async function run(action: "preview" | "confirm" | "sync" | "pause") {
    if (writing.current) return;
    writing.current = true; setBusy(true); onBusyChange?.(true); setNotice(""); let saved = false;
    try {
      const body = action === "preview" ? { action, goalRel } : action === "confirm" ? { action, token: preview?.token } : { action };
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "操作失败，已有记录保留");
      if (action === "preview") { setPreview(result); return; }
      saved = true; setPreview(null); await refresh(result, { revalidate: false });
      await mutate(key => typeof key === "string" && /^\/api\/(goals|taskbook|library|quantities|dashboard|stats)/.test(key)); router.refresh(); setNotice("已保存。");
    } catch (e) { setNotice(saved ? "已保存，但刷新失败。请重新加载，不要重复确认。" : e instanceof Error ? e.message : "请求失败"); }
    finally { writing.current = false; setBusy(false); onBusyChange?.(false); }
  }
  return <div className="space-y-3 text-xs"><p>来源为本地图书馆的已读书籍，包含微信读书导入和手动录入；无需微信读书凭据。</p><p>仅记录真实完成日期；无日期、未来日期和导入中的书不会补造记录。更正和移除须预览确认。</p>
      <fieldset disabled={busy || !data} className="space-y-3">
        <label className="block">阅读目标<select className="mt-1 w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent p-2" value={goalRel} disabled={!!state?.binding} onChange={e => { setSelected(e.target.value); setPreview(null); }}><option value="">请选择已有目标</option>{state?.binding && !goal && <option value={goalRel}>{goalRel}（目标不可用）</option>}{data?.goals.map(g => <option key={g.rel} value={g.rel} disabled={!g.eligible}>{g.title}{g.reason ? ` · ${g.reason}` : ""}</option>)}</select></label>
        <p>目标周期：{goal ? `${goal.start} 至 ${goal.end}` : state?.binding ? `${state.binding.start} 至 ${state.binding.end}` : "请选择目标"}</p>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={!goal?.eligible} onClick={() => void run("preview")}>{!state?.binding ? "预览历史补录" : state.binding.mode === "paused" ? "预览恢复" : "预览更正"}</button>{state?.binding && <><button className={button} onClick={() => void run("sync")}>立即对账</button><button className={button} disabled={state.binding.mode === "paused"} onClick={() => void run("pause")}>暂停自动记录</button></>}</div>
        {preview && <section className="space-y-2 rounded-lg border border-[var(--border)] p-3"><p>{preview.start} 至 {preview.end} · {preview.before} → {preview.after} 本</p><p>来源：{preview.beforeSource} → {preview.afterSource}；身份及账本写入 {preview.changes.length} 个文件。</p>{(["additions", "updates", "retirements"] as const).map((key, i) => <div key={key}><h3 className="font-semibold">{["新增", "更正", "移除"][i]}（{preview[key].length}）</h3><div className="max-h-40 overflow-auto">{preview[key].map(r => <p key={r.id} className="break-words">{r.date} · {r.title}{r.revisions.length > 0 && ` · 原日期 ${r.revisions.at(-1)?.date}`}</p>)}</div></div>)}<button className={button} onClick={() => void run("confirm")}>确认绑定并补录 / 更正</button></section>}
      </fieldset>
      <details><summary>跳过的书籍（{(preview?.skipped ?? state?.skipped ?? []).length}）</summary><div className="max-h-48 overflow-auto">{(preview?.skipped ?? state?.skipped ?? []).map(s => <p key={s.rel} className="break-words">{s.rel.split("/").at(-1)} · {reasons[s.reason]}</p>)}</div></details>
      {!!state?.records.length && <details><summary>记录审计（{state.records.length}）</summary><div className="max-h-48 overflow-auto">{state.records.map(r => <p key={r.id} className="break-words">{r.date} · {r.title} · {r.effective ? "有效" : "已移除，不计入"}</p>)}</div></details>}
      <p>待确认更正：{state?.pending ?? "未知"}{state?.binding?.lastSuccessAt && ` · 最近成功 ${new Date(state.binding.lastSuccessAt).toLocaleString("zh-CN")}`}</p>
      <p role="status">{busy ? "处理中，请勿关闭" : notice}</p>{(error || state?.error) && <p role="alert" className="text-red-600">{error?.message ?? state?.error}</p>}
      <button className={button} disabled={busy} onClick={() => void refresh().catch(() => setNotice("重新加载失败，已有记录保留"))}>重新加载</button>
    </div>;
}
