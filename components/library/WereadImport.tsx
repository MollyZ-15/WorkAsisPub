"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import type { importStatus, previewImport } from "@/lib/weread/import";

type Status = ReturnType<typeof importStatus>;
type Preview = Awaited<ReturnType<typeof previewImport>>;
const endpoint = "/api/weread/import";
async function request(action: string, extra: Record<string, unknown> = {}) {
  const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "请求失败，请重试。");
  return data;
}
export default function WereadImport() {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("year");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const { mutate } = useSWRConfig();
  const { data: status } = useSWR<Status>(endpoint, async (url: string) => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("无法读取状态");
    return res.json();
  }, { refreshInterval: open || busy ? 2000 : 30_000 });
  useEffect(() => {
    if (status?.lastSuccessAt) void mutate((key) => typeof key === "string" && key.startsWith("/api/library"));
  }, [status?.lastSuccessAt, mutate]);
  const shown = (preview?.books ?? []).filter((b) => filter === "all" || (filter === "year" ? b.thisYear : !b.readUpdateTime && !b.finishReading));
  const eligible = shown.filter((b) => b.identity === "new" || b.identity === "link");
  const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";
  async function run(action: "preview" | "confirm" | "sync") {
    setBusy(true); setNotice("");
    try {
      const result = await request(action, action === "confirm" ? { token: preview?.token, ids: selected } : {});
      if (action === "preview") { setPreview(result); setSelected([]); }
      else {
        setNotice(result.message);
        await mutate(endpoint);
        await mutate((key) => typeof key === "string" && (key.startsWith("/api/library") || key === "/api/weread"));
        if (action === "confirm" && result.setupAt && !result.requiresConfirmation) {
          setPreview(null); setSelected([]);
        }
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : "请求未完成，请查看状态后重试。"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={button} onClick={() => setOpen(true)}>从微信读书导入</button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3" onClick={() => { if (!busy) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="weread-import-title" className="flex max-h-[90dvh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl bg-[var(--background)] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between gap-3"><h2 id="weread-import-title" className="font-bold">从微信读书导入</h2><button type="button" className={button} onClick={() => setOpen(false)}>关闭</button></header>
        <p className="text-sm text-[var(--muted-foreground)]">首次只导入你确认的书籍。确认后，服务运行期间每 30 分钟同步新增书籍、阅读进度、划线和个人想法；未选的旧书仅在确认后再次阅读时自动导入。</p>
        {!status ? <p>正在读取连接状态…</p> : !status.configured ? <p>首次书架导入需要官方 API Key。<Link className="text-[var(--primary)] underline" href="/settings">前往设置授权</Link>。已有 Cookie 保留，可继续使用原有手动同步。</p> : <>
          <div className="space-y-1 rounded-xl bg-[var(--muted)] p-3 text-xs" aria-live="polite">
            <p>{status.message}</p>
            <p>最近成功：{status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString("zh-CN") : "暂无"}</p>
            <p>本次新增 {status.imported} 本 · 补全 {status.completed}/{status.total} 本 · 更新笔记 {status.records} 条 · 待补全 {status.pending} 本{status.running ? " · 正在处理" : ""}</p>
            {status.nextAttemptAt && !status.paused && !status.requiresConfirmation && <p>下次计划：{new Date(status.nextAttemptAt).toLocaleString("zh-CN")}</p>}
            {status.requiresConfirmation && status.setupAt && <p>每次更换 Key 都需重新确认，即使仍是同一账号。确认后已有映射书籍也会使用当前凭据更新进度和个人笔记，原有留存内容不会删除。</p>}
            {status.paused && <p>同步已暂停。<Link className="underline" href="/settings">前往设置检查授权</Link>；若要求升级，请更新服务后点击「升级后手动重试」。仍收到升级要求时会继续暂停。</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy || status.running} onClick={() => void run("preview")}>{busy ? "处理中…" : preview ? "重新加载书架" : "加载书架并选择"}</button>
            {status.setupAt && <button type="button" className={button} disabled={busy || status.running || status.requiresConfirmation || (status.paused && status.failure !== "upgrade")} onClick={() => void run("sync")}>{status.failure === "upgrade" ? "升级后手动重试" : "立即同步"}</button>}
          </div>
          {preview && <>
            <p className="text-xs text-[var(--muted-foreground)]">默认按北京时间今年 1 月 1 日至今的最近阅读时间筛选，不是加入书架时间。可切换全部书架或未读补选。专辑和文章收藏入口不导入；无法可靠识别的公众号类条目可能仍在列表中。</p>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label>范围 <select className={button} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="year">今年读过</option><option value="all">全部书架</option><option value="unread">未读补选</option></select></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={eligible.length > 0 && eligible.every((b) => selected.includes(b.bookId))} onChange={(e) => setSelected(e.target.checked ? [...new Set([...selected, ...eligible.map((b) => b.bookId)])] : selected.filter((id) => !eligible.some((b) => b.bookId === id)))} />全选当前筛选</label>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {!shown.length && <p className="p-3 text-sm">当前筛选没有书籍，可切换全部书架。</p>}
              {shown.map((book) => {
                const disabled = book.identity === "imported" || book.identity === "ambiguous";
                return <label key={book.bookId} className={`flex items-start gap-3 p-3 text-sm ${disabled ? "text-[var(--muted-foreground)]" : ""}`}>
                  <input type="checkbox" className="mt-1" disabled={disabled || busy} checked={selected.includes(book.bookId)} onChange={(e) => setSelected(e.target.checked ? [...selected, book.bookId] : selected.filter((id) => id !== book.bookId))} />
                  <span className="min-w-0 flex-1 break-words"><span className="font-semibold">{book.title || "书名未知"}</span><span className="block text-xs">{book.author || "作者未知"}</span></span>
                  <span className="shrink-0 text-xs">{book.identity === "imported" ? "已导入" : book.identity === "ambiguous" ? "暂无法确认" : book.identity === "link" ? "关联已有书籍" : "可导入"}</span>
                </label>;
              })}
            </div>
            <p className="text-xs">已选 {selected.length} 本（含其他筛选）。已有同书名、同作者且唯一匹配的书自动关联；身份不确定的书不可选。</p>
            <button type="button" className={`${button} bg-[var(--primary)] text-white`} disabled={busy || status.running} onClick={() => void run("confirm")}>{busy ? "导入中…" : `确认导入 ${selected.length} 本${status.requiresConfirmation ? "并确认当前凭据的同步基线" : ""}`}</button>
          </>}
        </>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
      </section>
    </div>}
  </>;
}
