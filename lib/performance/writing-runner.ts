import { desktopSdkEnabled, desktopSdkFingerprint } from "@/lib/agent/desktop-sdk";
import { getAiEnabled, getAiEpoch } from "@/lib/settings/ai";
import { vaultContext } from "@/lib/agent/vault-context";
import type { VaultStore } from "@/lib/vault/store";
import type { AgentGateway } from "@/lib/agent/gateway";
import { DshEmptyTurnError, DshTurnTimeoutError, type NativeTurnProgress } from "@/lib/agent/dsh-native";
import { prepareWritingJob, resultFor,checkpointDirectWriting,finishDirectWriting,startDirectWriting,stopDirectWriting,WritingValidationError,validateDirectObjectiveSnapshot,type WritingScope,type WritingValidationIssue } from "./writing-job";
import {prepareDirectPacket,directResumePrompt,directRepairPrompt} from "./writing-direct";
import {WritingStreamParser,WritingCheckCoverageError,WritingGoalCoverageError} from "./writing-stream-parser";
export type SkillProgress={stage:"extract"|"select"|"write";done:number;total:number;jobId:string;phase:"loading"|"reading"|"writing"|"reviewing"|"complete";elapsed:number;contextRead:number;contextTotal:number;sourceCount?:number;outputChars?:number;nativeOutputChars?:number;reasoningEvents?:number;toolEvents?:number;lastEventAge?:number;attempt?:number;activity?:"reasoning"|"streaming"|"waiting"|"transport"};
export type WritingPreview={content:string;verified:false;stage?:string};
/** Timeline is a predetermined scope, not an Agent exploration task:
 * program prepares evidence once, model emits structured prose in a dedicated no-tool session.
 * Native free chat still uses the separate existing writing skill contract. */
