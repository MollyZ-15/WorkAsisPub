import {describe,expect,it} from "vitest";
import {WritingStreamParser,WritingCheckCoverageError} from "../../lib/performance/writing-stream-parser";

const block={type:"block",section:"成果",text:'第一行\n含引号"与反斜杠\\及😀',kind:"contribution",role:"主导",stage:"已交付",citations:[{id:"E1",quote:"原始证据秘密"}]};
const gap={type:"gap",section:"待补",text:"暂缺依据"};
const end={type:"end",checks:[{index:0,passed:true,reason:"核验通过"}]};
const wire=[block,gap,end].map(x=>JSON.stringify(x)).join("\n");
describe("writing JSONL stream parser",()=>{
 it("emits ordinary block text before completion, not JSON, quotes, or review",()=>{
  const p=new WritingStreamParser();
  expect(p.push('{"type":"block","section":"成果","text":"第一').content).toContain("第一");
  expect(p.snapshot().blocks).toHaveLength(0);
  expect(p.snapshot().complete).toBe(false);
  p.push('行\\n含引号\\"与反斜杠\\\\及\\uD83D');
  expect(p.snapshot().content.endsWith("\uD83D")).toBe(false);
  p.push('\\uDE00","kind":"contribution","role":"主导","stage":"已交付","citations":[{"id":"E1","quote":"原始证据秘密"}]}\n');
  expect(p.snapshot().content).toContain(block.text);
  expect(p.snapshot().content).not.toMatch(/原始证据秘密|citations|主导|type/);
  p.push(JSON.stringify(gap)+"\n"+JSON.stringify(end));
  expect(p.snapshot().content).not.toMatch(/暂缺依据|核验通过|checks/);
  expect(p.finish()).toMatchObject({complete:true,blocks:[{section:block.section,text:block.text}],gaps:[{section:gap.section,text:gap.text}],checks:end.checks});
 });
 it("has identical final result at every single split boundary; supports CRLF and one-char fragments",()=>{
  const all=wire.replaceAll("\n","\r\n");
  for(let i=0;i<=all.length;i++){
   const p=new WritingStreamParser();p.push(all.slice(0,i));p.push(all.slice(i));
   expect(p.finish().blocks[0].text).toBe(block.text);
  }
  const p=new WritingStreamParser();
  for(let i=0;i<all.length;i++)p.push(all[i]);
  expect(p.finish().blocks[0].text).toBe(block.text);
 });
 it("rejects malformed, unknown, trailing, unclosed, duplicate and incomplete output",()=>{
  const bad=[
   "普通正文",
   '{"type":"block","text":"hello","text":"hidden"}',
   '{"type":"block","text":"hello","citations":[{"id":"E1","id":"E2","quote":"q"}]}',
   '{"type":"tool","text":"secret"}',
   '{"text":"secret","type":"block"}',
   JSON.stringify(block)+"\n"+JSON.stringify({type:"end",checks:[]}),
   JSON.stringify(block)+"\n"+JSON.stringify(end)+"\n"+JSON.stringify(block),
   JSON.stringify(block),
   JSON.stringify(block)+"\n"+'{"type":"end","checks":[{"index":0,"passed":true,"reason":"x"}]',
   '{"type":"block","text":"bad\\q"}',
   '{"type":"block","text":"bad\\uD83D","kind":"contribution"}',
   JSON.stringify({...block,metadata:{text:"SECRET"}}),
  ];
  for(const x of bad){const p=new WritingStreamParser();expect(()=>{p.push(x);p.finish()}).toThrow();}
 });
 it("never exposes nested/citation text, gap text or review reasons and preserves completed records on interruption",()=>{
  const p=new WritingStreamParser();
  p.push(JSON.stringify(block)+"\n");
  const prior=p.snapshot().content;
  expect(()=>p.push('{"type":"block","citations":[{"id":"E1","quote":"SECRET","text":"NESTED"}],"text":"partial"')).not.toThrow();
  expect(p.snapshot().content).not.toMatch(/SECRET|NESTED/);
  expect(p.snapshot().content).toContain("partial");
  expect(()=>p.finish()).toThrow();
  expect(p.snapshot().blocks).toHaveLength(1);
  expect(p.snapshot().content).toBe(prior);
 });
 it("bounds total bytes, lines, blocks and nesting; rejects unknown record fields",()=>{
  const p=new WritingStreamParser({maxBytes:100,maxRecordBytes:90});
  expect(()=>p.push('{"type":"block","text":"'+"中文".repeat(60))).toThrow();
  expect(p.snapshot().complete).toBe(false);
  const q=new WritingStreamParser({maxBytes:1000,maxRecordBytes:40});
  expect(()=>q.push('{"type":"block","text":"'+"a".repeat(40))).toThrow();
  const r=new WritingStreamParser();
  expect(()=>r.push('{"type":"block","text":'+ "[".repeat(40))).toThrow();
  const s=new WritingStreamParser();
  expect(()=>s.push(JSON.stringify({...block,extra:true})+"\n")).toThrow();
  const t=new WritingStreamParser();
  expect(()=>t.push((JSON.stringify(block)+"\n").repeat(41))).toThrow();
 });
 it("defers check-coverage errors until finish and reports only safe expected/received indexes",()=>{
  const records=[block,{...block,text:"第二段"},{...block,text:"第三段"},gap];
  const good=[0,1,2].map(index=>({index,passed:true,reason:"检查私密正文"}));
  const invalid=[[],[good[0],good[1]],[...good,{index:3,passed:true,reason:"gap secret"}],[good[0],good[0],good[2]],[good[0],good[1],{index:12,passed:true,reason:"unknown"}]];
  for(const checks of invalid){
   const p=new WritingStreamParser();
   expect(()=>p.push([...records,{type:"end",checks}].map(x=>JSON.stringify(x)).join("\n")+"\n")).not.toThrow();
   const preview=p.snapshot().content;
   expect(preview).toContain("第三段");expect(preview).not.toContain(gap.text);
   try{p.finish();expect.fail("coverage must fail")}catch(err){
    expect(err).toBeInstanceOf(WritingCheckCoverageError);
    const mismatch=err as WritingCheckCoverageError;
    expect(mismatch.expected).toEqual([0,1,2]);
    expect(mismatch.received).toEqual(checks.map(c=>c.index));
    expect(JSON.stringify(mismatch)).not.toMatch(/gap secret|检查私密正文|unknown/);
   }
   expect(p.snapshot()).toMatchObject({content:preview,complete:false});
   expect(p.snapshot().blocks).toHaveLength(3);
  }
  const p=new WritingStreamParser();p.push([...records,{type:"end",checks:[good[2],good[0],good[1]]}].map(x=>JSON.stringify(x)).join("\n"));
  expect(p.finish()).toMatchObject({complete:true,checks:[good[2],good[0],good[1]]});
  const malformed=new WritingStreamParser();
  expect(()=>{malformed.push([...records,{type:"end",checks:[{index:0,passed:"yes",reason:"x"}]}].map(x=>JSON.stringify(x)).join("\n")+"\n");malformed.finish()}).toThrow();
 });
 it("allows a negative semantic check without mislabeling the parsed protocol as verified",()=>{
  const p=new WritingStreamParser();
  p.push(JSON.stringify(block)+"\n"+JSON.stringify({type:"end",checks:[{index:0,passed:false,reason:"unknown"}]}));
  const r=p.finish();expect(r.complete).toBe(true);expect(r.checks[0].passed).toBe(false);
  expect(r).not.toHaveProperty("verified");
 });
});

