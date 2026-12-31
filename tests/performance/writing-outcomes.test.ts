import {expect,it,describe} from "vitest";
import {buildOutcomeCandidates,compactOutcomeCandidates,evaluateOutcomeRetention,selectOutcomeCandidates} from "../../lib/performance/writing-outcomes";
import {buildGoalInventory} from "../../lib/performance/writing-coverage";
import type {PackedEvidence} from "../../lib/performance/writing-fact-pack";
const goal={key:"a",title:"Synthetic objective"};
const source=(i:number,text:string,extra:Partial<PackedEvidence>={}):PackedEvidence=>({id:"x"+i,shortId:"E"+i,kind:"task",date:"2026-04-03",label:"Synthetic project",ref:"Work/task-"+i,text,goal,...extra});
const report=(fact:"reported"|"plan"|"honor"="reported")=>({type:"performance" as const,basis:"report-period" as const,period:{from:"2026-01-01",to:"2026-12-31"},attribution:"explicit-self" as const,fact,section:"Synthetic project"});
const build=(sources:PackedEvidence[])=>buildOutcomeCandidates(sources,buildGoalInventory([{...goal,category:"work"}],[],sources));
describe("outcome candidates",()=>{
 it("separates independent business measures from routine counts and future/honor/style-only",()=>{
  const src=[source(1,"客户验收耗时小于40s；吞吐量提升3倍。"),source(2,"参加培训10次"),source(3,"计划交付99项"),source(4,"计划提升9倍",{kind:"history",archive:report("plan")}),source(5,"获奖30次",{kind:"history",archive:report("honor")}),source(6,"旧文风说明：降低耗时60s",{kind:"history"})];
  const result=build(src);
  expect(result.candidates.filter(x=>x.rank==="high").map(x=>x.metrics)).toEqual([["<40s"],["3倍"]]);
  expect(result.candidates.find(x=>x.sourceIds.includes("E2"))?.rank).toBe("routine");
  expect(result.summary).toMatchObject({high:2,routine:1,excludedPlan:2,excludedHonor:1,excludedUnscoped:1});
 });
 it("deduplicates exact atomic results in the same context, not a goal/title conjecture",()=>{
  const result=build([source(1,"交付耗时小于40s。"),source(2,"交付耗时小于40s！",{kind:"history",archive:report()}),source(3,"交付耗时小于40s。",{label:"Different project"}),source(4,"吞吐量提升3倍。")]);
  expect(result.candidates).toHaveLength(3);
  expect(result.candidates.some(c=>c.sourceIds.join(",")==="E1,E2")).toBe(true);
  expect(result.candidates.some(c=>c.sourceIds.join(",")==="E3")).toBe(true);
 });
 it("does not combine unlinked sources without shared actual ref and preserves goal membership",()=>{
  const result=build([source(1,"交付耗时40s",{goal:undefined}),source(2,"交付耗时40s",{goal:undefined}),source(3,"交付耗时40s")]);
  expect(result.candidates).toHaveLength(3);
  expect(result.candidates.filter(c=>c.goalId==="U")).toHaveLength(2);
 });
 it("literal actual citation and body metric retention are separate; no cross-source or approximate substitution",()=>{
  const result=build([source(1,"客户验收耗时小于40s；吞吐量提升约3倍。"),source(2,"成本降低20%")]);
  const receipt=evaluateOutcomeRetention(result.candidates,[
   {kind:"contribution",text:"客户验收耗时<40秒；吞吐量提升3倍",citations:[{id:"E1",quote:"客户验收耗时小于40s；吞吐量提升约3倍。"}]},
   {kind:"contribution",text:"成本降低20%",citations:[{id:"E1",quote:"成本降低20%"}]},
  ]);
  expect(receipt.summary).toMatchObject({highTotal:3,highRetained:1,quantifiedTotal:3,quantifiedRetained:1});
  expect(receipt.rows.find(r=>r.missingMetrics.includes("~3倍"))?.citationMatched).toBe(true);
  expect(receipt.rows.find(r=>r.missingMetrics.includes("20%"))?.citationMatched).toBe(false);
 });
 it("keeps thousand groups intact and shortlist bounded without mutating candidate inventory",()=>{
  const result=build([source(1,"客户验收覆盖1,234项"),source(2,"吞吐提升3倍"),source(3,"参加培训5次")]);
  expect(result.candidates[0].metrics).toEqual(["1234项"]);
  expect(compactOutcomeCandidates(result.candidates)[0]).not.toHaveProperty("spans");
  expect(selectOutcomeCandidates(result.candidates,1)).toMatchObject({omittedCount:2,highOmittedCount:1});
  expect(result.candidates).toHaveLength(3);
 });
});

it("prioritizes confirmed archive outcomes and diversifies unlinked provenance before repeated task source",()=>{
 const task=source(1,Array.from({length:25},(_,i)=>"吞吐量提升"+(i+1)+"倍").join("；"),{goal:undefined,ref:"Work/repeated"});
 const a=source(2,"客户验收耗时小于40s",{goal:undefined,kind:"history",archive:report(),ref:"Work/archiveA"});
 const b=source(3,"成功率达到99%",{goal:undefined,kind:"history",archive:report(),ref:"Work/archiveB"});
 const c=source(4,"客户覆盖20项",{goal:undefined,ref:"Work/independent"});
 const result=build([task,a,b,c]);const chosen=selectOutcomeCandidates(result.candidates,4).selected;
 expect(chosen.map(x=>x.sourceIds[0]).slice(0,2)).toEqual(["E2","E3"]);
 expect(new Set(chosen.map(x=>x.sourceIds[0])).size).toBe(4);
 expect(selectOutcomeCandidates(result.candidates,20).selected.some(x=>x.sourceIds.includes("E2"))).toBe(true);
});
