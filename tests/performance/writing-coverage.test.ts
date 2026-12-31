import {describe,it,expect} from "vitest";
import {buildGoalInventory,validateGoalCoverage,type GoalCoverage} from "@/lib/performance/writing-coverage";
import type {PackedEvidence} from "@/lib/performance/writing-pack";
const catalogue=Array.from({length:7},(_,i)=>({key:"k"+i,title:"Goal "+i,category:"类别"+(i%3)}));
const task=(i:number,kind:"achievement"|"task"="task",goal=true)=>({shortId:"E"+(i+1),kind,date:"2026-04-02",text:"合成事项\n有一段完成任务的记录",...(goal?{goal:{key:"k"+i,title:"Goal "+i}}:{})}) as PackedEvidence;
const decision=(goalId:string,status:GoalCoverage["status"],sourceIds:string[],blockIndices:number[]=[]):GoalCoverage=>({goalId,status,sourceIds,blockIndices,reason:"依据本期证据，具体选择"});
const block=(kind:string,...ids:string[])=>({kind,citations:ids.map(id=>({id,quote:"合成事项"}))});
const codes=(r:ReturnType<typeof validateGoalCoverage>)=>r.issues.map(x=>x.code);
describe("writing goal coverage",()=>{
 it("stable catalogue identities, selected scope, unlinked and no-source separated; no raw text",()=>{
  const inv=buildGoalInventory(catalogue,["k3","k5"],[task(3),task(2),task(8,"task",false)]);
  expect(inv.groups.map(g=>[g.goalId,g.state])).toEqual([["G1","out-of-scope"],["G2","out-of-scope"],["G3","out-of-scope"],["G4","active"],["G5","out-of-scope"],["G6","no-source"],["G7","out-of-scope"],["U","active"]]);
  expect(inv.groups[3].countsByQuarter).toEqual({"2026Q2":1});
  expect(JSON.stringify(inv)).not.toContain("合成事项");
 });
 it("rejects 0/7 silently omitted even if every routine goal has a reason",()=>{
  const inv=buildGoalInventory(catalogue,[],catalogue.map((_,i)=>task(i)));
  expect(codes(validateGoalCoverage(inv,"performance",[],catalogue.map((_,i)=>decision("G"+(i+1),"no-supported-outcome",["E"+(i+1)]))))).toContain("all-linked-omitted");
 });
 it("genuine multi-goal merge; no-source and U do not distort linked metrics",()=>{
  const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1),task(8,"task",false)]);
  const r=validateGoalCoverage(inv,"performance",[block("contribution","E1","E2"),block("help_given","E9")],[decision("G1","merged",["E1"],[0]),decision("G2","merged",["E2"],[0]),decision("U","covered",["E9"],[1])]);
  expect(r.issues).toEqual([]);expect(r.summary).toMatchObject({active:3,activeLinked:2,citedGoals:3,citedLinked:2,substantiveLinked:2,noSource:5});
 });
 it("cannot fabricate coverage using someone else's quote or plan-only body",()=>{
  const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1)]);
  const r=validateGoalCoverage(inv,"performance",[block("plan","E1"),block("contribution","E2")],[decision("G1","covered",["E2"],[0]),decision("G2","covered",["E2"],[1])]);
  expect(codes(r)).toEqual(expect.arrayContaining(["foreign-source","uncited-source","non-substantive"]));
 });
 it("strong linked achievement cannot claim no outcome, routine omitted reason accepted when other linked group covered",()=>{
  const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1)]);
  expect(codes(validateGoalCoverage(inv,"performance",[block("contribution","E2")],[decision("G1","no-supported-outcome",["E1"]),decision("G2","covered",["E2"],[0])]))).toContain("strong-outcome-omitted");
  expect(validateGoalCoverage(inv,"performance",[block("contribution","E1")],[decision("G1","covered",["E1"],[0]),decision("G2","no-supported-outcome",["E2"])]).issues).toEqual([]);
 });
 it("award may focus, but all active goals need explicit decisions; performance may not use not-selected",()=>{
  const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1,"achievement")]);
  const ds=[decision("G1","covered",["E1"],[0]),decision("G2","not-selected",["E2"])];
  expect(validateGoalCoverage(inv,"award",[block("recognition","E1")],ds).issues).toEqual([]);
  expect(codes(validateGoalCoverage(inv,"performance",[block("contribution","E1")],ds))).toContain("not-selected-performance");
  expect(codes(validateGoalCoverage(inv,"award",[block("contribution","E1")],ds.slice(0,1)))).toContain("missing-goal");
 });
 it("legacy unlinked-only scope has inferred citation summary when ledger missing",()=>{
  const inv=buildGoalInventory([],[],[task(8,"task",false)]);
  expect(validateGoalCoverage(inv,"performance",[block("contribution","E9")]).issues).toEqual([]);
  expect(validateGoalCoverage(inv,"performance",[block("contribution","E9")]).summary).toMatchObject({activeLinked:0,covered:1,citedGoals:1});
 });
 it("duplicate, out of range, false merge, omitted while cited rejected",()=>{
  const inv=buildGoalInventory(catalogue,[],[task(0),task(1)]);
  const r=validateGoalCoverage(inv,"award",[block("contribution","E1"),block("contribution","E2")],[decision("G1","merged",["E1"],[0,9]),decision("G2","not-selected",["E2"]),decision("G3","not-selected",["E3"])]);
  expect(codes(r)).toEqual(expect.arrayContaining(["unknown-goal","invalid-block","not-merged","omission-conflict"]));
 });
});


