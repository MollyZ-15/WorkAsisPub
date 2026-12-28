"use client";

import { useEffect, useRef, useState } from "react";
import type { TemplateCategory } from "@/lib/settings/template-library";

interface TemplateItem {
  id: string; label: string; description: string; category: TemplateCategory;
  rel: string; content: string; exists: boolean; isDefault: boolean;
}
interface LibraryResponse { generation: string; items: TemplateItem[] }
const groups: [TemplateCategory,string][] = [
  ["system","AI 系统提示词"], ["journal","日记与复盘模板"], ["manual","外部助手写作提示词"],
];
const button = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium hover:bg-[var(--muted)] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[var(--primary)]";
export default function PromptCard() {
  const [library,setLibrary] = useState<LibraryResponse|null>(null);
  const [selectedId,setSelectedId] = useState("");
  const [draft,setDraft] = useState("");
  const [pending,setPending] = useState(false);
  const busyRef = useRef(false);
  const loadVersion = useRef(0);
  const [confirmReset,setConfirmReset] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const selected = library?.items.find(i => i.id === selectedId);
  const dirty = !!selected && draft !== selected.content;
  async function load(signal?: AbortSignal) {
    if (busyRef.current && !signal) return;
    const version = ++loadVersion.current;
    busyRef.current = true; setPending(true); setError(""); setMessage(""); setConfirmReset(false);
    try {
      const res = await fetch("/api/settings/templates", {cache:"no-store",signal});
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "读取失败");
      if (signal?.aborted || version !== loadVersion.current) return;
      const result = data as LibraryResponse;
      const next = result.items.find(i=>i.id===selectedId) ?? result.items[0];
      setLibrary(result); setSelectedId(next?.id ?? ""); setDraft(next?.content ?? "");
    } catch (e) { if (!signal?.aborted && version === loadVersion.current) setError(e instanceof Error?e.message:"无法读取模板"); }
    finally { if (version === loadVersion.current) { busyRef.current = false; if (!signal?.aborted) setPending(false); } }
  }
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return ()=>controller.abort(); }, []); // initial local read only
  function select(id: string) {
    if (busyRef.current || dirty) return;
    const next = library?.items.find(i => i.id === id);
    if (!next) return;
    setSelectedId(id); setDraft(next.content); setConfirmReset(false); setError(""); setMessage("");
  }
  async function save(action:"save"|"reset") {
    if (!selected || !library || busyRef.current || (action==="reset"&&!confirmReset)) return;
    busyRef.current=true; setPending(true); setError(""); setMessage("");
    try {
      const res = await fetch("/api/settings/templates", {
        method:"PUT", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:selected.id,action,generation:library.generation,expected:selected.exists?selected.content:null,content:draft,confirmed:action==="reset"&&confirmReset}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "保存失败");
      setLibrary(old => old && {...old,items:old.items.map(i=> i.id===selected.id ? {...i,content:data.content,exists:true,isDefault:data.isDefault} : i)});
      setDraft(data.content); setConfirmReset(false);
      setMessage(action==="reset"?"已恢复默认，旧版内容已保留备份。":"已保存到当前本地数据目录。");
    } catch (e) {setError(e instanceof Error?e.message:"保存未确认，请重新加载");}
    finally {busyRef.current=false;setPending(false);}
  }
  async function copy() {
    try { await navigator.clipboard.writeText(draft); setMessage("已复制文本，不会发送给 AI。"); setError(""); }
    catch { textarea.current?.focus(); textarea.current?.select(); setError("剪贴板访问被限制，已选中文本，请按 Ctrl+C（Mac：⌘C）复制。"); }
  }
  return <section className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">提示词与模板</h2>
      <button className={button} type="button" disabled={pending||dirty} onClick={()=>void load()}>重新加载</button>
    </div>
    <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">首次使用即补齐通用默认模板，保存在当前本地数据目录。可编辑、复制，或确认后恢复默认。修改不会重新生成历史内容，也不会自动发送材料。即使 AI 未启用也可使用本页。</p>
    {!library && pending && <p role="status" className="text-sm">正在读取本地模板…</p>}
    {library && selected && <>
      <label className="block text-sm font-medium" htmlFor="template-choice">选择模板</label>
      <select id="template-choice" value={selected.id} disabled={pending||dirty} onChange={e=>select(e.target.value)} className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm">
        {groups.map(([key,title])=><optgroup key={key} label={title}>{library.items.filter(i=>i.category===key).map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}
      </select>
      <p className="text-sm text-[var(--muted-foreground)]">{selected.description} · {selected.isDefault?"默认":selected.exists?"自定义":"待初始化"}</p>
      <p className="break-all text-sm text-[var(--muted-foreground)]">相对数据目录：{selected.rel}</p>
      {selected.category==="manual" && <div className="rounded-lg bg-[var(--muted)] p-3 text-sm leading-relaxed">可将自己的资料放在 <b>Work/绩效</b> 或 <b>Work/各种获奖</b>（进入 Work 时补齐空文件夹，可从 Obsidian 查看）。外部助手必须经过你明确授权才能读取；软件不会自动读取或上传这些资料。</div>}
      <label htmlFor="template-text" className="block text-sm font-medium">模板内容</label>
      <textarea id="template-text" ref={textarea} rows={10} value={draft} maxLength={65536} disabled={pending} onChange={e=>{setDraft(e.target.value);setConfirmReset(false);setError("");setMessage("");}} className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] p-3 text-sm leading-relaxed"/>
      {dirty && <p className="text-sm text-[var(--muted-foreground)]">有未保存的修改，请先保存或放弃再切换模板。</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="rounded-lg bg-[var(--primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-45" disabled={pending||(!dirty&&selected.exists)||!draft.trim()} onClick={()=>void save("save")}>{pending?"处理中…":"保存模板"}</button>
        <button type="button" className={button} disabled={pending} onClick={()=>void copy()}>复制内容</button>
        {dirty && <button type="button" className={button} disabled={pending} onClick={()=>{setDraft(selected.content);setError("");setMessage("已放弃未保存的修改。");}}>放弃修改</button>}
        <button type="button" className={button} disabled={pending} onClick={()=>setConfirmReset(true)}>恢复默认</button>
      </div>
      {confirmReset && <div role="group" aria-label="确认恢复默认模板" className="rounded-lg border border-[var(--border)] p-3 space-y-2">
        <p className="text-sm">确认用应用默认值替换「{selected.label}」？现有落盘内容会备份，未保存的修改会放弃。</p>
        <div className="flex gap-2"><button type="button" className={button} disabled={pending} onClick={()=>void save("reset")}>确认恢复</button><button type="button" className={button} disabled={pending} onClick={()=>setConfirmReset(false)}>取消</button></div>
      </div>}
    </>}
    {message && <p role="status" className="text-sm text-[var(--muted-foreground)]">{message}</p>}
    {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
  </section>;
}