export async function runWritingSkill(input:{db:string;store:VaultStore;scope:WritingScope;resumeJob?:string;rewrite?:boolean;gateway:AgentGateway;signal:AbortSignal;onProgress?:(p:SkillProgress)=>void;onPreview?:(p:WritingPreview)=>void}){
 const {db,store,scope,resumeJob,gateway,signal,onProgress,onPreview}=input;
 signal.throwIfAborted();const start=Date.now();
 const desktop=desktopSdkEnabled();const fingerprint=desktop?desktopSdkFingerprint():null;const epoch=desktop?getAiEpoch(db):null;const generation=vaultContext(db).generation;
 const assertCurrent=()=>{signal.throwIfAborted();if(desktop&&(!getAiEnabled(db)||desktopSdkFingerprint()!==fingerprint||getAiEpoch(db)!==epoch||vaultContext(db).generation!==generation||vaultContext(db).switching))throw Error("写作数据目录或 AI 配置已变化，请重新生成");};
 const job=await prepareWritingJob(db,store,scope,resumeJob);
 let phase:SkillProgress["phase"]="loading",activity:SkillProgress["activity"]="transport",native:NativeTurnProgress|undefined,observed=false,preview=job.status==="verified"&&!job.paused?"":job.direct?.preview??"",lastCheckpoint=0,lastProgress=0,lastSavedPreview="",lastSavedObserved=false,offered=false,contextRead=0,attemptStreamed=false,attempt=1,priorText=0,priorReasoning=0,priorTools=0;
 const progress=(force=false)=>{const now=Date.now();if(!force&&now-lastProgress<200)return;lastProgress=now;onProgress?.({jobId:job.id,stage:phase==="loading"?"extract":phase==="reading"?"select":"write",done:offered?job.snapshot.facts.length:0,total:job.snapshot.facts.length,phase,elapsed:Math.round((now-start)/1000),contextRead,contextTotal:job.snapshot.contexts.flatMap(p=>p.rows).length,sourceCount:job.snapshot.sources.length,outputChars:preview.length,nativeOutputChars:native?priorText+native.observedTextChars:priorText,reasoningEvents:native?priorReasoning+native.observedReasoningEvents:priorReasoning,toolEvents:native?priorTools+native.observedToolEvents:priorTools,attempt,lastEventAge:native?.lastObservedAt===undefined?undefined:Math.max(0,Math.round((now-native.lastObservedAt)/1000)),activity});};
 progress();
 if(job.status==="verified"&&!input.rewrite){phase="complete";progress(true);return resultFor(job);}
 const packet=prepareDirectPacket(job.snapshot);
 const run=startDirectWriting(db,job.id,packet.contextIds,packet.contextOmitted);offered=true;contextRead=packet.contextIds.length;
 let parser=new WritingStreamParser();
 observed=run.resumeObserved;
 if(preview)onPreview?.({content:preview,verified:false,stage:"已保留的未核验预览"});
 const checkpoint=(force=false)=>{const now=Date.now();if(!force&&(now-lastCheckpoint<750||preview===lastSavedPreview&&observed===lastSavedObserved))return;lastCheckpoint=now;lastSavedPreview=preview;lastSavedObserved=observed;checkpointDirectWriting(db,job.id,run.runId,preview,observed)};
 const onNative=(p:NativeTurnProgress)=>{
  const old=native;native=p;
  // Status/liveness alone is NOT evidence of real model activity. Only an observed
  // turn/assistant/tool event or actual output proves prompt reached the dedicated session.
  if(p.observedTextChars>0||p.observedReasoningEvents>0||p.event==="turn-start"||p.event==="attempt-start")observed=true;
  if(p.observedReasoningEvents>(old?.observedReasoningEvents??0))activity="reasoning";
  else if(p.observedTextChars>(old?.observedTextChars??0))activity="streaming";
  else if(p.phase==="waiting")activity="waiting";
  else if(p.phase==="connecting"||p.phase==="queued")activity="transport";
  checkpoint();progress();
 };
 const timer=setInterval(()=>progress(),1500);
 try{
  let prompt=!desktop&&run.resumeObserved?directResumePrompt(scope,job.lastError):packet.prompt;
  for(;;){
   phase="writing";activity="transport";progress(true);
   for await(const delta of gateway.chat(run.sessionKey,prompt,"work",signal,{writingStream:true,onProgress:onNative,...(desktop?{root:store.rootPath,history:{domain:"work" as const,from:scope.period.from,to:scope.period.to,notes:[]}}:{})})){
    signal.throwIfAborted();observed=true;
    const next=parser.push(delta);
    // Keep the prior unverified preview until there is actual new ordinary prose.
    if(next.content&&next.content!==preview){attemptStreamed=true;preview=next.content;activity="streaming";onPreview?.({content:preview,verified:false,stage:attempt>1?"定向修正中，尚未核验":"初稿生成中，尚未核验"});checkpoint();progress();}
   }
   assertCurrent();phase="reviewing";progress(true);
   try{
    const parsed=parser.finish();preview=parser.snapshot().content;checkpoint(true);
    assertCurrent();
    const result=finishDirectWriting(db,job.id,run.runId,{blocks:parsed.blocks,gaps:parsed.gaps,coverage:parsed.coverage},parsed.checks);
    phase="complete";progress(true);return result;
   }catch(error){
    let issues:readonly WritingValidationIssue[]|undefined=error instanceof WritingValidationError?error.issues:undefined;
    if(error instanceof WritingCheckCoverageError||error instanceof WritingGoalCoverageError){
     const partial=parser.snapshot();preview=partial.content;checkpoint(true);
     const protocol:WritingValidationIssue[]=error instanceof WritingCheckCoverageError?[{kind:"check-coverage",expected:error.expected,received:error.received}]:error.issues.map(i=>({kind:"coverage",goalId:i.goalId,code:"invalid-block",message:"目标覆盖引用正文索引越界"}));
     try{validateDirectObjectiveSnapshot(job.snapshot,packet.contextIds,parser.draftForValidation());issues=protocol;}
     catch(objectiveError){if(!(objectiveError instanceof WritingValidationError))throw objectiveError;issues=[...objectiveError.issues,...protocol.filter(p=>p.kind!=="coverage"||!objectiveError.issues.some(q=>q.kind==="coverage"&&q.goalId===p.goalId&&q.code===p.code))];}
    }
    const repair=attempt===1&&issues?directRepairPrompt(scope,issues):null;
    if(!repair)throw issues?new WritingValidationError(issues):error;signal.throwIfAborted();
    // One bounded in-place repair inside the existing request's total deadline.
    // Only deterministic per-block errors qualify; global scope/schema and failed self-checks still fail closed.
    priorText+=native?.observedTextChars??0;priorReasoning+=native?.observedReasoningEvents??0;priorTools+=native?.observedToolEvents??0;
    native=undefined;attempt++;attemptStreamed=false;parser=new WritingStreamParser();prompt=repair;
    onPreview?.({content:preview,verified:false,stage:"程序发现客观校验问题，正在定向修正"});checkpoint(true);
   }
  }
 }catch(error){
  // On malformed stream snapshot omits malformed active block; previously complete
  // ordinary prose is preserved but never promoted to verified result or archive.
  const partial=parser.snapshot().content;if(partial||attemptStreamed){preview=partial;onPreview?.({content:preview,verified:false,stage:"未核验，临时保留"});}
  let message:string;
  if(signal.aborted){const reason=signal.reason as Error|undefined;message=reason?.name==="TimeoutError"?"写作总时限已到，已保留未核验预览，可在相同范围继续":"生成已取消，未核验预览保留";}
  else message=error instanceof DshEmptyTurnError?"模型本轮无正文输出，未生成核验草稿":error instanceof DshTurnTimeoutError?"未在有效等待时间内收到本轮进展，已保留未核验预览；可继续或检查模型连接":error instanceof Error?error.message:"写作连接失败";
  stopDirectWriting(db,job.id,run.runId,preview,observed,message);throw Error(message);
 }finally{clearInterval(timer);if(desktop)await gateway.closeSession?.(run.sessionKey)}
}