describe("goal coverage in direct-writing end frame",()=>{
 const coverage=[{goalId:"G1",status:"covered",blockIndices:[0],sourceIds:["E1"],reason:""},{goalId:"U",status:"not-selected",blockIndices:[],sourceIds:["E2"],reason:"仅为覆盖元数据，不应显示"}];
 const stream=(v:unknown)=>[block,gap,{...end,coverage:v}].map(x=>JSON.stringify(x)).join("\n");
 it("returns coverage only from finish, preserves ordinary preview, and accepts every chunk boundary",()=>{
  const raw=stream(coverage);
  for(let i=0;i<=raw.length;i++){
   const p=new WritingStreamParser();p.push(raw.slice(0,i));p.push(raw.slice(i));
   const preview=p.snapshot();
   expect(preview).not.toHaveProperty("coverage");expect(preview).not.toHaveProperty("checks");
   expect(preview.content).not.toMatch(/覆盖元数据|goalId|sourceIds|not-selected/);
   expect(p.finish().coverage).toEqual(coverage);
  }
 });
 it("rejects duplicate or malformed coverage, unknown status or bad indexes, even if正文 checks pass",()=>{
  for(const invalid of [
   [...coverage,coverage[0]],
   [{...coverage[0],blockIndices:[0,0]}],
   [{...coverage[0],blockIndices:[1]}], // syntactically valid, actual body has only index 0 (gap is not body)
   [{...coverage[0],status:"unknown"}],
   [{...coverage[1],sourceIds:[]}],
   [{...coverage[1],reason:""}],
   [{...coverage[0],extra:"hidden"}],
  ]){
   const p=new WritingStreamParser();
   expect(()=>{p.push(stream(invalid));p.finish()}).toThrow();
   expect(p.snapshot().complete).toBe(false);
   expect(p.snapshot().content).toContain(block.text);
  }
 });
 it("reports safe out-of-body metadata only; legacy terminal with no coverage still works",()=>{
  const p=new WritingStreamParser();p.push(stream([{...coverage[0],blockIndices:[1],reason:"private"}]));
  try{p.finish();expect.fail("must reject gap index")}catch(e){
   expect(e).toMatchObject({name:"WritingGoalCoverageError",issues:[{goalId:"G1",blockIndices:[1],bodyCount:1}]});
   expect(JSON.stringify(e)).not.toContain("private");
  }
  expect(p.snapshot().complete).toBe(false);
  const q=new WritingStreamParser();q.push(wire);
  expect(q.finish()).not.toHaveProperty("coverage");
 });
});
