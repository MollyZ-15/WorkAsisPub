import {buildGoalInventory} from "@/lib/performance/writing-coverage";
import {describe,it,expect} from "vitest";
import {packEvidence,packContext} from "@/lib/performance/writing-pack";
import {DIRECT_WRITING_SYSTEM_RULE,prepareDirectPacket} from "@/lib/performance/writing-direct";
import type {Evidence} from "@/lib/performance/schema";
import type {WritingSnapshot} from "@/lib/performance/writing-job";
const period={from:"2026-01-01",to:"2026-12-31"};
const sources:Evidence[]=Array.from({length:187},(_,i)=>({id:"fixture-"+i,kind:i<120?"task":"history",date:"2026-12-15",label:"合成项目",ref:i<120?"工作任务书#"+i:"Work/绩效/合成档案.md",text:"我协作完成合成场景，记录量化数据。".repeat(5)+i,...(i>=120?{archive:{type:"performance" as const,period,basis:"report-period" as const,attribution:"self-report" as const,fact:"reported" as const,section:"合成项目 · 当前进展",headings:["一、合成项目 Owner","【当前进展】"]}}:{})}));
function snapshot(explicit=false):WritingSnapshot{
 const packed=packEvidence(sources);const ctx=packContext([{ref:"Work/绩效/合成档案.md",text:"重复正文不要送入默认背景。".repeat(100),kind:"history",explicit},{ref:"Work/绩效/去年.md",text:"## 合成风格：个人贡献\n过去结果不能作本期证据",kind:"history"},{ref:"Work/Goals/2026/目标.md",text:"必要项目背景",kind:"project"}]);
 return {scope:{period,goals:[],mode:"performance",limit:1500,requirements:"",styleRefs:explicit?["Work/绩效/合成档案.md"]:[],history:true},prompt:"按实际工作成果写作",promptRel:"workasis/prompts/work-performance-review.md",sources:packed.sources,facts:packed.pages,contexts:ctx.pages,warnings:[],fingerprint:"synthetic"};
}
describe("direct deterministic evidence packet",()=>{
 it("provides all 187 fact IDs and full original text once, deduplicates archive headings and excludes redundant current archive context",()=>{
  const s=snapshot(),p=prepareDirectPacket(s);const packet=JSON.parse(p.prompt.slice(p.prompt.indexOf("\n")+1));
  const rows=packet.facts.groups.flatMap((g:any)=>g.rows);
  expect(p.prompt.split("\n")[0]).toContain(DIRECT_WRITING_SYSTEM_RULE);expect(p.prompt.split("\n")[0]).toContain('"type":"block"');expect(p.prompt.split("\n")[0]).toContain('"checks"');expect(p.prompt.split("\n")[0]).toContain('"goalId"');
  expect(rows).toHaveLength(187);expect(new Set(rows.map((r:any)=>r[0])).size).toBe(187);
  for(const x of s.sources)expect(rows.find((r:any)=>r[0]===x.shortId)?.[3]).toBe(x.text);
  expect(packet.facts.dictionary.filter((x:string)=>x==="一、合成项目 Owner")).toHaveLength(1);
  expect(p.prompt).not.toContain("重复正文不要送入默认背景");expect(p.prompt).not.toContain("过去结果不能作本期证据");expect(p.prompt).toContain("合成风格");expect(p.prompt).toContain("必要项目背景");
  expect(p.bytes).toBe(Buffer.byteLength(p.prompt,"utf8"));expect(p.bytes).toBeLessThan(p.budget);
  console.log("DIRECT_PACKET_METRICS",JSON.stringify({facts:p.sourceCount,bytes:p.bytes,factPageChars:s.facts.map(x=>x.chars),contextOmitted:p.contextOmitted,styleOutlineCount:p.styleOutlineCount}));
 });
 it("explicit references remain complete and oversized mandatory data rejects rather than silently truncating",()=>{
  const p=prepareDirectPacket(snapshot(true));expect(p.prompt).toContain("重复正文不要送入默认背景。".repeat(100));
  expect(()=>prepareDirectPacket(snapshot(true),8192)).toThrow("未截断");
 });
});

it("provides prioritized distinct outcome hints without truncating the actual facts or treating routine count as outcome",()=>{
 const s=snapshot();
 const evidence:Evidence[]=[{id:"result-a",kind:"achievement",date:period.to,label:"合成客户项目",ref:"客户验收",text:"客户实际验收耗时缩短至40秒",goal:{key:"g",title:"合成目标"}},{id:"result-b",kind:"achievement",date:period.to,label:"合成客户项目",ref:"吞吐测试",text:"已实现吞吐量提升3倍",goal:{key:"g",title:"合成目标"}},{id:"routine",kind:"task",date:period.to,label:"学习",ref:"培训",text:"参加培训2次",goal:{key:"g",title:"合成目标"}}];
 const packed=packEvidence(evidence);const inv=buildGoalInventory([{key:"g",title:"合成目标",category:"合成"}],[],packed.sources);const packet=prepareDirectPacket({...s,sources:packed.sources,facts:packed.pages,goalInventory:inv});const parsed=JSON.parse(packet.prompt.slice(packet.prompt.indexOf("\n")+1));expect(parsed.facts.groups.flatMap((g:any)=>g.rows)).toHaveLength(3);const selected=parsed.outcomeCandidates.selected;expect(selected.filter((x:any)=>x.rank==="high").map((x:any)=>x.sourceIds[0])).toEqual(expect.arrayContaining(["E1","E2"]));expect(selected.find((x:any)=>x.sourceIds.includes("E3"))?.rank).toBe("routine");
});
