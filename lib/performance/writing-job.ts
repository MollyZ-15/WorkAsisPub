import {buildOutcomeCandidates,selectOutcomeCandidates,evaluateOutcomeRetention} from "./writing-outcomes";
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { VaultStore } from "@/lib/vault/store";
import { collectEvidence, writingGoals } from "./evidence";
import { relatedWritingHistory, listWritingDocuments } from "./history";
import { projectContext } from "./project-context";
import { readWritingPrompt } from "./prompts";
import { autoSchema, roles, stages, supportKinds, type Evidence } from "./schema";
import { packEvidence, packContext, CONTEXT_BUDGET, type PackedEvidence, type FactPage, type ContextPage } from "./writing-pack";
import { numericClaims } from "./numeric-claims";
import {buildGoalInventory,compactGoalInventory,validateGoalCoverage,type GoalInventory} from "./writing-coverage";
import {writingCoverageLedgerSchema} from "./writing-coverage-schema";
import { sameArchiveClaim,scopeArchiveSources } from "./archive-evidence";
import { vaultContext } from "@/lib/agent/vault-context";

export const WRITING_SCOPE=autoSchema.omit({action:true,resumeJob:true,rewrite:true});
export type WritingScope=z.infer<typeof WRITING_SCOPE>;
const block=z.object({section:z.string().max(160).default(""),text:z.string().min(1).max(6000),kind:z.enum(["contribution",...supportKinds,"recognition"]),role:z.enum(roles).optional(),stage:z.enum(stages).optional(),
 citations:z.array(z.object({id:z.string().min(1).max(30),quote:z.string().min(2).max(3000)}).strict()).min(1).max(10)}).strict();
