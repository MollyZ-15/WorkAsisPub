import type { PackedEvidence } from "./writing-pack";
import { numericClaims } from "./numeric-claims";
import type {WritingGoalCoverage} from "./writing-coverage-schema";

export type GoalCatalogueEntry={key:string;title:string;category:string};
export type GoalCoverage=WritingGoalCoverage;
type Source=Pick<PackedEvidence,"shortId"|"kind"|"date"|"text"|"goal"|"archive">;
type Group={goalId:string;key:string|null;title:string;category:string;selected:boolean;state:"active"|"no-source"|"out-of-scope";sourceIds:string[];representativeIds:string[];strongIds:string[];completedIds:string[];candidateIds:string[];quantifiedIds:string[];countsByKind:Record<string,number>;countsByQuarter:Record<string,number>};
export type GoalInventory={groups:Group[]};
type Block={kind:string;text?:string;citations:readonly {id:string;quote?:string}[]};
export type GoalCoverageIssue={goalId:string;code:string;message:string};
export type GoalCoverageSummary={active:number;activeLinked:number;covered:number;merged:number;noSupportedOutcome:number;notSelected:number;noSource:number;citedGoals:number;citedLinked:number;substantiveLinked:number;quantifiedGroups:number;quantifiedCitedGroups:number;quantifiedRetainedGroups:number};
const substantive=new Set(["contribution","recognition","help_given","help_received","improvement"]);
const actual=(s:Source)=>s.kind==="achievement"||s.kind==="task"||s.archive?.fact==="reported";
const strong=(s:Source)=>s.kind==="achievement"||(s.archive?.fact==="reported"&&s.archive.goalScope!=="corroboration-required"&&
 (s.archive.attribution==="self-report"||s.archive.attribution==="explicit-self"||s.archive.attribution==="individual-award"||s.archive.personalAction===true));
