"use client";
import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import useSWR from "swr";
import { Sparkles, Maximize2, Minimize2, Copy, SlidersHorizontal } from "lucide-react";
import EditorBridge, { type EmbeddedEditorProps } from "@/components/timeline/EditorBridge";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";
import ReviewMarkdown from "@/components/review/ReviewMarkdown";
import type { WritingMode } from "@/lib/performance/schema";
import type { SkillProgress as WritingProgress } from "@/lib/performance/writing-runner";
import type { WritingDocument } from "@/lib/performance/history";
import {readWritingSse,type WritingPreview} from "@/lib/performance/writing-sse";
type TimelineProgress=WritingProgress&{outputChars?:number;lastEventAge?:number;attempt?:number;activity?:"reasoning"|"streaming"|"waiting"|"transport";sourceCount?:number};

const endpoint="/api/work/performance";
const pill="inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-[var(--muted)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] disabled:opacity-40";
const primary=pill+" !bg-[var(--primary)] !text-white";
const field="min-h-10 w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm";
type DocumentValue={rel:string;title:string;content:string;etag:string;mode:WritingMode};
type GoalChoice={key:string;title:string;category:string};
type Summary={total:number;counts:{task:number;achievement:number;review:number;archive?:number};warnings:string[]};
type Result={content:string;reviewed:true;goalCoverage?:{activeLinked:number;citedLinked:number;substantiveLinked:number;noSource:number;noSupportedOutcome:number;notSelected:number;quantifiedGroups:number;quantifiedRetainedGroups:number};goalLedger?:{goalId:string;title:string;status:string;reason:string;sourceCount:number}[];jobId?:string;reviewKind?:string;warnings:string[];gaps?:{section:string;text:string}[];coverage:{total:number;processed:number;batches:number;failed:number;omitted:number;contributions:number;selected:number;supporting?:number;selectedSupporting?:number;historyPages?:number;historyPagesRead?:number;explicitHistoryComplete?:boolean};evidence:{project:string;role:string;stage:string;quotes:{ref:string;quote:string}[]}[];supportEvidence?:{kind:string;statement:string;quotes:{ref:string;quote:string}[]}[];historyRefs:string[];projectRefs?:string[]};
async function request<T>(url:string,body?:unknown,onProgress?:(p:TimelineProgress)=>void,signal?:AbortSignal,onPreview?:(p:WritingPreview)=>void):Promise<T>{
  const response=await fetch(url,body===undefined?{cache:"no-store",signal}:{method:"POST",headers:{"content-type":"application/json",Accept:"text/event-stream, application/json"},body:JSON.stringify(body),signal});
  if(response.headers.get("content-type")?.includes("text/event-stream")&&response.body)
    return readWritingSse<T,TimelineProgress>(response.body,{onProgress,onPreview},signal);
  if(!response.headers.get("content-type")?.includes("application/json"))throw new Error("服务不可用或登录已过期，请刷新后重试");
  const value=await response.json();if(!response.ok)throw new Error(value.error??"操作失败");return value;
}
const fetcher=<T,>(url:string)=>request<T>(url);
const label=(mode:WritingMode)=>mode==="award"?"报奖词":"绩效自评";
export default function PerformanceWorkspace({today,mode="performance",documentRel,onSaved,control,onBusyChange,onFocus,focused=false}:{today:string;mode?:WritingMode;documentRel?:string;onSaved?:(rel:string)=>void;onFocus?:()=>void;focused?:boolean}&EmbeddedEditorProps){
  const [from,setFrom]=useState(today.slice(0,4)+"-01-01"),[to,setTo]=useState(today);
  const [selectedGoals,setSelectedGoals]=useState<string[]|null>(null),[scopeOpen,setScopeOpen]=useState(true);
  const [history,setHistory]=useState(true),[requirements,setRequirements]=useState(""),[styleRefs,setStyleRefs]=useState<string[]>([]);
  const [limit,setLimit]=useState(mode==="award"?300:1500);
  const [doc,setDoc]=useState<DocumentValue|null>(null),[loading,setLoading]=useState(!!documentRel);
  const [editing,setEditing]=useState(false),[content,setContent]=useState(""),[generated,setGenerated]=useState<Result|null>(null);
  const [generatedScope,setGeneratedScope]=useState<{from:string;to:string;goals:string[]}|null>(null);
  const [busy,setBusy]=useState(""),[error,setError]=useState(""),[status,setStatus]=useState(""),[progress,setProgress]=useState<TimelineProgress|null>(null);
  const [preview,setPreview]=useState<(WritingPreview&{scopeKey:string})|null>(null);
  const running=useRef(false),abortRef=useRef<AbortController|null>(null), draftTitle=useRef<HTMLInputElement>(null);
  const [name,setName]=useState("");
  const resumeStoreKey="workasis-writing-resume-"+mode;
  const [resume,setResume]=useState<{jobId:string;scopeKey:string}|null>(()=>{try{return typeof window!=="undefined"?JSON.parse(sessionStorage.getItem("workasis-writing-resume-"+mode)??"null"):null}catch{return null}});
  const rememberResume=(value:{jobId:string;scopeKey:string}|null)=>{setResume(value);try{if(value)sessionStorage.setItem(resumeStoreKey,JSON.stringify(value));else sessionStorage.removeItem(resumeStoreKey)}catch{/* server task remains recoverable */}};
  const [historySearch,setHistorySearch]=useState(""),[historyYear,setHistoryYear]=useState(""),[historyMode,setHistoryMode]=useState("all");
  const [template,setTemplate]=useState<{content:string;etag:string;rel:string}|null>(null),[templateText,setTemplateText]=useState("");
  const {data:aiState,error:aiStateError}=useSWR<{enabled:boolean;desktopSdk?:{configured:boolean}}> (documentRel?null:"/api/settings/ai",fetcher);
  const aiReady=aiState?.enabled===true&&aiState.desktopSdk?.configured===true;
  const aiHint=aiStateError?"暂时无法确认桌面 AI 状态":!aiState?"正在检查桌面 AI 配置…":!aiState.desktopSdk?.configured?"请先在设置中心配置桌面 AI；也可以直接手写。":!aiState.enabled?"AI 已关闭。请在设置中心授权开启，或直接手写。":"";
  const {data:catalogue,error:goalError}=useSWR<{goals:GoalChoice[];warnings:string[]}>(documentRel?null:endpoint+"?goals=1",fetcher);
  // null represents all records (including unlinked records); [] is an intentionally empty selection.
  const goalKeys=(catalogue?.goals??[]).map(g=>g.key);
  const goals=selectedGoals===null?[]:selectedGoals.filter(key=>goalKeys.includes(key));
  const validGoalScope=selectedGoals===null||goals.length>0;
  const checkedKeys=selectedGoals===null?goalKeys:goals;
  const validDates=!!from&&!!to&&from<=to&&dayjs(to).diff(dayjs(from),"day")<=366;
  const search=new URLSearchParams({from,to,summary:"1"});goals.forEach(g=>search.append("goal",g));
  const {data:summary,error:summaryError}=useSWR<Summary>(!documentRel&&validDates&&validGoalScope&&scopeOpen?endpoint+"?"+search:null,fetcher,{keepPreviousData:false});
  const {data:recentDrafts,mutate:refreshDrafts}=useSWR<{drafts:{id:string;origin:"timeline"|"chat";period:{from:string;to:string};preview:string}[]}>(documentRel?null:endpoint+"?drafts="+mode,fetcher);
  const {data:archive}=useSWR<{documents:WritingDocument[]}>(documentRel?null:endpoint+"?history=1",fetcher);
  useEffect(()=>{if(!documentRel)return;const controller=new AbortController();request<DocumentValue>(endpoint+"?"+new URLSearchParams({document:documentRel}),undefined,undefined,controller.signal).then(d=>{setDoc(d);setContent(d.content);}).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});return()=>controller.abort();},[documentRel]);
  useEffect(()=>()=>abortRef.current?.abort(),[]);
  const scopeKey=JSON.stringify({from,to,goals:[...goals].sort(),mode,limit,requirements,styleRefs:history?[...styleRefs].sort():[],history});
  const currentPreview=preview?.scopeKey===scopeKey&&preview.content?preview:null;
  const dirty=!!currentPreview||(editing&&(doc?content!==doc.content:content.trim().length>0)) || (!!template&&templateText!==template.content);
  const canLeave=()=>!running.current&&(!dirty||window.confirm("尚有未保存的修改，确定离开？"));
  const startEdit=()=>{if(loading||busy||!doc)return;setEditing(true);setError("");};
  const cancel=()=>{if(!canLeave())return;setEditing(false);setContent(doc?.content??"");setGenerated(null);setGeneratedScope(null);setPreview(null);setScopeOpen(true);setError("");};
  async function run(text:string,op:(signal:AbortSignal)=>Promise<void>){if(running.current)return;running.current=true;setBusy(text);setError("");setStatus("");const controller=new AbortController();abortRef.current=controller;try{await op(controller.signal)}catch(e){setError(controller.signal.aborted?"已停止生成，原草稿保留":e instanceof Error?e.message:"操作失败")}finally{running.current=false;setBusy("");setProgress(null);abortRef.current=null;}}
  const generate=()=>{if(!validDates||!validGoalScope)return;if(editing&&content.trim()&&!window.confirm("重新生成会替换当前草稿，继续？"))return;const selected={from,to,goals:[...goals]};if(resume?.scopeKey!==scopeKey)setPreview(null);void run("正在生成",async signal=>{
    const result=await request<Result>(endpoint,{action:"auto",period:{from,to},goals,mode,limit,requirements,styleRefs:history?styleRefs:[],history,...(resume?.scopeKey===scopeKey?{resumeJob:resume.jobId,rewrite:!!content}: {})},p=>{setProgress(p);if(p.jobId)rememberResume({jobId:p.jobId,scopeKey});},signal,p=>{if(!signal.aborted)setPreview({...p,scopeKey});});
    if(!result.reviewed||!result.content)throw new Error("草稿未通过证据及语义检查");
    void refreshDrafts();setPreview(null);setGenerated(result);setContent(result.content);setGeneratedScope(selected);setEditing(true);setScopeOpen(false);setStatus("初稿已生成，可直接修改后确认保存");
  });};
  const openRecentDraft=(id:string)=>{if(!id)return;if(editing&&content.trim()&&!window.confirm("载入草稿会替换当前未保存内容，继续？"))return;void run("正在载入草稿",async signal=>{
    const data=await request<Result&{scope:{period:{from:string;to:string};goals:string[];limit:number;requirements:string;styleRefs:string[];history:boolean};origin:"timeline"|"chat"}>(endpoint+"?"+new URLSearchParams({draftJob:id,mode}),undefined,undefined,signal);
    const {scope}=data;setFrom(scope.period.from);setTo(scope.period.to);setSelectedGoals(scope.goals.length?scope.goals:null);setLimit(scope.limit);setRequirements(scope.requirements);setStyleRefs(scope.styleRefs);setHistory(scope.history);setPreview(null);setGenerated(data);setContent(data.content);setGeneratedScope({...scope.period,goals:scope.goals});setScopeOpen(false);setEditing(true);setStatus("已载入临时核验草稿，修改后确认保存");
  });};
  const manual=()=>{if(!validDates||!validGoalScope)return;if(editing&&content.trim()&&!window.confirm("直接手写会替换当前草稿，继续？"))return;setPreview(null);setGenerated(null);setGeneratedScope({from,to,goals:[...goals]});setEditing(true);setScopeOpen(false);setContent("");};
  const save=()=>void run("正在保存",async signal=>{
    const d=doc?await request<DocumentValue>(endpoint,{action:"updateDocument",rel:doc.rel,etag:doc.etag,content},undefined,signal):await request<DocumentValue>(endpoint,{action:"saveDocument",mode,period:{from:generatedScope?.from??from,to:generatedScope?.to??to},title:name.trim()||label(mode),content,generated:!!generated,manuallyEdited:!!generated&&content!==generated.content,...(generated?.jobId?{jobId:generated.jobId}:{})},undefined,signal);
    setDoc(d);setContent(d.content);setEditing(false);setStatus("已保存到原有工作资料目录");rememberResume(null);setPreview(null);onSaved?.(d.rel);
  });
  const openTemplate=()=>void run("正在加载模板",async signal=>{const value=await request<{content:string;etag:string;rel:string}>(endpoint+"?"+new URLSearchParams({prompt:mode}),undefined,undefined,signal);setTemplate(value);setTemplateText(value.content);});
  const saveTemplate=()=>void run("正在保存模板",async signal=>{if(!template)return;const value=await request<{content:string;etag:string;rel:string}>(endpoint,{action:"savePrompt",mode,content:templateText,etag:template.etag},undefined,signal);setTemplate(value);setTemplateText(value.content);setStatus("模板已保存，下次生成生效");});
  const choice=(key:string,checked:boolean)=>setSelectedGoals(old=>{const current=old===null?goalKeys:old.filter(k=>goalKeys.includes(k));const next=checked?[...new Set([...current,key])]:current.filter(k=>k!==key);return next.length===goalKeys.length&&goalKeys.length>0?null:next;});
  const draftPeriod=generatedScope??{from,to,goals};
  const preset=(kind:"year"|"month"|"quarter")=>{const d=dayjs(today);setFrom(kind==="year"?d.startOf("year").format("YYYY-MM-DD"):kind==="month"?d.startOf("month").format("YYYY-MM-DD"):d.subtract(2,"month").startOf("month").format("YYYY-MM-DD"));setTo(today);};
  const copy=()=>void navigator.clipboard.writeText(content).then(()=>setStatus("已复制正文")).catch(()=>setStatus("无法自动复制，请选择正文复制"));
  return <div className="min-w-0 space-y-4" aria-label={label(mode)}>
    <EditorBridge control={control} onBusyChange={onBusyChange} busy={!!busy} canLeave={canLeave} isDirty={()=>dirty} startEdit={startEdit}/>
    {loading?<p role="status" className="text-sm text-[var(--muted-foreground)]">加载文档…</p>:null}
    {error&&<div role="alert" className="rounded-[10px] bg-red-50 px-3 py-2 text-sm text-red-600 break-words">{error}{resume&&resume.scopeKey===scopeKey&&!busy&&<div className="mt-2"><button className={pill} onClick={()=>{rememberResume(null);setPreview(null);setError("");}}>重新开始</button></div>}</div>}
    {status&&<p role="status" className="text-xs text-[var(--muted-foreground)]">{status}</p>}
    {template&&<div className="space-y-2 rounded-lg border border-[var(--border)] p-3"><div className="flex justify-between items-center"><b className="text-sm">{label(mode)}模板</b><button className={pill} disabled={!!busy} onClick={()=>{if(templateText===template.content||window.confirm("放弃模板修改？"))setTemplate(null)}}>关闭</button></div><p className="text-xs text-[var(--muted-foreground)] break-words">{template.rel} · 修改后下次生成生效，事实与证据校验规则不变。</p><textarea aria-label="写作模板" className={field} rows={12} maxLength={24000} value={templateText} disabled={!!busy} onChange={e=>setTemplateText(e.target.value)}/><button className={primary} disabled={!!busy||!templateText.trim()||templateText===template.content} onClick={saveTemplate}>保存模板</button></div>}
    {(!documentRel||doc)&&!loading&&<>
      {!doc&&scopeOpen&&<div className="space-y-4">
        <div className="flex justify-between items-center"><h2 className="text-lg font-bold">{mode==="award"?"生成报奖词":"绩效总结"}</h2><button className={pill} disabled={!!busy} onClick={openTemplate}>改模板</button></div>{!!recentDrafts?.drafts?.length&&<label className="block text-xs">载入临时 AI 草稿<select aria-label="载入临时 AI 草稿" className={field} value="" disabled={!!busy} onChange={e=>openRecentDraft(e.target.value)}><option value="">选择未归档草稿</option>{recentDrafts.drafts.map(d=><option key={d.id} value={d.id}>{d.period.from}–{d.period.to} · {d.origin==="chat"?"聊天":"时光轴"} · {d.preview}</option>)}</select></label>}
        <div className="rounded-xl border border-[var(--border)] p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">时间范围</h3><div className="flex flex-wrap gap-1"><button className={pill} onClick={()=>preset("year")} disabled={!!busy}>本年</button><button className={pill} onClick={()=>preset("month")} disabled={!!busy}>本月</button><button className={pill} onClick={()=>preset("quarter")} disabled={!!busy}>最近三个月</button></div></div>
          <div className="grid grid-cols-2 gap-2"><label className="text-xs">开始日期<input type="date" aria-label="开始日期" value={from} disabled={!!busy} onChange={e=>setFrom(e.target.value)} className={field}/></label><label className="text-xs">结束日期<input type="date" aria-label="结束日期" value={to} disabled={!!busy} onChange={e=>setTo(e.target.value)} className={field}/></label></div>
          {!validDates&&<p role="alert" className="text-xs text-red-600">请选择不超过一年的有效日期范围</p>}
          <details className="rounded-lg bg-[var(--muted)] p-3"><summary className="cursor-pointer text-sm font-semibold">{selectedGoals===null?"全部工作记录":`已选 ${goals.length} 个工作目标`}</summary>
            {goalError?<p className="text-xs text-red-600">目标加载失败</p>:!catalogue?<p className="text-xs text-[var(--muted-foreground)]">正在加载工作目标…</p>:<div className="max-h-56 space-y-1 overflow-y-auto">{catalogue.goals.map(g=><label key={g.key} className="flex gap-2 text-sm py-1"><input type="checkbox" checked={checkedKeys.includes(g.key)} disabled={!!busy} onChange={e=>choice(g.key,e.target.checked)}/><span>{g.title}<span className="ml-1 text-xs text-[var(--muted-foreground)]">{g.category}</span></span></label>)}</div>}
            <div className="mt-1 flex gap-1"><button className={pill} disabled={!!busy||selectedGoals===null} onClick={()=>setSelectedGoals(null)}>全选</button><button className={pill} disabled={!!busy||!checkedKeys.length} onClick={()=>setSelectedGoals([])}>清除</button></div>
            {!validGoalScope&&<p role="alert" className="mt-2 text-xs text-red-600">请至少选择一个工作目标，或全选。</p>}
          </details>
          <p className="text-xs text-[var(--muted-foreground)]">{!validGoalScope?"未选择工作目标":summary?`已发现 ${summary.total} 条记录 · ${summary.counts.task} 条任务 · ${summary.counts.achievement} 条成就 · ${summary.counts.review} 篇复盘${summary.counts.archive?` · ${summary.counts.archive} 条档案材料`:""}`:summaryError?"数量统计暂不可用，生成时会重新读取资料":"正在统计范围内的工作记录…"}</p>
          {!!summary?.warnings.length&&<details className="text-xs text-amber-700"><summary>范围提示（{summary.warnings.length}）</summary>{summary.warnings.map((s,i)=><p key={i}>{s}</p>)}</details>}
          <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={history} disabled={!!busy} onChange={e=>setHistory(e.target.checked)}/><span>自动参考历史绩效与获奖</span></label>
          <details className="border-t border-[var(--border)] pt-3 text-sm"><summary className="cursor-pointer font-medium flex items-center gap-1"><SlidersHorizontal size={14}/> 写作要求（可选） · {limit} 字内</summary><div className="mt-2 space-y-2"><label className="block text-xs">目标字数<input type="number" min={40} max={6000} value={limit} disabled={!!busy} onChange={e=>setLimit(Number(e.target.value))} className={field}/></label><label className="block text-xs">写作要求<textarea className={field} rows={3} maxLength={3000} value={requirements} disabled={!!busy} onChange={e=>setRequirements(e.target.value)} placeholder="例如：突出客户价值、保留本期有据可查的量化指标"/></label>{history&&<div className="space-y-2"><p className="text-xs font-semibold">指定历史参考（已选 {styleRefs.length} 篇）</p><div className="grid grid-cols-3 gap-1"><input aria-label="搜索历史资料" placeholder="搜索" className={field} value={historySearch} onChange={e=>setHistorySearch(e.target.value)}/><select aria-label="历史年份" className={field} value={historyYear} onChange={e=>setHistoryYear(e.target.value)}><option value="">全部年份</option>{[...new Set((archive?.documents??[]).flatMap(d=>d.rel.match(/(?:19|20)\d{2}/g)??[]))].sort().reverse().map(y=><option key={y}>{y}</option>)}</select><select aria-label="历史类别" className={field} value={historyMode} onChange={e=>setHistoryMode(e.target.value)}><option value="all">全部</option><option value="performance">绩效</option><option value="award">获奖</option></select></div><div className="max-h-48 overflow-y-auto space-y-1">{(archive?.documents??[]).filter(d=>(historyMode==="all"||d.mode===historyMode)&&(!historyYear||d.rel.includes(historyYear))&&(!historySearch||d.rel.toLocaleLowerCase().includes(historySearch.toLocaleLowerCase()))).map(d=><label key={d.rel} className="flex gap-2 text-xs break-all"><input type="checkbox" disabled={!!busy} checked={styleRefs.includes(d.rel)} onChange={e=>setStyleRefs(old=>e.target.checked?[...old,d.rel]:old.filter(r=>r!==d.rel))}/>{d.rel}</label>)}</div><button className={pill} disabled={!!busy||!styleRefs.length} onClick={()=>setStyleRefs([])}>清除指定参考</button></div>}</div></details>
        </div>
        <div className="flex flex-wrap items-center gap-2"><button className={pill} disabled={!!busy||!aiReady||!validDates||!validGoalScope||limit<40||limit>6000} onClick={generate}><Sparkles size={14}/>{currentPreview&&resume?.scopeKey===scopeKey?"继续生成":content?"让 AI 重写":"生成初稿"}</button><button className={primary} disabled={!!busy||!validDates||!validGoalScope} onClick={manual}>直接手写</button></div>{aiHint&&<p className="text-xs text-[var(--muted-foreground)]">{aiHint}</p>}
      </div>}
      {busy==="正在生成"&&<div className="rounded-lg border border-[var(--border)] p-3 text-sm" role="status"><p>{progress?.phase==="reading"?`正在读取事实资料 ${progress.done}/${progress.total}`:progress?.phase==="reviewing"?"正在校验引用和语义归因":progress?.phase==="writing"&&((progress.attempt??1)>1)?"程序发现客观校验问题，正在定向修正":progress?.phase==="writing"?(progress.activity==="reasoning"?"已收到模型推理进展":progress.activity==="streaming"?"模型正在输出初稿":progress.activity==="transport"?"连接中，等待模型事件":progress.activity==="waiting"?"等待模型输出（尚无新事件）":"正在生成初稿"):"正在准备范围内资料"}</p>
        {progress&&<p className="mt-1 text-xs text-[var(--muted-foreground)]">{[typeof progress.elapsed==="number"?`已用 ${progress.elapsed} 秒`:"",typeof progress.sourceCount==="number"?`${progress.sourceCount} 条事实资料`:"",typeof progress.outputChars==="number"?`已收到 ${progress.outputChars} 字符正文`:"",typeof progress.lastEventAge==="number"?`距最近事件 ${progress.lastEventAge} 秒`:""].filter(Boolean).join(" · ")}</p>}
        <button className={pill+" mt-2"} onClick={()=>abortRef.current?.abort()}>停止生成</button></div>}
      {currentPreview&&<section aria-label="未核验实时预览" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/40 p-3 sm:p-4"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{busy==="正在生成"?"实时初稿预览":"已保留的未核验预览"}</h3><span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">未核验 · 不可归档</span></div><p className="text-xs text-[var(--muted-foreground)]">{editing?"预览与原初稿分开，核验成功后才替换原初稿。":"待完整证据和语义核验通过后，才能确认保存。"}{busy!=="正在生成"&&" 可继续同一范围生成。"}</p><div aria-label="实时普通正文" className="whitespace-pre-wrap break-words text-sm leading-relaxed">{currentPreview.content}</div></section>}
      {(doc||editing)&&<>
        {!doc&&(!scopeOpen)&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--muted)] p-2 text-xs"><span>{draftPeriod.from} 至 {draftPeriod.to} · {draftPeriod.goals.length?`${draftPeriod.goals.length} 个工作目标`:"全部工作记录"}</span><button className={pill} disabled={!!busy} onClick={()=>setScopeOpen(true)}>调整范围</button></div>}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${doc?"bg-green-100 text-green-700":"bg-amber-100 text-amber-700"}`}>{doc?"已保存":currentPreview?"原初稿待确认":"初稿待确认"}</span><div className="flex flex-wrap gap-1.5 items-center">
          {!doc&&!scopeOpen&&<button className={pill} disabled={!!busy} onClick={openTemplate}>改模板</button>}
          {onFocus&&<button className={pill} disabled={!!busy} onClick={onFocus}>{focused?<Minimize2 size={13}/>:<Maximize2 size={13}/>} {focused?"退出全屏":"全屏阅读"}</button>}
          {!editing&&doc?<button className={pill} disabled={!!busy} onClick={startEdit}>编辑</button>:<><button className={primary} disabled={!!busy||!content.trim()} onClick={save}>{doc?"保存修改":"确认保存"}</button><button className="rounded-full px-3 py-1.5 text-xs text-[var(--muted-foreground)]" disabled={!!busy} onClick={cancel}>取消编辑</button></>}
          {!editing&&doc&&<button className={pill} disabled={!!busy} onClick={copy}><Copy size={13}/> 复制正文</button>}
        </div></div>
        {!doc&&editing&&<label className="block text-xs text-[var(--muted-foreground)]">文件标题（可选）<input ref={draftTitle} className={field} value={name} disabled={!!busy} onChange={e=>setName(e.target.value)} placeholder={label(mode)} maxLength={80}/></label>}
        {editing?<LiveMarkdownEditor preserveSoftBreaks value={content} onChange={setContent} aria-label="可编辑正文" disabled={!!busy} rows={Math.max(18,content.split("\n").length+2)} className="w-full"/>:<ReviewMarkdown preserveSoftBreaks content={content} domain="work"/>}
        <div className="flex justify-between items-center text-xs text-[var(--muted-foreground)]"><span>{[...content.replace(/\s/g,"")].length} 字{!doc&&` / ${limit} 字`}</span>{editing&&<button className={pill} onClick={copy}><Copy size={13}/> 复制正文</button>}</div>
        {generated&&<details className="rounded-lg border border-[var(--border)] p-3 text-sm"><summary className="cursor-pointer font-semibold">AI 整理依据 · {generated.coverage.selected} 项贡献{generated.coverage.selectedSupporting? ` · ${generated.coverage.selectedSupporting} 项辅助材料`:""}</summary><p className="text-xs my-2 text-[var(--muted-foreground)]">{generated.coverage.processed}/{generated.coverage.total} 条资料{generated.reviewKind==="same-session-semantic-review"?"已提供给 Agent":"完成整理"}，{generated.coverage.failed} 批失败，{generated.coverage.omitted} 项候选未作为事实，已通过证据校验及同会话语义自检。{content!==generated.content&&" 正文已人工修改，修改部分未经 AI 再检视。"}</p>{generated.goalCoverage&&generated.goalCoverage.activeLinked>0&&<p className="text-xs my-2 text-[var(--muted-foreground)]">工作目标实际成果引用 {generated.goalCoverage.substantiveLinked}/{generated.goalCoverage.activeLinked}，{generated.goalCoverage.noSource?`${generated.goalCoverage.noSource} 个无本期材料。`:""}量化结果保留组 {generated.goalCoverage.quantifiedRetainedGroups}/{generated.goalCoverage.quantifiedGroups}。</p>}{!!generated.goalLedger?.filter(g=>g.status==="no-supported-outcome"||g.status==="not-selected").length&&<details className="text-xs my-2"><summary className="cursor-pointer">目标取舍说明（模型依据）</summary>{generated.goalLedger.filter(g=>g.status==="no-supported-outcome"||g.status==="not-selected").map(g=><p key={g.goalId} className="mt-1 break-words">{g.title}：{g.reason}</p>)}</details>}{generated.warnings.map((w,i)=><p className="text-xs text-amber-700" key={i}>{w}</p>)}{generated.evidence.map((a,i)=><div key={i} className="my-2 border-t border-[var(--border)] pt-2"><b>{a.project}</b><span className="text-xs text-[var(--muted-foreground)]"> · {a.role} · {a.stage}</span>{a.quotes.map((q,j)=><p key={j} className="text-xs mt-1 break-words">{q.quote}<br/><span className="text-[var(--muted-foreground)]">{q.ref}</span></p>)}</div>)}{generated.supportEvidence?.map((a,i)=><div key={"support"+i} className="my-2 border-t border-[var(--border)] pt-2"><b>辅助材料 · {a.statement}</b>{a.quotes.map((q,j)=><p key={j} className="text-xs mt-1 break-words">{q.quote}<br/><span className="text-[var(--muted-foreground)]">{q.ref}</span></p>)}</div>)}{!!generated.historyRefs.length&&<p className="text-xs break-words">参考历史资料：{generated.historyRefs.join("、")}</p>}{!!generated.projectRefs?.length&&<p className="text-xs break-words">参考目标与项目资料：{generated.projectRefs.join("、")}</p>}</details>}
        {!!generated?.gaps?.length&&<details className="rounded-lg border border-[var(--border)] p-3 text-sm"><summary className="cursor-pointer text-xs text-amber-700">待补事项（{generated.gaps.length}，不属于提交正文）</summary>{generated.gaps.map((g,i)=><p key={i} className="my-1 text-xs">{g.section} · {g.text}</p>)}</details>}{generated?.coverage.historyPages!==undefined&&<p className="text-xs text-[var(--muted-foreground)]">历史与项目背景：已提供 {generated.coverage.historyPagesRead}/{generated.coverage.historyPages} 页</p>}{generated?.warnings.length ? <p className="text-xs text-amber-700">部分资料未纳入，详情可展开“AI 整理依据”。</p> : null}
      </>}
    </>}
  </div>;
}