const draftSchema=z.object({blocks:z.array(block).min(1).max(40),gaps:z.array(z.object({section:z.string().max(160),text:z.string().min(1).max(500)}).strict()).max(20).default([]),coverage:writingCoverageLedgerSchema.optional()}).strict();
const checkSchema=z.array(z.object({index:z.number().int().nonnegative(),passed:z.boolean(),reason:z.string().min(1).max(1000)}).strict()).min(1).max(40);
export type WritingDraft=z.infer<typeof draftSchema>;
type Draft=WritingDraft;
export type WritingSnapshot={scope:WritingScope;prompt:string;promptRel:string;sources:PackedEvidence[];facts:FactPage[];contexts:ContextPage[];warnings:string[];fingerprint:string;goalInventory?:GoalInventory};
type DirectState={runId?:string;started?:number;observed?:boolean;preview?:string;contextIds:string[];contextOmitted:number;factsOffered:boolean};
type Job={id:string;generation:string;sessionKey:string|null;owner:string|null;origin:"timeline"|"chat";created:number;expires:number;status:"ready"|"submitted"|"verified";snapshot:WritingSnapshot;seenFacts:number[];seenContexts:number[];revision:number;draft?:Draft;checks?:z.infer<typeof checkSchema>;lastError?:string;paused?:boolean;direct?:DirectState;accepted?:{revision:number;draft:Draft;checks:z.infer<typeof checkSchema>};};
const ttl=24*60*60*1000;
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
function dbWork<T>(file:string,fn:(db:Database.Database)=>T):T{
 const db=new Database(file);try{db.pragma("journal_mode = WAL");db.exec("CREATE TABLE IF NOT EXISTS writing_jobs(id TEXT PRIMARY KEY,generation TEXT NOT NULL,session_key TEXT,owner TEXT,origin TEXT NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL); CREATE INDEX IF NOT EXISTS writing_jobs_owner ON writing_jobs(owner); CREATE INDEX IF NOT EXISTS writing_jobs_session ON writing_jobs(session_key); CREATE TABLE IF NOT EXISTS writing_session_fences (session TEXT NOT NULL,generation TEXT NOT NULL,PRIMARY KEY(session,generation)); CREATE TABLE IF NOT EXISTS writing_direct_sessions (session TEXT NOT NULL,generation TEXT NOT NULL,PRIMARY KEY(session,generation));");
 return db.transaction(()=>{db.prepare("DELETE FROM writing_jobs WHERE expires < ?").run(Date.now());return fn(db)}).immediate();}finally{db.close()}
}
const parseRow=(row:unknown)=>row?JSON.parse((row as {body:string}).body) as Job:null;
function load(db:Database.Database,id:string){const job=parseRow(db.prepare("SELECT body FROM writing_jobs WHERE id=?").get(id));if(!job)throw Error("写作任务不存在或临时进度已经过期，请重新生成");return job;}
function save(db:Database.Database,job:Job){db.prepare("INSERT INTO writing_jobs VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET session_key=excluded.session_key,owner=excluded.owner,expires=excluded.expires,status=excluded.status,body=excluded.body").run(job.id,job.generation,job.sessionKey,job.owner,job.origin,job.expires,job.status,JSON.stringify(job));if(job.owner)db.prepare("INSERT OR IGNORE INTO writing_session_fences VALUES(?,?)").run(job.owner,job.generation);}
function current(file:string){const v=vaultContext(file);if(!v.ready||v.switching)throw Error("当前数据目录 AI 暂停");return v.generation;}
function resolveNative(db:Database.Database,generation:string,sessionKey:string){if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_native_sessions'").get())return null;return (db.prepare("SELECT native_session_id FROM ai_native_sessions WHERE app_session_id=?").get(generation+":"+sessionKey) as {native_session_id?:string}|undefined)?.native_session_id??null;}
function authorize(db:Database.Database,job:Job,generation:string,nativeId:string){
 if(job.generation!==generation)throw Error("写作任务属于其他数据目录");
 if(job.owner!==null&&job.owner!==nativeId)throw Error("该写作任务不属于当前会话");
 if(job.owner===null){if(!job.sessionKey||resolveNative(db,generation,job.sessionKey)!==nativeId)throw Error("该写作任务不属于当前原生会话");job.owner=nativeId;}
}
export function writingOnlyForSession(file:string,nativeId:string,generation:string){
 return dbWork(file,db=>{
   const hasMapping=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_native_sessions'").get();
   const direct=db.prepare("SELECT 1 FROM writing_direct_sessions WHERE generation=? AND session=?").get(generation,nativeId);if(direct)return true;
   const owned=db.prepare("SELECT 1 FROM writing_session_fences WHERE generation=? AND session=? LIMIT 1").get(generation,nativeId)??db.prepare("SELECT 1 FROM writing_jobs WHERE generation=? AND owner=? LIMIT 1").get(generation,nativeId);
   if(owned||!hasMapping)return !!owned;
   return !!db.prepare("SELECT 1 FROM writing_jobs j JOIN ai_native_sessions n ON n.app_session_id=j.generation||':'||j.session_key WHERE j.generation=? AND j.owner IS NULL AND n.native_session_id=? LIMIT 1").get(generation,nativeId);
 });
}
/** Direct Timeline writers can never invoke tools; persist the native fence even after task TTL. */
export function writingDirectForSession(file:string,nativeId:string,generation:string){
 return dbWork(file,db=>{
  if(db.prepare("SELECT 1 FROM writing_direct_sessions WHERE generation=? AND session=?").get(generation,nativeId))return true;
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_native_sessions'").get())return false;
  const j=db.prepare("SELECT j.body FROM writing_jobs j JOIN ai_native_sessions n ON n.app_session_id=j.generation||':'||j.session_key WHERE j.generation=? AND j.origin='timeline' AND n.native_session_id=? LIMIT 1").get(generation,nativeId);
  if(!parseRow(j)?.direct)return false;
  db.prepare("INSERT OR IGNORE INTO writing_direct_sessions VALUES(?,?)").run(nativeId,generation);return true;
 });
}
function scopeKey(scope:WritingScope){return hash({...scope,goals:[...scope.goals].sort(),styleRefs:[...scope.styleRefs].sort()});}
export async function collectWritingSnapshot(store:VaultStore,scope:WritingScope):Promise<WritingSnapshot>{
 const data=await collectEvidence(store,scope.period,scope.goals);
 const query=data.sources.map(s=>s.label).join(" ")+scope.requirements;
 if(!scope.history&&scope.styleRefs.length)throw Error("已关闭历史参考，不能同时选择历史文档");
 const history=await relatedWritingHistory(store,scope.period,query,scope.styleRefs,false,true,scope.history);
 const goals=(await writingGoals(store)).goals;
 const archive=scopeArchiveSources(history.evidence,scope.goals,goals,data.sources);
 const project=await projectContext(store,scope.period,goals,scope.goals,data.sources,true);
 const template=await readWritingPrompt(store,scope.mode);
 const {sources,pages:facts}=packEvidence([...data.sources,...archive,...project.evidence]);
 if(!sources.length)throw Error("选定范围没有可核验的工作记录");
 const {pages:contexts}=packContext([...history.refs.map(r=>({...r,kind:"history" as const,explicit:scope.styleRefs.includes(r.ref)})),...project.refs.map(r=>({...r,kind:"project" as const}))]);
 const warnings=[...data.warnings,...history.warnings,...project.warnings];
 const goalInventory=buildGoalInventory(goals,scope.goals,sources,scope.mode);
 if(goalInventory.groups.reduce((n,g)=>n+g.sourceIds.length,0)!==sources.length)throw Error("目标范围与事实映射不一致，不能继续写作");
 const fingerprint=hash({scope:scopeKey(scope),sources:sources.map(s=>s.id),contexts:contexts.flatMap(p=>p.rows.map(r=>[r.ref,r.digest,r.part])),prompt:template.etag,goalInventory});
 return {scope,prompt:template.content,promptRel:template.rel,sources,facts,contexts,warnings,fingerprint,goalInventory};
}
export async function prepareWritingJob(file:string,store:VaultStore,input:WritingScope,resumeId?:string,owner?:string){
 const scope=WRITING_SCOPE.parse(input);const generation=current(file);const snapshot=await collectWritingSnapshot(store,scope);
 if(current(file)!==generation)throw Error("数据目录已切换");
 if(resumeId){
  return dbWork(file,db=>{const j=load(db,resumeId);if(j.generation!==generation||scopeKey(j.snapshot.scope)!==scopeKey(scope)||j.origin!==(owner?"chat":"timeline")||(owner&&j.owner!==owner))throw Error("恢复任务与当前范围或会话不符");
   if(j.snapshot.fingerprint!==snapshot.fingerprint)throw Error(j.snapshot.goalInventory?"本期原文、历史资料或模板已经变化，请重新生成，旧稿不被覆盖":"旧版临时任务未记录目标覆盖账本，请重新生成，旧稿保留");j.expires=Date.now()+ttl;j.paused=false;save(db,j);return j;});
 }
 const id=randomUUID();const job:Job={id,generation,sessionKey:owner?null:"writing-"+id,owner:owner??null,origin:owner?"chat":"timeline",created:Date.now(),expires:Date.now()+ttl,status:"ready",snapshot,seenFacts:[],seenContexts:[],revision:0};
 if(JSON.stringify(job).length>12_000_000)throw Error("本次素材超出临时任务安全预算，请缩小期间或目标");
 return dbWork(file,db=>{save(db,job);return job;});
}
export function getTimelineWritingJob(file:string,id:string){const generation=current(file);return dbWork(file,db=>{const j=load(db,id);if(j.origin!=="timeline"||j.generation!==generation)throw Error("当前时光轴无此任务");return j;});}
export function markWritingError(file:string,id:string,error:string){try{dbWork(file,db=>{const j=load(db,id);j.lastError=error.slice(0,500);j.paused=true;save(db,j);});}catch{/* cancellation never obscures original failure */}}
function withJob<T>(file:string,id:string,nativeId:string,fn:(job:Job)=>T){
 const generation=current(file);return dbWork(file,db=>{const job=load(db,id);authorize(db,job,generation,nativeId);if(job.paused)throw Error("临时任务已停止，请从时光轴相同范围重新继续");const out=fn(job);job.expires=Date.now()+ttl;save(db,job);return out;});
}
const add=(ary:number[],i:number)=>{if(!ary.includes(i))ary.push(i)};
function contextMandatory(job:Job){return job.snapshot.contexts.flatMap((p,i)=>p.rows.some(r=>r.explicit)?[i]:[]);}
function explicitContextsComplete(job:Job){return job.direct?job.snapshot.contexts.flatMap(p=>p.rows).filter(r=>r.explicit).every(r=>job.direct!.contextIds.includes(r.id)):contextMandatory(job).every(i=>job.seenContexts.includes(i));}
function pageInfo(job:Job){return {factPages:job.snapshot.facts.length,contextPages:job.snapshot.contexts.length,requiredContextPages:contextMandatory(job),factsRead:job.seenFacts.length,contextsRead:job.seenContexts.length};}
export function beginWriting(file:string,id:string,nativeId:string){
 return withJob(file,id,nativeId,job=>{const s=job.snapshot;const first=s.facts[0];
  const goalInventory=s.goalInventory?compactGoalInventory(s.goalInventory):undefined;
  const outcomeCandidates=s.goalInventory?selectOutcomeCandidates(buildOutcomeCandidates(s.sources,s.goalInventory).candidates,s.scope.mode==="award"?12:20):undefined;
  const remaining=CONTEXT_BUDGET-JSON.stringify({prompt:s.prompt,goalInventory,outcomeCandidates}).length-1500;
  if(remaining<=0)throw Error("目标清单与模板超过单次写作上下文预算，请缩小目标范围");
  const firstFact=first.chars<=remaining?first:undefined;if(firstFact)add(job.seenFacts,0);
  let firstContext:ContextPage|undefined;if(s.contexts[0]?.rows.some(r=>r.explicit)&&((firstFact?.chars??0)+s.contexts[0].chars<remaining)){firstContext=s.contexts[0];add(job.seenContexts,0);}
  const catalog=[...new Map(s.contexts.flatMap(p=>p.rows.map(r=>[r.ref,{ref:r.ref,kind:r.kind,explicit:r.explicit,parts:r.parts}] as const))).values()];
  return {jobId:job.id,scope:s.scope,goalInventory,outcomeCandidates,template:{rel:s.promptRel,text:s.prompt},pageCount:pageInfo(job),factPage:firstFact?{index:0,groups:factGroupsWithGoalId(s,firstFact)}:undefined,contextPage:firstContext?{index:0,rows:firstContext.rows}:undefined,
   historyCatalog:JSON.stringify(catalog).length<Math.max(0,remaining-(firstFact?.chars??0)-(firstContext?.chars??0))?catalog:undefined,contextCatalogSummary:{documents:catalog.length,explicit:catalog.filter(r=>r.explicit).length},warnings:s.warnings,status:job.status,revision:job.revision,previousDraft:job.draft?{blocks:job.draft.blocks.map(b=>({section:b.section,text:b.text})),gaps:job.draft.gaps,acceptedRevision:job.accepted?.revision}:undefined};

 });
}
function factGroupsWithGoalId(s:WritingSnapshot,page:FactPage){
 const byKey=new Map(s.goalInventory?.groups.filter(g=>g.key!==null).map(g=>[g.key,g.goalId])??[]);
 return page.groups.map(g=>({...g,...(s.goalInventory?{goalId:g.goal?byKey.get(g.goal.key)??"U":"U"}:{})}));
}
export function readWritingPage(file:string,id:string,nativeId:string,kind:"facts"|"context",index:number){
 return withJob(file,id,nativeId,job=>{if(!Number.isInteger(index)||index<0)throw Error("页码非法");const pages=kind==="facts"?job.snapshot.facts:job.snapshot.contexts;if(index>=pages.length)throw Error("页码超出任务清单");const page=pages[index];
 if(kind==="facts")add(job.seenFacts,index);else add(job.seenContexts,index);return {kind,index,page:kind==="facts"?{...page,groups:factGroupsWithGoalId(job.snapshot,page as FactPage)}:page,pageCount:pageInfo(job)};});
}
export function writingSources(file:string,id:string,nativeId:string,ids:string[]){
 return withJob(file,id,nativeId,job=>{if(!ids.length||new Set(ids).size!==ids.length||ids.length>8)throw Error("请提供1–8个不同证据 ID");const found=ids.map(id=>{const s=job.snapshot.sources.find(x=>x.shortId===id);if(!s)throw Error("证据不属于当前范围");return s;});
 const rows=found.map(({shortId,kind,ref,date,text,goal,id,archive})=>({id:shortId,originHash:id,kind,ref,date,text,goal,archive}));if(JSON.stringify(rows).length>CONTEXT_BUDGET)throw Error("原文超过单次读取预算，请减少本次证据 ID");return {sources:rows};});
}
function render(draft:Draft){let heading="";return draft.blocks.map(b=>{const prefix=b.section&&b.section!==heading?"## "+b.section+"\n\n":"";heading=b.section;return prefix+b.text;}).join("\n\n");}
export type WritingValidationIssue =
 | {kind:"numeric";block:number;claim:string;citationIds:string[];quotedSameValue:string[]}
 | {kind:"length";actual:number;limit:number}
 | {kind:"check-coverage";expected:number[];received:number[]}
 | {kind:"evidence";block:number;code:string;message:string;citationIds:string[]}
 | {kind:"coverage";goalId:string;code:string;message:string};
/** Only objective, enumerable errors are eligible for the bounded same-session repair. */
export class WritingValidationError extends Error {
 constructor(readonly issues:readonly WritingValidationIssue[]){
  const numbers=issues.filter((i):i is Extract<WritingValidationIssue,{kind:"numeric"}>=>i.kind==="numeric");
  const length=issues.find((i):i is Extract<WritingValidationIssue,{kind:"length"}>=>i.kind==="length");
  const evidence=issues.filter((i):i is Extract<WritingValidationIssue,{kind:"evidence"}>=>i.kind==="evidence");
  const coverage=issues.filter((i):i is Extract<WritingValidationIssue,{kind:"coverage"}>=>i.kind==="coverage");
  const brief=numbers.length?`${numbers.length} 项数字/单位/限定条件没有本段原文依据（${numbers.slice(0,6).map(i=>`第 ${i.block} 段 ${i.claim}`).join("、")}${numbers.length>6?"等":""}）`:"";
  super([coverage.length?`${coverage.length} 项目标覆盖问题（${coverage.slice(0,5).map(i=>`${i.goalId} ${i.message}`).join("、")}${coverage.length>5?"等":""}）`:"",evidence.length?`${evidence.length} 项事实证据或归属校验问题（${evidence.slice(0,5).map(i=>`第 ${i.block} 段 ${i.message}`).join("、")}${evidence.length>5?"等":""}）`:"",brief,length?`正文 ${length.actual} 字超过用户字数上限 ${length.limit} 字`:"",issues.some(i=>i.kind==="check-coverage")?"逐段自检索引与正文块不一致（待补项不计入）":""].filter(Boolean).join("；"));
  this.name="WritingValidationError";
 }
}
function validate(job:Job,raw:unknown,enforceCoverage=true){
 const draft=draftSchema.parse(raw);const snapshot=job.snapshot;const issues:WritingValidationIssue[]=[];
 if(job.seenFacts.length!==snapshot.facts.length)throw Error("尚有事实页未读取，不能声称本期资料已完整整理");
 if(!explicitContextsComplete(job))throw Error("明确选择的历史资料尚未全部读取");
 for(const [i,b] of draft.blocks.entries()){
  const citationIds=[...new Set(b.citations.map(c=>c.id))];
  const issue=(code:string,message:string)=>{if(!issues.some(v=>v.kind==="evidence"&&v.block===i+1&&v.code===code))issues.push({kind:"evidence",block:i+1,code,message,citationIds});};
  if(b.kind==="contribution"&&(!b.role||["待确认","他人"].includes(b.role)||!b.stage||["待确认","计划"].includes(b.stage)))issue("role-stage","缺少已完成成果的本人归因或阶段");
  if(b.kind!=="contribution"&&(b.role||b.stage))issue("support-role","辅助事实不可标记为个人成果角色或阶段");
  if(new Set(b.citations.map(c=>c.id+"\0"+c.quote)).size!==b.citations.length)issue("duplicate-citation","同一段引用不可重复");
  if(snapshot.scope.mode==="award"&&b.kind!=="contribution"&&b.kind!=="recognition")issue("award-kind","报奖词不能将计划、求助、他人帮助等辅助事实当成获奖成果");
  if(/\b[xX]{2,}\b|\b[Tt][Bb][Dd]\b|\b[Tt][Bb][Cc]\b|待确认|待补充|未填写/.test(b.text))issue("unknown-placeholder","正文不能包含未知占位或待确认事实");
  const cited=b.citations.flatMap(c=>{
   const source=snapshot.sources.find(s=>s.shortId===c.id);
   if(!source||source.date<snapshot.scope.period.from||source.date>snapshot.scope.period.to||(!source.text.includes(c.quote)&&!source.archive?.headings?.some(h=>h.includes(c.quote)))){issue("citation","引用不属本期或不是逐字原文");return [];}
   const a=source.archive;
   if(a&&(a.period.from<snapshot.scope.period.from||a.period.to>snapshot.scope.period.to)){issue("archive-period","档案覆盖周期未完全落在本期");return [];}
   if(a?.fact==="plan"&&b.kind!=="plan"&&b.kind!=="request")issue("plan-as-result","档案计划不能作为已经完成的贡献或荣誉");
   if(a?.fact==="honor"&&b.kind!=="recognition")issue("honor-as-result","本期获奖荣誉不能作为本期技术贡献");
   return [{source,quote:c.quote}];
  });
  const cites=cited.map(c=>c.quote);
  if(cited.length&&!cited.some(c=>c.source.text.includes(c.quote)))issue("heading-only","档案标题可作为项目及角色依据，但每段还须引用事实正文");
  if(cited.some(c=>c.source.archive?.goalScope==="corroboration-required")&&!cited.some(c=>c.source.goal&&snapshot.scope.goals.includes(c.source.goal.key)&&(!c.source.archive||c.source.archive.goalScope==="explicit-link")))issue("goal-scope","档案候选须引用明确关联所选工作目标的同项目原始工作证据");
  if(b.kind==="recognition"&&cited.some(c=>c.source.archive?.fact==="honor"&&["team","unknown"].includes(c.source.archive.attribution))&&!/(?:团队|联合|共同|协作|集体|team|joint|collaborat)/i.test(b.text))issue("team-honor","团队或归属未知的荣誉不能写成本人个人奖");
  if(b.kind==="recognition"&&cited.length===b.citations.length&&!cited.some(c=>c.source.archive?.fact==="honor"))issue("honor-source","荣誉陈述须引用本期获奖记录");
  if(b.kind==="contribution"){
   const archiveTeam=cited.filter(c=>c.source.archive?.attribution==="team"||c.source.archive?.attribution==="unknown");
   if(archiveTeam.length&&!cited.some(c=>!c.source.archive||c.source.archive.attribution==="individual-award"||c.source.archive.attribution==="explicit-self"||c.source.archive.attribution==="self-report"||c.source.archive.personalAction))issue("team-role","团队或归属未知的档案成果需要同项目本人行动证据");
   // Team metrics are admissible, but retain collective attribution instead of treating the result as solely the person's.
   if(archiveTeam.some(c=>numericClaims(c.quote).some(n=>numericClaims(b.text).includes(n)))&&!/(?:团队|联合|共同|协作|配合|支撑|参与|集体|team|joint|collaborat)/i.test(b.text))issue("team-metric","团队档案指标需保留集体或协作归属");
   if(draft.blocks.slice(0,i).some(p=>p.kind==="contribution"&&sameArchiveClaim(p.text,b.text)))issue("duplicate-contribution","同一贡献不可重复陈述");
  }
  const numbers=new Set(numericClaims(cites.join("\n")));const text=(b.section??"").replace(/^\s*\d+[.、)]\s*/,"")+"\n"+b.text.replace(/^\s*\d+[.、)]\s*/gm,"");
  // An invalid/missing quote is the root cause; do not report derivative numerical groundlessness until all quotes are valid.
  for(const n of cited.length===b.citations.length?new Set(numericClaims(text)):[])if(!numbers.has(n)){
   const value=n.match(/[+-]?\d+(?:\.\d+)?/)?.[0];
   issues.push({kind:"numeric",block:i+1,claim:n,citationIds:[...new Set(b.citations.map(c=>c.id))],quotedSameValue:[...numbers].filter(q=>q.match(/[+-]?\d+(?:\.\d+)?/)?.[0]===value)});
  }
 }
 const actual=[...render(draft).replace(/\s/g,"")].length;
 if(!actual)throw Error("正文为空");
 if(actual>snapshot.scope.limit)issues.push({kind:"length",actual,limit:snapshot.scope.limit});
 if(enforceCoverage&&snapshot.goalInventory){
  const coverage=validateGoalCoverage(snapshot.goalInventory,snapshot.scope.mode,draft.blocks,draft.coverage);
  issues.push(...coverage.issues.map(i=>({kind:"coverage" as const,...i})));
  if(!coverage.issues.length)draft.coverage=coverage.ledger;
 }
 if(issues.length)throw new WritingValidationError(issues);
 return draft;
}
export function submitWriting(file:string,id:string,nativeId:string,raw:unknown){
 return withJob(file,id,nativeId,job=>{const draft=validate(job,raw);job.draft=draft;job.revision++;job.status="submitted";job.checks=undefined;
  return {revision:job.revision,reviewRequired:true,blocks:draft.blocks.map((b,index)=>({index,section:b.section,text:b.text,kind:b.kind,role:b.role,stage:b.stage,citations:b.citations})),instruction:"逐段对照原文检查本人角色、阶段、事实/计划区分、历史与本期、数字口径。发现错误要重写，再提交。"};
 });
}
export function resultFor(job:Job){
 if(job.status!=="verified"||!job.draft||!job.checks)throw Error("写作草稿尚未完成证据校验与语义自检");
 const s=job.snapshot;const d=job.draft;
 const usedHistory=s.contexts.flatMap((p,i)=>job.direct?p.rows.filter(r=>job.direct!.contextIds.includes(r.id)):job.seenContexts.includes(i)?p.rows:[]);
 const refs=(kind:"history"|"project")=>[...new Set(usedHistory.filter(r=>r.kind===kind).map(r=>r.ref))];
 const details=(b:Draft["blocks"][number])=>b.citations.map(c=>{const source=s.sources.find(x=>x.shortId===c.id)!;return {quote:c.quote,ref:source.ref,archive:source.archive};});
 const achievements=d.blocks.filter(b=>b.kind==="contribution");
 const support=d.blocks.filter(b=>b.kind!=="contribution");
 const goalCoverage=s.goalInventory?validateGoalCoverage(s.goalInventory,s.scope.mode,d.blocks,d.coverage).summary:undefined;
 const outcomeRetention=s.goalInventory?evaluateOutcomeRetention(buildOutcomeCandidates(s.sources,s.goalInventory).candidates,d.blocks).summary:undefined;
 const goalLedger=d.coverage?.map(row=>({goalId:row.goalId,title:s.goalInventory?.groups.find(g=>g.goalId===row.goalId)?.title??row.goalId,status:row.status,reason:row.reason,sourceCount:row.sourceIds.length}));
 return {jobId:job.id,revision:job.revision,sourceFingerprint:hash(s.sources.map(x=>x.id)),reviewed:true as const,reviewKind:"same-session-semantic-review" as const,content:render(d),gaps:d.gaps,goalCoverage,goalLedger,outcomeRetention,
  coverage:{total:s.sources.length,processed:s.sources.length,batches:s.facts.length,failed:0,omitted:0,contributions:achievements.length,selected:achievements.length,supporting:support.length,selectedSupporting:support.length,historyPages:s.contexts.length,historyPagesRead:job.seenContexts.length,explicitHistoryComplete:explicitContextsComplete(job)},
  evidence:achievements.map(b=>({project:b.section||b.text.slice(0,60),role:b.role!,stage:b.stage!,quotes:details(b)})),
  supportEvidence:support.map(b=>({kind:b.kind,statement:b.text,quotes:details(b)})),historyRefs:refs("history"),projectRefs:refs("project"),
  warnings:[...s.warnings,...(job.direct?job.direct.contextOmitted?[`必要背景与明确选择的完整参考已提供；${job.direct.contextOmitted} 个可选背景片段未全文发送，避免重复取材，不计为本期事实遗漏。`]:[]:job.seenContexts.length<s.contexts.length?[`相关历史/项目背景共${s.contexts.length}页，已读${job.seenContexts.length}页；其余可按需补查，不作为事实。`]:[])]};
}
export function verifyWriting(file:string,id:string,nativeId:string,revision:number,raw:unknown){
 return withJob(file,id,nativeId,job=>{if(!job.draft||job.revision!==revision||job.status!=="submitted")throw Error("待检视草稿版本已变化或不存在");const checks=checkSchema.parse(raw);if(checks.length!==job.draft.blocks.length||new Set(checks.map(c=>c.index)).size!==checks.length||checks.some(c=>c.index>=job.draft!.blocks.length))throw Error("请对所有草稿段落逐项语义核对");
 job.checks=checks;if(checks.some(c=>!c.passed)){job.lastError="语义检视未通过";return {passed:false,issues:checks.filter(c=>!c.passed)};}
 job.status="verified";job.accepted={revision:job.revision,draft:job.draft,checks};job.lastError=undefined;return {passed:true,...resultFor(job)};});
}
export async function writingCatalog(store:VaultStore,query="",year="",mode="all"){
 const {goals}=await writingGoals(store);const {documents}=await listWritingDocuments(store);const q=query.toLocaleLowerCase();
 const history=documents.filter(d=>(mode==="all"||d.mode===mode)&&(!year||d.rel.includes(year))&&(!q||d.rel.toLocaleLowerCase().includes(q))).map(d=>({rel:d.rel,title:d.title,mode:d.mode,folder:d.folder}));
 return {goals,history,total:history.length};
}

