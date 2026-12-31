import type {PackedEvidence} from "./writing-fact-pack";
import type {GoalInventory} from "./writing-coverage";
import {numericClaims} from "./numeric-claims";

export type OutcomeRank="high"|"medium"|"routine";
export type OutcomeCandidate={id:string;goalId:string;sourceIds:string[];excerpt:string;metrics:string[];rank:OutcomeRank;priority:number;provenanceKey:string;kind:"reported"|"achievement"|"result"|"activity";needsCorroboration:boolean;spans:{sourceId:string;text:string}[]};
export type OutcomeCandidates={candidates:OutcomeCandidate[];summary:{high:number;medium:number;routine:number;excludedPlan:number;excludedHonor:number;excludedUnscoped:number}};
type OutcomeBlock={kind:string;text?:string;citations:readonly {id:string;quote?:string}[]};
export type OutcomeRetention={id:string;goalId:string;rank:OutcomeRank;citationMatched:boolean;retainedMetrics:string[];missingMetrics:string[];retained:boolean};
const actualResult=/(?:已完成|完成|实现|达成|达到|交付|上线|商用|落地|通过|验收|解决|消除|减少|降低|缩短|提升|提高|优化至|节省|改善|覆盖|验证|获得|新增|推广|提效|准确率|成功率|命中率|吞吐量|可用性|耗时|时延|故障率|成本|收益|客户反馈|采纳|采用|release[d]?\b|deliver(?:ed)?\b|deploy(?:ed)?\b|reduc(?:ed|tion)\b|increas(?:ed|e)\b|achiev(?:ed|ement)\b)/iu;
const effect=/(?:覆盖|验收|通过|上线|商用|落地|客户反馈|采纳|采用|解决|消除|减少|降低|缩短|提升|提高|节省|改善|达到|准确率|成功率|命中率|吞吐量|可用性|耗时|时延|故障率|成本|收益|提效|交付|reduc(?:ed|tion)\b|increas(?:ed|e)\b|deliver(?:ed)?\b)/iu;
const routine=/(?:培训|学习|阅读|会议|分享|打卡|参加|课程|听课|例会|周会|training\b|meeting\b|attend(?:ed)?\b|course\b)/iu;
const future=/^\s*(?:[-*•#]+\s*)?(?:计划|拟|预计|目标是|将于|待完成|下一步|后续拟|希望|准备开展|plan(?:ned)?\b|intend\b|target\b)/iu;
const quantified=(n:string)=>/(?:\d|[+多余])(?:[%‰倍]|人月|人天|人周|万元|亿元|ms|μs|ns|秒|s|min|h|条|次|套|项|行|个|人|份|天|周|元|GB|MB|KB|TB)(?:\+|多|余)?(?:$|[~—–/-])/.test(n);
const uniq=<T>(a:readonly T[])=>[...new Set(a)];
const normalized=(t:string)=>t.normalize("NFKC").replace(/\s+/g,"").replace(/[。；;，,！!？?]+$/u,"");
const split=(t:string)=>t.split(/(?<=[。；;！？!?\n])|(?<=[^\d][,，])|(?<=[,，])(?!\d)/u).map(x=>x.trim()).filter(Boolean);
const rankOrder={high:3,medium:2,routine:1} as const;
const substantive=new Set(["contribution","recognition","help_given","help_received","improvement"]);
function classify(s:PackedEvidence,clause:string,metrics:string[]){
 const reported=s.archive?.fact==="reported",achieved=s.kind==="achievement";
 const result=actualResult.test(clause),impact=effect.test(clause);
 const routineOnly=routine.test(clause)&&!effect.test(clause.replace(/覆盖/g,""));
 if(!reported&&!achieved&&!result&&!metrics.length&&!routine.test(clause))return null;
 const kind=reported?"reported":achieved?"achievement":result?"result":"activity";
 const rank:OutcomeRank=routineOnly?"routine":metrics.length&&impact?"high":(reported||achieved)&&metrics.length?"high":reported||achieved||impact?"medium":"routine";
 const verified=reported&&s.archive?.goalScope!=="corroboration-required"&&(
  s.archive?.attribution==="self-report"||s.archive?.attribution==="explicit-self"||s.archive?.attribution==="individual-award"||s.archive?.personalAction===true);
 // Rank remains a coarse diagnostic; priority differentiates equally ranked
 // candidates using actual attribution and explicit result/impact signals.
 const priority=rankOrder[rank]*100+(verified?35:reported?15:achieved?25:0)+(impact?12:result?5:0)+(metrics.length?8:0)+(s.goal?3:0)-(s.archive?.goalScope==="corroboration-required"?10:0);
 return {rank,kind,priority} as const;
}
/** Per-clause candidate inventory; exact duplicate evidence may corroborate the
 * same candidate but unrelated measures are never merged by goal or fuzzy title. */
export function buildOutcomeCandidates(sources:readonly PackedEvidence[],inventory:GoalInventory):OutcomeCandidates{
 const summary={high:0,medium:0,routine:0,excludedPlan:0,excludedHonor:0,excludedUnscoped:0};
 const member=new Map<string,string>();for(const g of inventory.groups)if(g.state==="active")for(const id of g.sourceIds)member.set(id,g.goalId);
 const candidates=new Map<string,Omit<OutcomeCandidate,"id">>();
 for(const s of sources){
  const goalId=member.get(s.shortId);if(!goalId){summary.excludedUnscoped++;continue;}
  if(s.archive?.fact==="plan"){summary.excludedPlan++;continue;}
  if(s.archive?.fact==="honor"){summary.excludedHonor++;continue;}
  // Style-only historical/project context is not current achievement evidence.
  if((s.kind==="history"||s.kind==="project")&&s.archive?.fact!=="reported"){summary.excludedUnscoped++;continue;}
  for(const clause of split(s.text)){
   if(future.test(clause)){summary.excludedPlan++;continue;}
   const metrics=uniq(numericClaims(clause).filter(quantified));
   const info=classify(s,clause,metrics);if(!info)continue;
   // Same goal alone does not establish project identity. Require identical
   // source context as well as identical atomic result; U is ref-local.
   const context=s.goal?normalized(s.archive?.headings?.join(" ")||s.archive?.section||s.label||s.ref):s.ref;
   const key=goalId+"\0"+context+"\0"+normalized(clause);const prev=candidates.get(key);
   if(prev){
    if(!prev.sourceIds.includes(s.shortId)){prev.sourceIds.push(s.shortId);prev.spans.push({sourceId:s.shortId,text:clause});}
    if(info.priority>prev.priority){prev.rank=info.rank;prev.kind=info.kind;prev.priority=info.priority;prev.provenanceKey=s.ref;}
    prev.needsCorroboration=prev.needsCorroboration&&s.archive?.goalScope==="corroboration-required";continue;
   }
   candidates.set(key,{goalId,sourceIds:[s.shortId],excerpt:[...clause].slice(0,180).join(""),metrics,rank:info.rank,priority:info.priority,provenanceKey:s.ref,kind:info.kind,needsCorroboration:s.archive?.goalScope==="corroboration-required",spans:[{sourceId:s.shortId,text:clause}]});
  }
 }
 const sorted=[...candidates.values()].sort((a,b)=>b.priority-a.priority||Number(a.needsCorroboration)-Number(b.needsCorroboration));
 const list=sorted.map((x,i)=>({id:"O"+(i+1),...x}));for(const c of list)summary[c.rank]++;
 return {candidates:list,summary};
}
/** Prompt shortlist: no raw spans duplicated, high priority entries are never
 * hidden by this full projection; caller owns the explicit advisory budget. */
export function compactOutcomeCandidates(candidates:readonly OutcomeCandidate[]){
 return candidates.map(({spans,excerpt,provenanceKey,...compact})=>({...compact,hint:[...excerpt].slice(0,80).join("")}));
}
/** Select a small advisory index only; original evidence packet remains unchanged.
 * Fairly cover goals in priority order before using remaining slots. */
export function selectOutcomeCandidates(candidates:readonly OutcomeCandidate[],limit:number){
 if(!Number.isInteger(limit)||limit<0)throw Error("成果候选数量预算非法");
 const ranked=[...candidates].sort((a,b)=>b.priority-a.priority||Number(a.needsCorroboration)-Number(b.needsCorroboration));
 const chosen:OutcomeCandidate[]=[],seenGoals=new Set<string>(),seenProvenance=new Set<string>(),seenIds=new Set<string>();
 const add=(c:OutcomeCandidate)=>{chosen.push(c);seenIds.add(c.id);seenGoals.add(c.goalId);seenProvenance.add(c.goalId+"\0"+c.provenanceKey);};
 for(const rank of ["high","medium","routine"] as const){
  for(const c of ranked)if(c.rank===rank&&!seenGoals.has(c.goalId)&&chosen.length<limit){add(c);}
  for(const c of ranked)if(c.rank===rank&&!seenIds.has(c.id)&&!seenProvenance.has(c.goalId+"\0"+c.provenanceKey)&&chosen.length<limit){add(c);}
  for(const c of ranked)if(c.rank===rank&&!seenIds.has(c.id)&&chosen.length<limit){add(c);}
 }
 return {selected:compactOutcomeCandidates(chosen),omittedCount:ranked.length-chosen.length,highOmittedCount:ranked.filter(c=>c.rank==="high"&&!seenIds.has(c.id)).length};
}
/** Receipt uses only literal candidate spans and same-block metric tokens. A
 * citation elsewhere or merely the same goal cannot establish retention. */
export function evaluateOutcomeRetention(candidates:readonly OutcomeCandidate[],blocks:readonly OutcomeBlock[]){
 const rows:OutcomeRetention[]=candidates.map(c=>{
  let citationMatched=false;const retained=new Set<string>();
  for(const b of blocks)if(substantive.has(b.kind)){
   const numbers=new Set(numericClaims(b.text??""));
   for(const citation of b.citations){
    const quote=citation.quote??"";if(!quote)continue;
    for(const span of c.spans)if(span.sourceId===citation.id&&(quote.includes(span.text)||span.text.includes(quote)&&normalized(quote).length>=6)){
     citationMatched=true;
     const cited=new Set(numericClaims(quote));
     for(const n of c.metrics)if(cited.has(n)&&numbers.has(n))retained.add(n);
    }
   }
  }
  const missingMetrics=c.metrics.filter(m=>!retained.has(m));
  return {id:c.id,goalId:c.goalId,rank:c.rank,citationMatched,retainedMetrics:[...retained],missingMetrics,retained:citationMatched&&missingMetrics.length===0};
 });
 const high=rows.filter(r=>r.rank==="high");
 return {rows,summary:{total:rows.length,cited:rows.filter(r=>r.citationMatched).length,retained:rows.filter(r=>r.retained).length,highTotal:high.length,highRetained:high.filter(r=>r.retained).length,quantifiedTotal:rows.filter(r=>r.rank!=="routine"&&(r.retainedMetrics.length+r.missingMetrics.length)>0).length,quantifiedRetained:rows.filter(r=>r.rank!=="routine"&&(r.retainedMetrics.length+r.missingMetrics.length)>0&&r.retained).length,highOmittedIds:high.filter(r=>!r.retained).map(r=>r.id)}};
}
