"use client";

import Link from "next/link";
import { useEffect, useState, type KeyboardEvent } from "react";
import { useIntegrations, type IntegrationCard } from "@/lib/hooks/useIntegrations";
import ModeCard from "./ModeCard";
import ProfileCard from "./ProfileCard";
import AccountCard from "./AccountCard";
import AppearanceCard from "./AppearanceCard";
import AiCard from "./AiCard";
import PromptCard from "./PromptCard";
import VaultCard from "./VaultCard";
import WereadCard from "./WereadCard";
import XunjiCard from "./XunjiCard";
import BbdcCard from "./BbdcCard";
import CaldavCard from "./CaldavCard";

const TABS = [
  { id:"general", label:"通用", detail:"昵称、外观和界面大小" },
  { id:"data", label:"本地数据", detail:"文件夹、Obsidian 和备份" },
  { id:"ai", label:"AI 助手", detail:"模型连接及预置指令" },
  { id:"extensions", label:"功能扩展", detail:"按需添加外部应用" },
] as const;
type Tab = typeof TABS[number]["id"];
function tabFromHash(hash: string): Tab | null {
  const value=hash.replace(/^#/,"");
  return TABS.find(item=>item.id===value)?.id??null;
}

/** Both Life and Work retain their own URL, while each settings category is
 * independent and visited lazily. Switching category does not activate an app. */
export default function SettingsCenter({ authEnabled, desktop=false }: { authEnabled:boolean; desktop?:boolean }) {
  const [tab,setTab]=useState<Tab>("general");
  const [visited,setVisited]=useState<Tab[]>(["general"]);
  function select(next:Tab, preserveUrl=true){
    setTab(next);
    setVisited(old=>old.includes(next)?old:[...old,next]);
    if(preserveUrl) window.history.replaceState(window.history.state,"","#"+next);
  }
  useEffect(()=>{
    const restore=()=>select(tabFromHash(window.location.hash)??"general",false);
    restore();
    window.addEventListener("hashchange",restore);
    return ()=>window.removeEventListener("hashchange",restore);
  },[]);
  function navigate(event:KeyboardEvent<HTMLButtonElement>,index:number){
    let next:number;
    if(event.key==="ArrowRight"||event.key==="ArrowDown")next=(index+1)%TABS.length;
    else if(event.key==="ArrowLeft"||event.key==="ArrowUp")next=(index+TABS.length-1)%TABS.length;
    else if(event.key==="Home")next=0;
    else if(event.key==="End")next=TABS.length-1;
    else return;
    event.preventDefault();
    select(TABS[next].id);
    document.getElementById("settings-tab-"+TABS[next].id)?.focus();
  }
  const panelProps=(id:Tab)=>({
    id:"settings-panel-"+id,
    role:"tabpanel",
    "aria-labelledby":"settings-tab-"+id,
    hidden:tab!==id,
  });
  return <div className="settings-center mx-auto w-full max-w-[1120px]">
    <header className="mb-5">
      <h1 className="text-[26px] font-extrabold leading-tight">设置</h1>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">在这里调整 WorkAsis。基础功能不依赖 AI 或其他外部应用，扩展按需配置即可。</p>
    </header>
    <nav role="tablist" aria-label="设置分类" className="mb-6 grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 lg:grid-cols-4">
      {TABS.map((item,index)=><button key={item.id} role="tab" type="button" id={"settings-tab-"+item.id} data-settings-tab={item.id}
        tabIndex={tab===item.id?0:-1} aria-selected={tab===item.id} aria-controls={"settings-panel-"+item.id}
        onClick={()=>select(item.id)} onKeyDown={event=>navigate(event,index)}
        className={`min-w-0 rounded-lg px-3 py-3 text-left transition-colors ${tab===item.id?"bg-[var(--violet-soft)] text-[var(--primary-strong)]":"text-[var(--foreground)] hover:bg-[var(--muted)]"}`}>
        <span className="block text-[16px] font-bold">{item.label}</span>
        <span className="mt-1 block text-sm text-[var(--muted-foreground)]">{item.detail}</span>
      </button>)}
    </nav>
    <section {...panelProps("general")} className="space-y-4">
      <ModeCard />
      <AppearanceCard desktop={desktop} />
      <ProfileCard />
      {authEnabled&&<AccountCard />}
    </section>
    <section {...panelProps("data")} className="space-y-4">
      {visited.includes("data")&&<VaultCard />}
    </section>
    <section {...panelProps("ai")} className="space-y-4">
      {visited.includes("ai")&&<>
        <AiCard />
        <PromptCard />
        {authEnabled&&<Link href="/oauth/manage" className="block rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 font-semibold">外部 AI 连接 · Codex / ChatGPT（MCP）</Link>}
      </>}
    </section>
    <section {...panelProps("extensions")} className="space-y-4">
      {visited.includes("extensions")&&<ExtensionsPanel desktop={desktop} />}
    </section>
  </div>;
}

const OPTIONAL_APPS = [
  {source:"weread", label:"微信读书", purpose:"阅读笔记、阅读目标和书籍记录", category:"阅读", Component:WereadCard},
  {source:"xunji", label:"训记", purpose:"训练记录与运动习惯", category:"运动", Component:XunjiCard},
  {source:"bbdc", label:"不背单词", purpose:"背单词记录与学习目标", category:"学习", Component:BbdcCard},
  {source:"calendar", label:"苹果日历", purpose:"选定的日历与日程", category:"日历", Component:CaldavCard},
] as const;
type AppSource=typeof OPTIONAL_APPS[number]["source"];
const EXTENSION_STORAGE_KEY="workasis.settings.extensionEntries.v1";
export function readExtensionEntries(raw: string |null): AppSource[] {
  if(!raw)return [];
  try{
    const parsed:unknown=JSON.parse(raw);
    if(!Array.isArray(parsed))return [];
    return OPTIONAL_APPS.filter(item=>parsed.includes(item.source)).map(item=>item.source);
  } catch { return []; }
}
export function activeExtensionSources(cards:IntegrationCard[], selected:AppSource[]): AppSource[] {
  return OPTIONAL_APPS.filter(item=>selected.includes(item.source)||cards.some(card=>card.source===item.source&&card.configured)).map(item=>item.source);
}

export function ExtensionsPanel({desktop}: {desktop:boolean}) {
  const { cards, isLoading, error, mutate }=useIntegrations();
  const [selected,setSelected]=useState<AppSource[]>([]);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    try {setSelected(readExtensionEntries(localStorage.getItem(EXTENSION_STORAGE_KEY)));}
    catch {/* optional entries remain off */}
  },[]);
  function change(source:AppSource, add:boolean){
    const next=add?[...new Set([...selected,source])]:selected.filter(item=>item!==source);
    try {
      localStorage.setItem(EXTENSION_STORAGE_KEY,JSON.stringify(next));
      setSelected(next);
      setNotice(add?"已添加设置入口。尚未授权或启用数据连接，请根据卡片中的步骤配置。":"设置入口已隐藏，未删除已有资料。");
    }catch {setNotice("无法保存扩展目录，请检查本机设置权限。");}
  }
  const refresh=async()=>{await mutate();};
  const active=activeExtensionSources(cards??[],selected);
  const available=OPTIONAL_APPS.filter(item=>!active.includes(item.source));
  const bySource=new Map((cards??[]).map(card=>[card.source,card]));
  return <>
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
      <h2 className="font-bold">我的扩展</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--muted-foreground)]">只需添加你正在使用的应用。已有配置不会丢失；添加仅显示设置入口，不代表已授权或开始同步。</p>
      {desktop&&<p className="mt-2 rounded-lg bg-[var(--muted)] p-3 text-sm">本地版关闭所有自动同步任务。只有执行应用内明确的连接检测、手动导入或同步操作时，才会访问所选服务。</p>}
      {error&&<div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-red-600">扩展状态读取失败。<button type="button" onClick={()=>void mutate()} className="rounded-lg border border-[var(--border)] px-3 py-2">重试</button></div>}
      {isLoading&&<p role="status" className="mt-3 text-sm">正在读取本机扩展状态…</p>}
      {!isLoading&&cards&&active.length===0&&<p className="mt-4 rounded-lg border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted-foreground)]">还没有添加扩展。你可以直接使用 WorkAsis 的所有核心功能。</p>}
      {notice&&<p role="status" className="mt-3 text-sm text-[var(--muted-foreground)]">{notice}</p>}
    </section>
    {OPTIONAL_APPS.filter(item=>active.includes(item.source)).map(item=>{
      const card=bySource.get(item.source);
      if(!card)return null;
      const Component=item.Component;
      return <div key={item.source} className="space-y-2">
        <Component card={card} refresh={refresh} {...(item.source!=="weread"?{desktop}:{})}/>
        {!card.configured&&<button onClick={()=>change(item.source,false)} type="button" className="min-h-9 rounded-lg border border-[var(--border)] px-3 text-sm text-[var(--muted-foreground)]">隐藏{item.label}设置入口</button>}
      </div>;
    })}
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
      <h2 className="font-bold">可选应用</h2>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">根据你的需要选择，其余应用保持关闭。</p>
      {available.length===0&&<p className="mt-3 text-sm text-[var(--muted-foreground)]">全部应用均已添加。</p>}
      <div className="mt-4 divide-y divide-[var(--border)]">
        {available.map(item=><div key={item.source} className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0">
          <div className="min-w-[150px] flex-1">
            <h3 className="font-semibold">{item.label} <span className="ml-2 rounded-md bg-[var(--muted)] px-2 py-0.5 text-sm font-medium text-[var(--muted-foreground)]">{item.category}</span></h3>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">{item.purpose} · 未添加</p>
          </div>
          <button data-extension-add={item.source} type="button" aria-label={"添加"+item.label} disabled={!cards||isLoading} className="shrink-0 rounded-lg border border-[var(--border)] px-4 py-2 font-semibold disabled:opacity-50" onClick={()=>change(item.source,true)}>添加</button>
        </div>)}
      </div>
    </section>
  </>;
}