/** Verified ephemeral drafts can be loaded by the owner in the Work timeline; this is not archive persistence. */
export function listWritingDrafts(file:string,mode:"performance"|"award"){
 const generation=current(file);return dbWork(file,db=>(db.prepare("SELECT body FROM writing_jobs WHERE generation=? AND status='verified' ORDER BY expires DESC LIMIT 100").all(generation)).map(r=>parseRow(r)!).filter(j=>j.snapshot.scope.mode===mode).map(j=>({id:j.id,origin:j.origin,period:j.snapshot.scope.period,created:j.created,revision:j.revision,preview:j.draft?.blocks[0]?.text.slice(0,100)??""})));
}
export function loadWritingDraft(file:string,id:string,mode:"performance"|"award"){
 const generation=current(file);return dbWork(file,db=>{const j=load(db,id);if(j.generation!==generation||j.snapshot.scope.mode!==mode)throw Error("当前范围无此草稿");return {...resultFor(j),scope:j.snapshot.scope,origin:j.origin};});
}

function withDirect<T>(file:string,id:string,runId:string,fn:(job:Job)=>T){const generation=current(file);return dbWork(file,db=>{const j=load(db,id);if(j.origin!=="timeline"||j.generation!==generation||j.direct?.runId!==runId)throw Error("写作任务运行已变化");const result=fn(j);j.expires=Date.now()+ttl;save(db,j);return result;});}
export function startDirectWriting(file:string,id:string,contextIds:string[],contextOmitted:number){
 const generation=current(file);return dbWork(file,db=>{const j=load(db,id);if(j.origin!=="timeline"||j.generation!==generation)throw Error("当前时光轴无此任务");
 if(j.direct?.runId&&Date.now()-(j.direct.started??0)<390_000)throw Error("相同写作任务正在运行，请等待或停止");
 const prior=j.direct;if(!prior){j.sessionKey="writing-direct-"+id;j.owner=null;}const runId=randomUUID();j.direct={runId,started:Date.now(),observed:prior?.observed??false,preview:prior?.preview,contextIds,contextOmitted,factsOffered:true};
 j.seenFacts=j.snapshot.facts.map((_,i)=>i);j.seenContexts=j.snapshot.contexts.flatMap((p,i)=>p.rows.every(r=>contextIds.includes(r.id))?[i]:[]);j.paused=false;
 save(db,j);return {runId,sessionKey:j.sessionKey!,resumeObserved:!!prior?.observed,preview:prior?.preview??""};
 });}
