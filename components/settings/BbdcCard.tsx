"use client";

import Link from "next/link";

import { useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { useRouter } from "next/navigation";
import type { IntegrationCard } from "@/lib/hooks/useIntegrations";
import type { BbdcService } from "@/lib/bbdc/service";
import CardShell from "./CardShell";
import QuantitySyncSettings from "./QuantitySyncSettings";

type Status = ReturnType<BbdcService["status"]> & { habits: Array<{ id: string; name: string }>; quantities: Array<{ id: string; name: string }> };
type Diagnostic = Awaited<ReturnType<BbdcService["diagnose"]>>;
const button = "min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs disabled:opacity-40";
const field = "w-full min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2";

export default function BbdcCard({ card, refresh, desktop=false }: { card: IntegrationCard; refresh: () => Promise<unknown>; desktop?:boolean }) {
  const [open, setOpen] = useState(false);
  return <CardShell card={card} action={<button className={button} aria-haspopup="dialog" onClick={() => setOpen(true)}>{card.configured ? "管理" : "连接"}</button>}>
    {open && <BbdcDialog close={() => setOpen(false)} refresh={refresh} desktop={desktop}/>}
  </CardShell>;
}

export function BbdcDialog({ close, refresh, desktop=false }: { close: () => void; refresh: () => Promise<unknown>; desktop?:boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [diagnostic, setDiagnostic] = useState<Diagnostic | null>(null);
  const [userId, setUserId] = useState("");
  const [editing, setEditing] = useState(false);
  const [habit, setHabit] = useState("");
  const [quantity, setQuantity] = useState("");
  const [newQuantity, setNewQuantity] = useState("");
  const [owner, setOwner] = useState("");
  const [since, setSince] = useState(() => new Date(Date.now() + 8 * 3600_000 - 29 * 86400_000).toISOString().slice(0, 10));
  const [notice, setNotice] = useState("");
  const { mutate } = useSWRConfig();
  const router = useRouter();
  const nameOf = (list: Array<{ id: string; name: string }> | undefined, id: string) => list?.find(item => item.id === id)?.name ?? id;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controller = new AbortController();
    void fetch("/api/bbdc", { cache: "no-store", signal: controller.signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data: Status = await res.json();
      setStatus(data); setHabit(data.binding?.habit ?? ""); setQuantity(data.binding?.quantity ?? "");
    }).catch(() => { if (!controller.signal.aborted) setNotice("状态加载失败，请关闭后重试。"); });
    return () => { controller.abort(); element?.close(); document.body.style.overflow = overflow; };
  }, []);
  async function run(action: string) {
    if (writing.current) return;
    writing.current = true; setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/bbdc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(action === "configure" ? { userId } : {}), ...(action === "bind" ? { habit, quantity } : {}), ...(action === "confirm" ? { token: diagnostic?.token, habit, quantity, since, owner } : {}) }) });
      const data = await response.json();
      if (action === "diagnose") setDiagnostic(data);
      if (!response.ok) setNotice(data.error ?? data.message ?? "操作失败，请重试。");
      else {
        if (action === "configure") { setUserId(""); setEditing(false); setDiagnostic(null); }
        if (action === "disconnect" || action === "confirm") { setUserId(""); setDiagnostic(null); }
        setNotice(action === "diagnose" ? "检测完成，尚未导入业务数据。" : data.message ?? "操作完成。");
      }
      const latest = await fetch("/api/bbdc", { cache: "no-store" });
      if (!latest.ok) throw new Error();
      setStatus(await latest.json());
      await refresh();
      if (action === "bind") await mutate("/api/bbdc");
      if (action === "sync" || action === "confirm") {
        await mutate(key => typeof key === "string" && /^\/api\/(habits|goals|dashboard|stats|review|bbdc|quantities|taskbook)/.test(key));
        router.refresh();
      }
    } catch { setNotice("请求或刷新未完成，保存状态未知；请重新打开查看后重试。"); }
    finally { writing.current = false; setBusy(false); }
  }
  async function createQuantity() {
    if (writing.current || !newQuantity.trim()) return;
    writing.current = true; setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/quantities/definitions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newQuantity.trim() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "创建数量失败，请重试。");
      const latest = await fetch("/api/bbdc", { cache: "no-store" });
      if (!latest.ok) throw new Error();
      const fresh: Status = await latest.json();
      setStatus(fresh); setQuantity(data.quantity.id); setNewQuantity("");
      await mutate("/api/quantities/definitions");
      setNotice(`数量「${data.quantity.name}」已创建并选中。`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "创建数量失败，请重试。"); }
    finally { writing.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="bbdc-title" onCancel={event => { event.preventDefault(); if (!writing.current) close(); }} className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%_-_1rem)] max-w-lg overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/30">
    <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--background)] px-5 py-3"><h2 id="bbdc-title" className="font-bold">不背单词配置</h2><button autoFocus className={button} disabled={busy} onClick={close}>关闭</button></div>
    <div className="space-y-4 p-5 text-xs">
      <div className="rounded-lg bg-[var(--muted)] p-3"><h3 className="font-semibold">三步完成配置</h3><ol className="mt-2 list-decimal space-y-1 pl-5"><li>选择学习习惯和数量目标，保存绑定。</li><li>填写 App「头像 → 设置 → 底部 ID」里的本人 ID，再检测连接。</li><li>核对本人记录，确认并导入；之后可手动同步。</li></ol><p className="mt-2">无需 Cookie 或自定义网关，仅从 learnywhere.cn 读取。</p></div>
      <p>连接信息：{status?.configured ? "已保存（不回显）" : "未保存"}</p>
      <p>检测会校验协议并排除匿名同值记录，但不证明账号所有权。请与本人 App 核对后确认。这不是官方承诺稳定的开放 API，通常仅返回最近 7 天。</p>
      <fieldset disabled={busy || !status} className="space-y-3">
        <section className="space-y-2 rounded-lg border border-[var(--border)] p-3">
          <label className="block">关联习惯（明确选择）<select className={field} value={habit} onChange={event => setHabit(event.target.value)}><option value="">请选择</option>{status?.habits.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {status && status.quantities.length === 0
            ? <label className="block">还没有数量，先新建一个（如「单词」）<span className="mt-1 flex gap-2"><input className={field} maxLength={100} value={newQuantity} onChange={event => setNewQuantity(event.target.value)} placeholder="数量名称" /><button type="button" className={button} disabled={!newQuantity.trim()} onClick={() => void createQuantity()}>创建</button></span></label>
            : <label className="block">写入数量（明确选择）<select className={field} value={quantity} onChange={event => setQuantity(event.target.value)}><option value="">请选择</option>{status?.quantities.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          <Link href="/habits" className="block text-[var(--primary)] underline">前往创建习惯，创建后重新打开配置</Link>
          <p>保存绑定不联网、不导入。已导入后的改绑从次日起生效，不改历史。</p>
          <p>当前绑定：{status?.binding ? `${nameOf(status.habits, status.binding.habit)} / ${nameOf(status.quantities, status.binding.quantity)}（${status.binding.effectiveFrom ?? "待确认导入"}）` : "未绑定"}</p>
          <button className={button} disabled={!habit || !quantity} onClick={() => void run("bind")}>保存绑定</button>
        </section>
        {(!status?.configured || editing) && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void run("configure"); }}>
          <label className="block">用户 ID（或官方分享链接，非必需）<input type="password" autoComplete="off" spellCheck={false} maxLength={2048} className={field} value={userId} onChange={event => setUserId(event.target.value)} /></label>
          <button className={button} disabled={!userId}>保存用户 ID</button>
        </form>}
        <div className="flex flex-wrap gap-2">
          {status?.configured && <><button className={button} onClick={() => { setEditing(!editing); setUserId(""); }}>更换用户 ID</button><button className={button} onClick={() => void run("diagnose")}>只读检测连接</button><button className={button} onClick={() => { if (window.confirm("断开后停止同步，历史记录保留。确定断开？")) void run("disconnect"); }}>断开连接</button></>}
        </div>
        {diagnostic?.success && <section className="space-y-3 rounded-lg border border-[var(--border)] p-3">
          <p>本次可见 {diagnostic.count} 天，范围 {diagnostic.from ?? "无"} 至 {diagnostic.to ?? "无"}；不代表完整历史。</p>
          <table className="w-full text-left"><caption>请核对本人每日记录</caption><thead><tr><th>日期</th><th>新学</th><th>复习</th></tr></thead><tbody>{diagnostic.records.map(row => <tr key={row.date}><td>{row.date}</td><td>{row.learned}</td><td>{row.reviewed}</td></tr>)}</tbody></table>
          {!diagnostic.accountKnown && <label className="block">无法识别账号，请确认稳定归属标识<input className={field} value={owner} maxLength={200} onChange={event => setOwner(event.target.value)} placeholder="例如自己确认的账号标识，非 Cookie" /></label>}
          <label className="block">首次导入起始日期（默认最近 30 天）<input type="date" className={field} value={since} onChange={event => setSince(event.target.value)} /></label>
          <p>只导入预览中不早于所选起始日期的记录；不足 30 天不会补造历史。</p>
          <p>将写入当前 vault。数量「{nameOf(status?.quantities, quantity)}」只计新学，复习分开保留，任一正数自动打卡。人工报数默认补报，远端同日权威不相加；明确额外学习才另算。</p>
          <button className={button} disabled={!habit || (!diagnostic.accountKnown && !owner.trim()) || !since} onClick={() => void run("confirm")}>确认归属并导入</button>
        </section>}
        <button className={button} disabled={!status?.configured || status.requiresConfirmation || status.paused} onClick={() => void run("sync")}>手动同步（遵守退避）</button>
      </fieldset>
      <div aria-live="polite" className="space-y-2"><p>{busy ? "正在处理，请勿关闭…" : notice}</p><p>{status?.message}</p><p>{desktop?"本地版仅手动同步；下次允许同步：":"后台每 30 分钟同步；下一次允许同步："}{status?.nextAttemptAt ? new Date(status.nextAttemptAt).toLocaleString("zh-CN") : "确认导入后可同步"}</p></div>
      <QuantitySyncSettings source="bbdc" />
    </div>
  </dialog>;
}
