"use client";

import { useEffect, useState } from "react";
import { desktopSettings, DISPLAY_SCALES, DEFAULT_DISPLAY_SCALE, isDisplayScale, type DisplayScale } from "@/lib/settings/desktop-settings";

type Theme = "system" | "light" | "dark";
const THEMES: {value:Theme; label:string}[] = [
  { value:"system", label:"跟随系统" }, { value:"light", label:"浅色" }, { value:"dark", label:"深色" },
];
function applyTheme(value: Theme) {
  if(value==="system") localStorage.removeItem("theme");
  else localStorage.setItem("theme",value);
  document.documentElement.classList.toggle("dark",value==="dark"||(value==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches));
}

export default function AppearanceCard({ desktop }: {desktop:boolean}) {
  const [theme,setTheme]=useState<Theme>("system");
  const [scale,setScale]=useState<DisplayScale>(DEFAULT_DISPLAY_SCALE);
  const [available,setAvailable]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    try {
      const stored=localStorage.getItem("theme");
      if(stored==="light"||stored==="dark")setTheme(stored);
    } catch { /* local profile can be restricted */ }
    const query=window.matchMedia("(prefers-color-scheme: dark)");
    const update=()=>{try{if(!localStorage.getItem("theme"))document.documentElement.classList.toggle("dark",query.matches);}catch{}};
    query.addEventListener("change",update);
    const bridge=desktopSettings();
    let mounted=true;
    const accept=(number:number)=>{if(mounted&&isDisplayScale(number))setScale(number);};
    let unsubscribe: (()=>void)|undefined;
    if(bridge){
      setAvailable(true);
      unsubscribe=bridge.subscribeZoom(accept);
      bridge.getZoom().then(accept).catch(()=>{if(mounted)setError("读取界面大小失败，请重试。");});
    }
    return ()=>{mounted=false;query.removeEventListener("change",update);unsubscribe?.();};
  },[]);
  function changeTheme(value:Theme){
    setError("");setStatus("");
    try{applyTheme(value);setTheme(value);setStatus("外观已保存");}
    catch{setError("无法保存外观，请检查本机设置权限。");}
  }
  async function changeScale(value:DisplayScale){
    if(busy||value===scale)return;
    const bridge=desktopSettings();
    if(!bridge){setError("当前窗口不支持软件级缩放，请使用视图菜单。");return;}
    setBusy(true);setError("");setStatus("");
    try {const result=await bridge.setZoom(value);if(!isDisplayScale(result))throw Error();setScale(result);setStatus("界面大小已保存");}
    catch {setError("无法保存界面大小，请重试。");}
    finally{setBusy(false);}
  }

  return <section className="space-y-5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
    <div><h2 className="font-bold">外观和界面大小</h2><p className="mt-1 text-sm text-[var(--muted-foreground)]">调整软件的阅读体验，不会更改电脑的系统设置。</p></div>
    <fieldset className="space-y-2">
      <legend className="font-semibold">主题</legend>
      <div className="flex flex-wrap gap-2">{THEMES.map(item=><button key={item.value} type="button" aria-pressed={theme===item.value} onClick={()=>changeTheme(item.value)} className={`rounded-lg border px-4 py-2 font-medium ${theme===item.value?"border-[var(--primary)] bg-[var(--violet-soft)] text-[var(--primary-strong)]":"border-[var(--border)]"}`}>{item.label}</button>)}</div>
    </fieldset>
    {desktop&&<fieldset className="space-y-2 border-t border-[var(--border)] pt-4">
      <legend className="font-semibold">界面缩放</legend>
      <p className="text-sm text-[var(--muted-foreground)]">同时调整文字、按钮和页面布局。推荐 115%，设置在下次启动时保留。</p>
      <div className="flex flex-wrap gap-2" aria-label="界面缩放比例">{DISPLAY_SCALES.map(value=><button key={value} type="button" aria-pressed={scale===value} onClick={()=>void changeScale(value)} disabled={!available||busy} className={`rounded-lg border px-4 py-2 font-semibold disabled:opacity-50 ${scale===value?"border-[var(--primary)] bg-[var(--violet-soft)] text-[var(--primary-strong)]":"border-[var(--border)]"}`}>{value}%{value===DEFAULT_DISPLAY_SCALE&&"（推荐）"}</button>)}</div>
      <p className="text-sm text-[var(--muted-foreground)]">快捷键：Ctrl + / Ctrl − 放大缩小，Ctrl 0 恢复推荐值；Mac 使用 ⌘。</p>
      {!available&&<p className="text-sm text-[var(--muted-foreground)]">正在读取软件的本机显示设置。</p>}
    </fieldset>}
    {status&&<p role="status" className="text-sm text-[var(--muted-foreground)]">{status}</p>}
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  </section>;
}