export function checkpointDirectWriting(file:string,id:string,runId:string,preview:string,observed:boolean){
 return withDirect(file,id,runId,j=>{if(preview.length>60_000)throw Error("预览正文过长");j.direct!.preview=preview;j.direct!.observed ||= observed;});
}
function checkedDirectDraft(j:Job,raw:unknown,checksRaw:unknown){
 const draft=validate(j,raw),checks=checkSchema.parse(checksRaw);
 if(checks.length!==draft.blocks.length||new Set(checks.map(c=>c.index)).size!==checks.length||checks.some(c=>c.index>=draft.blocks.length))throw Error("请对所有草稿段落逐项语义核对");
 if(checks.some(c=>!c.passed))throw Error("语义检视未通过，当前预览不允许归档");
 return {draft,checks};
}
/** Acceptance-only pure contract: validate against the actual snapshot and scope.
 * No database/vault writes and no model call. Caller must establish actual
 * delivery/receipt separately, not infer provider success from this check. */
function directSnapshotJob(snapshot:WritingSnapshot,contextIds:string[]):Job{
 const now=Date.now();return {id:"acceptance-only",generation:"acceptance-only",sessionKey:null,owner:null,origin:"timeline",created:now,expires:now,status:"ready",snapshot,seenFacts:snapshot.facts.map((_,i)=>i),seenContexts:[],revision:0,direct:{contextIds,contextOmitted:snapshot.contexts.flatMap(p=>p.rows).length-contextIds.length,factsOffered:true}};
}
/** Objective draft validation alone can diagnose check-coverage defects; it never verifies or saves a draft. */
export function validateDirectObjectiveSnapshot(snapshot:WritingSnapshot,contextIds:string[],raw:unknown,enforceCoverage=true){
 validate(directSnapshotJob(snapshot,contextIds),raw,enforceCoverage);
}
export function validateDirectSnapshot(snapshot:WritingSnapshot,contextIds:string[],raw:unknown,checksRaw:unknown){
 const {draft,checks}=checkedDirectDraft(directSnapshotJob(snapshot,contextIds),raw,checksRaw);
 return {content:render(draft),blocks:draft.blocks.length,checks:checks.length,sourceCount:snapshot.sources.length};
}
export function finishDirectWriting(file:string,id:string,runId:string,raw:unknown,checksRaw:unknown){
 return withDirect(file,id,runId,j=>{const {draft,checks}=checkedDirectDraft(j,raw,checksRaw);
 j.draft=draft;j.checks=checks;j.revision++;j.status="verified";j.accepted={revision:j.revision,draft,checks};j.direct!.preview=render(draft);j.direct!.runId=undefined;j.direct!.observed=true;j.lastError=undefined;j.paused=false;
 return resultFor(j);
 });}
export function stopDirectWriting(file:string,id:string,runId:string,preview:string,observed:boolean,message:string){
 try{withDirect(file,id,runId,j=>{j.direct!.preview=preview.slice(0,60_000);j.direct!.observed ||= observed;j.direct!.runId=undefined;j.lastError=message.slice(0,500);j.paused=true;});}catch{/* don't obscure original failure */}
}
export function assertVerifiedWritingSave(file:string,id:string,mode:"performance"|"award",period:{from:string;to:string},content:string,manuallyEdited=false){
 const draft=loadWritingDraft(file,id,mode);
 if(draft.scope.period.from!==period.from||draft.scope.period.to!==period.to)throw Error("草稿与归档期间不一致");
 if(draft.content.trim()!==content.trim()&&!manuallyEdited)throw Error("归档内容不是已核验初稿，请明确确认人工修改");
}