const quantitativeToken=(n:string)=>/[%‰倍]|(?:人月|人天|人周|万元|亿元|ms|μs|ns|秒|s|min|h|条|次|套|项|行)$/.test(n);
const quantitative=(s:Source)=>numericClaims(s.text).some(quantitativeToken);
function signal(s:Source){
 if(strong(s))return 3;
 if(s.kind==="task"&&s.text.split("\n").slice(1).join("").trim().length>=10)return 2;
 if(quantitative(s))return 1;
 return 0;
}
export function buildGoalInventory(catalogue:readonly GoalCatalogueEntry[],selectedGoalKeys:readonly string[],sources:readonly Source[],_scopeMode?:string):GoalInventory{
 const groups:Group[]=catalogue.map((g,i)=>({goalId:"G"+(i+1),key:g.key,title:g.title,category:g.category,selected:!selectedGoalKeys.length||selectedGoalKeys.includes(g.key),state:"no-source",sourceIds:[],representativeIds:[],strongIds:[],completedIds:[],candidateIds:[],quantifiedIds:[],countsByKind:{},countsByQuarter:{}}));
 const unlinked:Group={goalId:"U",key:null,title:"未关联工作目标",category:"未关联",selected:true,state:"no-source",sourceIds:[],representativeIds:[],strongIds:[],completedIds:[],candidateIds:[],quantifiedIds:[],countsByKind:{},countsByQuarter:{}};
 groups.push(unlinked);
 const byKey=new Map(groups.filter(g=>g.key!==null).map(g=>[g.key!,g]));
 const members=new Map<Group,Source[]>();
 const seen=new Set<string>();
 for(const s of sources){
  if(seen.has(s.shortId))continue;
  seen.add(s.shortId);
  const g=(s.goal&&byKey.get(s.goal.key))||unlinked;
  if(!g.selected)continue;
  g.sourceIds.push(s.shortId);
  if(strong(s))g.strongIds.push(s.shortId);
  if(actual(s)){g.completedIds.push(s.shortId);if(signal(s)>0)g.candidateIds.push(s.shortId);if(quantitative(s))g.quantifiedIds.push(s.shortId);}
  g.countsByKind[s.kind]=(g.countsByKind[s.kind]??0)+1;
  const m= /^(\d{4})-(\d{2})-\d{2}$/.exec(s.date),month=m?Number(m[2]):0;
  const q=m&&month>=1&&month<=12?m[1]+"Q"+Math.ceil(month/3):"unknown";
  g.countsByQuarter[q]=(g.countsByQuarter[q]??0)+1;
  const list=members.get(g)??[];list.push(s);members.set(g,list);
 }
 for(const g of groups){
  g.state=!g.selected?"out-of-scope":g.sourceIds.length?"active":"no-source";
  g.representativeIds=(members.get(g)??[]).map((s,i)=>({s,i,rank:signal(s)})).sort((a,b)=>b.rank-a.rank||a.i-b.i).slice(0,5).map(x=>x.s.shortId);
 }
 return {groups};
}
export function validateGoalCoverage(inventory:GoalInventory,mode:"performance"|"award",blocks:readonly Block[],coverage?:readonly GoalCoverage[]){
 const issues:GoalCoverageIssue[]=[];
 const issue=(goalId:string,code:string,message:string)=>{if(!issues.some(x=>x.goalId===goalId&&x.code===code))issues.push({goalId,code,message})};
 const active=inventory.groups.filter(g=>g.state==="active");
 const linked=active.filter(g=>g.key!==null);
 const summary:GoalCoverageSummary={active:active.length,activeLinked:linked.length,covered:0,merged:0,noSupportedOutcome:0,notSelected:0,noSource:inventory.groups.filter(g=>g.state==="no-source"&&g.key!==null).length,citedGoals:0,citedLinked:0,substantiveLinked:0,quantifiedGroups:active.filter(g=>g.quantifiedIds.length>0).length,quantifiedCitedGroups:0,quantifiedRetainedGroups:0};
 const ledger:GoalCoverage[]=[];
 const entries=new Map<string,GoalCoverage[]>();
 for(const c of coverage??[]){
  const g=active.find(x=>x.goalId===c.goalId);
  if(!g){issue(c.goalId,"unknown-goal","覆盖项不属于本期有证据的目标");continue;}
  const a=entries.get(c.goalId)??[];a.push(c);entries.set(c.goalId,a);
 }
 for(const g of active){
  const ids=new Set(g.sourceIds);
  const ownBlocks=blocks.flatMap((b,i)=>b.citations.some(c=>ids.has(c.id))?[i]:[]);
  const meaningful=ownBlocks.filter(i=>substantive.has(blocks[i].kind));
  if(ownBlocks.length)summary.citedGoals++;
  if(meaningful.some(i=>blocks[i].citations.some(c=>g.quantifiedIds.includes(c.id))))summary.quantifiedCitedGroups++;
  const retainedQuant=meaningful.some(i=>{const numbers=new Set(numericClaims(blocks[i].text??"").filter(quantitativeToken));return blocks[i].citations.some(c=>g.quantifiedIds.includes(c.id)&&numericClaims(c.quote??"").some(n=>numbers.has(n)));});
  if(retainedQuant)summary.quantifiedRetainedGroups++;
  if(g.key!==null){if(ownBlocks.length)summary.citedLinked++;if(meaningful.length)summary.substantiveLinked++;}
  const rows=entries.get(g.goalId)??[];
  // Covered/merged is a deterministic projection of actual substantive body citations.
  // Models only need to explain omitted goals, never reproduce indices/source membership.
  const actualStatus=meaningful.some(i=>active.some(other=>other!==g&&other.sourceIds.some(id=>blocks[i].citations.some(x=>x.id===id))))?"merged":"covered";
  const derived:GoalCoverage|undefined=meaningful.length?{goalId:g.goalId,status:actualStatus,blockIndices:meaningful,sourceIds:[...new Set(meaningful.flatMap(i=>blocks[i].citations.map(x=>x.id).filter(id=>ids.has(id))))],reason:""}:undefined;
  if(rows.length>1){issue(g.goalId,"duplicate-goal","每个有证据目标最多一项覆盖决定");continue;}
  if(!rows.length&&!derived){if(coverage===undefined&&!linked.length&&!g.strongIds.length){summary.noSupportedOutcome++;continue;}issue(g.goalId,"missing-goal","未在成果正文引用的目标须说明取舍理由");continue;}
  const c=rows[0]??derived!;
  if((c.status==="no-supported-outcome"||c.status==="not-selected")&&!c.reason?.trim())issue(g.goalId,"missing-reason","需说明目标省略理由");
  if(!c.sourceIds.length||new Set(c.sourceIds).size!==c.sourceIds.length||c.sourceIds.some(id=>!ids.has(id)))issue(g.goalId,"foreign-source","覆盖证据须属于该目标且不可重复");
  if(new Set(c.blockIndices).size!==c.blockIndices.length||c.blockIndices.some(i=>!Number.isInteger(i)||i<0||i>=blocks.length))issue(g.goalId,"invalid-block","正文块索引越界或重复");
  if(c.status==="covered"||c.status==="merged"){
   summary[actualStatus]++;
   if(derived)ledger.push({...derived,reason:c.reason});
   if(!c.blockIndices.length||c.blockIndices.some(i=>!ownBlocks.includes(i)))issue(g.goalId,"missing-body-citation","构成覆盖的每个正文块都须实际引用该目标证据");
   const cited=new Set(c.blockIndices.flatMap(i=>blocks[i]?.citations.map(x=>x.id)??[]));
   if(c.sourceIds.some(id=>!cited.has(id)))issue(g.goalId,"uncited-source","覆盖声明的证据须出现在对应正文块引用中");
   if(!c.blockIndices.some(i=>meaningful.includes(i)))issue(g.goalId,"non-substantive","不能仅以计划或求助作为已覆盖成果");
   if(mode==="performance"&&g.strongIds.some(id=>g.quantifiedIds.includes(id))&&!retainedQuant&&!c.reason.trim())issue(g.goalId,"quantified-outcome-not-considered","该组有带量化的明确成果；请保留有价值的原始数字，或说明为何为篇幅取舍");
   if(c.status==="merged"&&!c.blockIndices.some(i=>active.some(other=>other!==g&&other.sourceIds.some(id=>blocks[i]?.citations.some(x=>x.id===id)))))issue(g.goalId,"not-merged","合并覆盖须存在实际引用多个目标的正文块");
  }else if(c.status==="no-supported-outcome"||c.status==="not-selected"){
   ledger.push(c);
   if(c.status==="no-supported-outcome"){summary.noSupportedOutcome++;if(g.representativeIds.length&&!g.representativeIds.some(id=>c.sourceIds.includes(id)))issue(g.goalId,"omission-unrepresentative","无实质成果决定须核对代表材料，而非只选任意一条记录");if(g.strongIds.length)issue(g.goalId,"strong-outcome-omitted","存在明确归属的已报告成果或成就，不可标为无成果");}
   else{summary.notSelected++;if(mode!=="award")issue(g.goalId,"not-selected-performance","绩效目标不可用报奖聚焦理由排除");}
   if(c.blockIndices.length||meaningful.length)issue(g.goalId,"omission-conflict","省略决定不能引用正文成果或声明正文块");
  }else issue(g.goalId,"unknown-status","无效的覆盖决定");
 }
 if(mode==="performance"&&linked.some(g=>g.candidateIds.length)&&!summary.substantiveLinked)issue("ALL","all-linked-omitted","本期存在有说明或量化线索的目标完成记录，不能全部未在正文中引用；不要强写无成果，重新审视可核验证据");
 return {issues,summary,ledger};
}


/** Minimal prompt/tool representation, without source prose or original goal keys. */
export function compactGoalInventory(inventory:GoalInventory){
 return inventory.groups.filter(g=>g.state!=="out-of-scope"&&(g.key!==null||g.state==="active")).map(({goalId,title,category,state,sourceIds,representativeIds,strongIds,completedIds,candidateIds,quantifiedIds,countsByKind,countsByQuarter})=>({goalId,title,category,state,sourceCount:sourceIds.length,representativeIds,strongCount:strongIds.length,strongExamples:strongIds.slice(0,5),completedCount:completedIds.length,candidateCount:candidateIds.length,quantifiedCount:quantifiedIds.length,quantifiedExamples:quantifiedIds.slice(0,5),countsByKind,countsByQuarter}));
}