it("genuinely no recorded substantive material can be omitted without inventing a result",()=>{
 const inv=buildGoalInventory(catalogue,[],[{...task(0),text:"例行签到"},{...task(1),text:"例行提醒"}]);
 const r=validateGoalCoverage(inv,"performance",[],[decision("G1","no-supported-outcome",["E1"]),decision("G2","no-supported-outcome",["E2"])]);
 expect(r.issues).toEqual([]);expect(r.summary.substantiveLinked).toBe(0);
});

it("derives covered and merged solely from substantive citations; model supplies only omitted goals",()=>{
 const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1),task(2),task(8,"task",false)]);
 const blocks=[block("contribution","E1","E2"),block("help_received","E9"),block("plan","E3")];
 const r=validateGoalCoverage(inv,"performance",blocks,[decision("G3","no-supported-outcome",["E3"])]);
 expect(r.issues).toEqual([]);
 expect(r.ledger.map(g=>[g.goalId,g.status,g.blockIndices,g.sourceIds])).toEqual([["G1","merged",[0],["E1"]],["G2","merged",[0],["E2"]],["G3","no-supported-outcome",[],["E3"]],["U","covered",[1],["E9"]]]);
 expect(r.summary).toMatchObject({substantiveLinked:2,merged:2,covered:1,noSupportedOutcome:1});
});
it("omission-only protocol cannot silently lose a strong linked goal or falsely omit a covered goal",()=>{
 const inv=buildGoalInventory(catalogue,[],[task(0,"achievement"),task(1,"achievement")]);
 expect(codes(validateGoalCoverage(inv,"performance",[block("contribution","E1")],[]))).toContain("missing-goal");
 expect(codes(validateGoalCoverage(inv,"performance",[block("contribution","E1")],[decision("G2","no-supported-outcome",["E2"])]))).toContain("strong-outcome-omitted");
 expect(codes(validateGoalCoverage(inv,"award",[block("contribution","E1")],[decision("G1","not-selected",["E1"]),decision("G2","not-selected",["E2"])]))).toContain("omission-conflict");
});
it("all goals actually cited require no duplicate model ledger",()=>{
 const inv=buildGoalInventory(catalogue,[],[task(0),task(1)]);
 const r=validateGoalCoverage(inv,"performance",[block("contribution","E1","E2")]);
 expect(r.issues).toEqual([]);expect(r.summary).toMatchObject({merged:2,substantiveLinked:2});
});
