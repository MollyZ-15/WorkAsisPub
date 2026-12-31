import {describe,it,expect} from "vitest";
import {packEvidence} from "@/lib/performance/writing-pack";
import {validateDirectObjectiveSnapshot,validateDirectSnapshot,WritingValidationError,type WritingSnapshot} from "@/lib/performance/writing-job";
import type {Evidence} from "@/lib/performance/schema";
const period={from:"2026-01-01",to:"2026-12-31"};
const task:Evidence={id:"synthetic-person",kind:"task",date:"2026-03-01",label:"合成个人任务",ref:"Work/taskbook#synthetic",text:"我负责合成方案设计。"};
const award:Evidence={id:"synthetic-team",kind:"history",date:"2026-07-01",label:"合成团队档案",ref:"Work/各种获奖/合成.md",text:"团队实现约12项验证，时延小于9秒。",archive:{type:"award",period,basis:"award-date",attribution:"team",fact:"reported",section:"获奖事迹"}};
function input(){const packed=packEvidence([task,award]);const snapshot:WritingSnapshot={scope:{period,goals:[],mode:"performance",limit:80,requirements:"",styleRefs:[],history:true},prompt:"合成",promptRel:"workasis/prompts/work-performance-review.md",sources:packed.sources,facts:packed.pages,contexts:[],warnings:[],fingerprint:"synthetic"};return {snapshot,person:packed.sources.find(s=>s.id===task.id)!,team:packed.sources.find(s=>s.id===award.id)!}}
const block=(text:string,citations:{id:string,quote:string}[])=>({section:"合成",text,kind:"contribution",role:"主导",stage:"已应用",citations});
describe("objective writing defects aggregate without loosening hard provenance gates",()=>{
 it("reports independent role, team metrics, bad citation, qualifier and length defects in a single pass",()=>{
  const {snapshot,team}=input();const invalid={blocks:[block("本人主导实现约12项验证，时延低于9s。"+"低价值重复".repeat(20),[{id:team.shortId,quote:team.text}]),block("我完成12项验证。",[{id:team.shortId,quote:team.text}]),block("我实现99项。",[{id:"E999",quote:"不存在的来源"}])],gaps:[]};
  let e:unknown;try{validateDirectObjectiveSnapshot(snapshot,[],invalid)}catch(error){e=error}
  expect(e).toBeInstanceOf(WritingValidationError);const issues=(e as WritingValidationError).issues;
  expect(issues).toEqual(expect.arrayContaining([expect.objectContaining({kind:"evidence",block:1,code:"team-role"}),expect.objectContaining({kind:"evidence",block:1,code:"team-metric"}),expect.objectContaining({kind:"numeric",block:2,claim:"12项"}),expect.objectContaining({kind:"evidence",block:3,code:"citation"}),expect.objectContaining({kind:"length"})]));
  expect(issues.some(i=>i.kind==="numeric"&&i.claim==="<9s")).toBe(false);expect(issues.some(i=>i.kind==="numeric"&&i.block===3)).toBe(false); // invalid citation is the root defect, not a fabricated second numeric diagnosis.
 });
 it("permits current team outcome only with same-project personal action evidence and retained collective attribution",()=>{
  const {snapshot,person,team}=input();const valid={blocks:[{...block("我负责方案设计，联合团队实现约12项验证，时延低于9s。",[{id:person.shortId,quote:person.text},{id:team.shortId,quote:team.text}]),role:"负责"}],gaps:[]};
  expect(validateDirectSnapshot(snapshot,[],valid,[{index:0,passed:true,reason:"合成自检"}]).blocks).toBe(1);
  expect(()=>validateDirectObjectiveSnapshot(snapshot,[],{...valid,blocks:[{...valid.blocks[0],text:"我负责方案设计，联合团队实现12项验证，时延不超过9s。"}]})).toThrow(/数字/);
 });
});
