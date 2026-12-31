import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/work/performance/route";
import { VaultStore } from "@/lib/vault/store";
import { serializeFrontmatter } from "@/lib/vault/frontmatter";
import { finishVaultSwitch, beginVaultSwitch } from "@/lib/agent/vault-context";
import { setAiEnabled } from "@/lib/settings/ai";

const model = vi.hoisted(() => ({ replies: [] as string[], turns: [] as { session: string; prompt: string; domain: string }[],skill:null as null|((packet:any,rows:any[])=>string),observed:[] as any[],packets:new Map<string,any>() }));
vi.mock("@/lib/agent/gateway", () => ({
  getGateway: () => ({
    async *chat(session: string, prompt: string, domain: string) {
      model.turns.push({session,prompt,domain});
      if(model.skill){
        const existing=model.packets.get(session);
        const packet=existing??JSON.parse(prompt.slice(prompt.indexOf("\n")+1));
        if(existing){expect(prompt).toContain("validationIssues");model.observed.push({repair:true});}
        else{model.packets.set(session,packet);model.observed.push(packet);}
        const rows=packet.facts.groups.flatMap((g:any)=>g.rows);
        const answer=model.skill(packet,rows);model.observed.push(answer);
        for(let i=0;i<answer.length;i+=7)yield answer.slice(i,i+7);return;
      }
      const result = model.replies.shift();
      if (result === undefined) throw new Error("No fixture response");
      yield result.slice(0, 10); yield result.slice(10);
    },
  }),
}));
let root: string, db: string;
const period = { from: "2026-12-01", to: "2026-12-31" };
const url = "http://localhost/api/work/performance";
const get = (params: Record<string,string>) => GET(new Request(url+"?"+new URLSearchParams(params)));
const post = (body: unknown, opts: { origin?: string; accept?: string } = {}) => POST(new Request(url, {
  method: "POST", headers: { origin: opts.origin ?? "http://localhost", accept: opts.accept ?? "application/json", "content-type": "application/json" }, body: JSON.stringify(body),
}));
async function seed(rel: string, data: string) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), data);
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "contribution-writing-"));
  db = path.join(root, ".app.db");
  vi.stubEnv("VAULT_PATH", root); vi.stubEnv("APP_DB_PATH", db); vi.stubEnv("AUTH_URL", "http://localhost");
  vi.stubEnv("DSH_INTERNAL_SECRET","synthetic-writing");vi.stubEnv("AGENT_BACKEND", "desktop-sdk"); setAiEnabled(db,true);
  const token = beginVaultSwitch(db);
  finishVaultSwitch(db, root, {ready:true,error:null}, token);
  model.replies.length = 0; model.turns.length = 0;model.skill=null;model.observed.length=0;model.packets.clear();
  await seed("Personal/Achievements/work.md", serializeFrontmatter({ title:"框架验证", date:"2026-12-20", type:"ai", domain:"work", note:"联合完成32项指标验证" }, "整篇生活日记 PRIVATE_SECRET"));
  await seed("Personal/Achievements/life.md", serializeFrontmatter({ title:"生活秘密", date:"2026-12-21", type:"manual" }, "NOT_WORK"));
  await seed("Personal/Achievements/last.md", serializeFrontmatter({ title:"去年成果", date:"2025-12-21", domain:"work" }, "NOT_CURRENT"));
  await seed("Daily/2026/12/2026-12-20.md", "DAILY_SECRET");
  const plan = { id:"task", title:"客户验证", notes:"记录了验证结果", goal:null, parentId:null, state:"done", schedule:{precision:"none"} };
  await seed("Work/taskbook.json", JSON.stringify({version:1, plans:[{...plan, completedAt:"2026-11-30T16:00:00Z"},{...plan,id:"old",title:"跨期任务",completedAt:"2026-11-30T15:59:59Z"},{...plan,id:"undated",title:"没有日期"},{...plan,id:"todo",state:"todo",title:"还没做"}], order:{categories:[],goals:{}}, receipts:{}}));
  await seed("Work/绩效/2025.md","历史文风 99%");
  await seed("Work/Reviews/2026/12/2026-12.md","确认本月工作复盘");
  await seed("Work/Reviews/2026/2026.md","整年复盘，超出本期");
  await seed("Personal/Reviews/2026/12/2026-12.md","LIFE_REVIEW_SECRET");
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root,{recursive:true,force:true}); });

it("端到端：归属与周期隔离 → AI 整理 → 人工确认 → 两种生成 → 保存回读且原文不改", async () => {
  const original = await readFile(path.join(root,"Personal/Achievements/work.md"),"utf8");
  const res = await get(period); expect(res.status).toBe(200);
  const catalogue = await res.json();
  expect(catalogue.sources.map((s:{label:string})=>s.label)).toEqual(["客户验证","框架验证","工作复盘 2026-12（2026-12-01–2026-12-31）"]);
  expect(JSON.stringify(catalogue)).not.toMatch(/SECRET|NOT_WORK|NOT_CURRENT|99%|整年复盘/);
  expect(catalogue.styles).toEqual(["Work/绩效/2025.md"]);
  expect(catalogue.warnings[0]).toContain("没有可核验");
  const source = catalogue.sources[1];
  const anchor = { id:"A", project:"框架验证", role:"待确认", stage:"探索验证", challenge:"", action:"联合完成32项指标验证", result:"完成32项指标验证", impact:"", metrics:["32项指标"], evidence:[{sourceId:source.id,quote:"联合完成32项指标验证"}], gaps:[] };
  model.replies.push(JSON.stringify([anchor]));
  const extracted = await post({ action:"extract",period,ids:[source.id],manual:[] }, {accept:"text/event-stream"});
  expect(extracted.headers.get("content-type")).toContain("text/event-stream");
  const stream = await extracted.text();
  expect(stream).toContain(": started");
  const { result: { ledger } } = JSON.parse(stream.split("\n").find(line=>line.startsWith("data: "))!.slice(6));
  expect(model.turns[0].prompt).not.toMatch(/PRIVATE_SECRET|DAILY_SECRET|客户验证|99%/);
  const body = {action:"generate",ledger,anchorIds:["A"],mode:"performance",limit:300,requirements:"",styleRefs:["Work/绩效/2025.md"],styleText:""};
  expect((await post(body)).status).toBe(422);
  expect(model.turns).toHaveLength(1);
  ledger.anchors[0].role = "协作";
  const archive = await post({action:"saveLedger",ledger}); expect(archive.status).toBe(200);
  const {rel} = await archive.json();
  const loaded = await get({ledger:rel.split("/").at(-1)});
  expect((await loaded.json()).ledger).toEqual(ledger);
  for (const mode of ["performance","award"]) {
    model.replies.push('{"blocks":[{"anchorId":"A","text":"联合完成32项指标验证。"}]}','{"passed":true,"issues":[]}');
    const generated = await post({...body,mode}); expect(generated.status).toBe(200);
    const draft = await generated.json();
    expect(draft.content).toBe("联合完成32项指标验证。");
    const saved = await post({action:"saveDraft",ledger,mode,content:draft.content}); expect(saved.status).toBe(200);
    const {rel: draftRel} = await saved.json();
    expect(draftRel).toContain(mode === "award" ? "Work/各种获奖/" : "Work/绩效/");
    expect(await readFile(path.join(root,draftRel),"utf8")).toContain("证据附录");
  }
  expect(new Set(model.turns.map(t=>t.session)).size).toBe(model.turns.length);
  expect(model.turns.every(t=>t.domain==="work")).toBe(true);
  expect(await readFile(path.join(root,"Personal/Achievements/work.md"),"utf8")).toEqual(original);
  expect(await readFile(path.join(root,"Work/绩效/2025.md"),"utf8")).toBe("历史文风 99%");
  expect((await (await get(period)).json()).styles).toContain("Work/绩效/2025.md");
});

it("拒绝跨站、关闭 AI/模拟模型、材料变化和跨期手工摘录", async () => {
  const data = await (await get(period)).json();
  const body = {action:"extract",period,ids:[data.sources[1].id],manual:[]};
  expect((await post(body,{origin:"https://outside.example"})).status).toBe(403);
  setAiEnabled(db,false); expect((await post(body)).status).toBe(403);
  setAiEnabled(db,true); vi.stubEnv("AGENT_BACKEND","mock"); expect((await post(body)).status).toBe(403);
  vi.stubEnv("AGENT_BACKEND","desktop-sdk");
  await seed("Personal/Achievements/work.md",serializeFrontmatter({title:"改动",date:"2026-12-20",domain:"work"},""));
  expect((await post(body)).status).toBe(422);
  expect((await post({...body,ids:[],manual:[{date:"2025-12-01",label:"过期",text:"事实"}]})).status).toBe(422);
  expect(model.turns).toHaveLength(0);
  expect((await get({ledger:"../secrets.json"})).status).toBe(400);
});

it("自动整理仅丢弃无效候选，使用已有可编辑模板，归档回读和并发写保护", async()=>{
  await seed("workasis/prompts/work-performance-review.md","客户价值优先 CUSTOM_TEMPLATE");
  await seed("Work/各种获奖/旧年度/2025.md","2025年历史获奖 99%");
  model.skill=(packet,rows)=>{
    const source=rows.find(r=>r[3].includes("联合完成32项指标验证"));
    const valid={section:"我对团队/商业/客户成功的关键个人贡献",text:"联合完成32项指标验证。",kind:"contribution",role:"协作",stage:"探索验证",citations:[{id:source[0],quote:"联合完成32项指标验证"}]};
    return [{type:"block",...valid},{type:"gap",section:"我对他人成功的贡献",text:"[待补：可核验的姓名与具体贡献]"},{type:"end",checks:[{index:0,passed:true,reason:"本人协作、验证阶段与逐字数字一致"}]}].map(r=>JSON.stringify(r)).join("\n");
  };
  const body={action:"auto",mode:"performance",period,goals:[],limit:1000,requirements:"",styleRefs:[],history:true};
  const response=await post(body,{accept:"text/event-stream"});const events=(await response.text()).split("\n").filter(l=>l.startsWith("data: ")).map(l=>JSON.parse(l.slice(6)));
  const result=events.find(e=>e.result)?.result;expect(result?.reviewed).toBe(true);expect(result.content).not.toContain("[待补：");expect(result.gaps).toEqual([{section:"我对他人成功的贡献",text:"[待补：可核验的姓名与具体贡献]"}]);expect(result.coverage.processed).toBe(3);expect(events.some(e=>e.progress?.stage==="extract")).toBe(true);expect(events.some(e=>e.type==="text_replace"&&e.text.includes("联合完成"))).toBe(true);expect(events.filter(e=>e.type==="text_replace").every(e=>e.verified===false)).toBe(true);
  expect(model.turns).toHaveLength(1);expect(JSON.stringify(model.observed)).toContain("CUSTOM_TEMPLATE");expect(JSON.stringify(model.observed)).toContain("Work/各种获奖/旧年度/2025.md");expect(JSON.stringify(model.observed)).not.toMatch(/PRIVATE_SECRET|DAILY_SECRET|NOT_WORK/);
  const template=await (await get({prompt:"performance"})).json();
  expect(template.content).toContain("CUSTOM_TEMPLATE");
  const updated=await post({action:"savePrompt",mode:"performance",etag:template.etag,content:"新模板 V2"});
  expect(updated.status).toBe(200);
  expect((await (await get({prompt:"performance"})).json()).content).toBe("新模板 V2");
  expect((await (await get({prompt:"award"})).json()).rel).toContain("work-award-writing");
  expect((await (await get({prompt:"award"})).json()).content).not.toContain("新模板 V2");
  const saved=await post({action:"saveDocument",mode:"performance",period,title:"年度验收",content:result.content,generated:true,jobId:result.jobId});expect(saved.status).toBe(200);
  const doc=await saved.json();expect(doc.rel).toMatch(/^Work\/绩效\/[^/]+\.md$/);
  const history=await(await get({history:"1"})).json();expect(history.documents.map((d:{rel:string})=>d.rel)).toContain(doc.rel);
  expect(history.documents.map((d:{rel:string})=>d.rel)).toContain("Work/各种获奖/旧年度/2025.md");
  expect((await(await get({document:doc.rel})).json()).content).toBe(result.content);
  expect((await post({action:"updateDocument",rel:doc.rel,etag:doc.etag,content:"确认修改"})).status).toBe(200);
  expect((await post({action:"updateDocument",rel:doc.rel,etag:doc.etag,content:"冲突覆盖"})).status).toBe(422);
  expect((await(await get({document:doc.rel})).json()).content).toBe("确认修改");
  expect((await get({document:"Daily/2026/12/2026-12-20.md"})).status).toBe(400);
  expect((await get({document:"Work/绩效/../taskbook.json"})).status).toBe(400);
});

it("跨批次年度素材全部进入自动整理，失败批次明确报告，其余可信贡献保留", async () => {
  const {autoWrite,partitionSources}=await import("@/lib/performance/auto");
  const sources=Array.from({length:61},(_,i)=>({id:"record-"+i,kind:"task" as const,date:"2026-12-15",label:"记录",ref:"工作任务书#"+i,text:"本人协作完成验证。"+"资料".repeat(400)}));
  const batches=partitionSources(sources);expect(batches.flat().map(s=>s.id)).toEqual(sources.map(s=>s.id));expect(batches.length).toBeGreaterThan(2);
  const seen=new Set<string>();let i=0;const progress:unknown[]=[];
  const result=await autoWrite(async prompt=>{
    if(prompt.includes("本期数据:")){
      const json=prompt.split("本期数据:\n")[1].split("\n")[0];const {sources:batch}=JSON.parse(json);
      batch.forEach((s:{id:string})=>seen.add(s.id));i++;
      if(batch[0].id===batches[1][0].id)throw new Error("模拟单批失败");
      return JSON.stringify([{id:"contribution",project:"专项验证",role:"协作",stage:"探索验证",challenge:"",action:"本人协作完成验证",result:"完成验证",impact:"",metrics:[],evidence:[{sourceId:batch[0].id,quote:"本人协作完成验证。"}],gaps:[]}]);
    }
    if(prompt.includes("你是独立评审"))return '{"passed":true,"issues":[]}';
    return '{"blocks":[{"anchorId":"C1","text":"协作完成验证。"}]}';
  },{period,sources,mode:"performance",limit:1000,requirements:"",styles:[],warnings:[]},new AbortController().signal,p=>progress.push(p));
  expect(seen.size).toBe(61);expect(result.coverage).toMatchObject({total:61,processed:61-batches[1].length,batches:batches.length,failed:1,contributions:1});expect(result.warnings.join("")).toContain("整理失败");expect(i).toBe(batches.length+1);expect(progress).toHaveLength(batches.length+4);
});

it("目标由真实任务书目标标识选择，拒绝相同名称和陈旧引用，自动不丢未归属记录",async()=>{
  const a="Work/Goals/2026/目标A.md",b="Work/Goals/2026/目标B.md",id="g_12345678",other="g_abcdefgh";
  await seed(a,serializeFrontmatter({title:"同名目标",taskbook_policy:"v1",taskbook_goal_id:id},""));
  await seed(b,serializeFrontmatter({title:"同名目标",taskbook_policy:"v1",taskbook_goal_id:other},""));
  const plan={title:"相同描述",notes:"完成验证",parentId:null,state:"done",schedule:{precision:"none"},completedAt:"2026-12-20T12:00:00Z"};
  await seed("Work/taskbook.json",JSON.stringify({version:1,plans:[{...plan,id:"linked",goal:{rel:a,id}},{...plan,id:"other",goal:{rel:b,id:other}},{...plan,id:"unlinked",goal:null}],order:{categories:[],goals:{}},receipts:{}}));
  const catalogue=await(await get({goals:"1"})).json();expect(catalogue.goals.map((g:{key:string})=>g.key).sort()).toEqual([id,other].sort());
  const {collectEvidence}=await import("@/lib/performance/evidence");
  const store=new VaultStore(root);const scoped=await collectEvidence(store,period,[id]);expect(scoped.sources.map(s=>s.ref)).toEqual(["工作任务书#linked"]);
  const all=await collectEvidence(store,period);expect(all.sources.map(s=>s.ref)).toContain("工作任务书#unlinked");expect(all.sources.map(s=>s.ref)).toContain("工作任务书#other");
  expect((await get({...period,summary:"1",goal:"g_missing0"})).status).toBe(400);
});

it("只读确切引用的 Work 目标和项目材料，Wiki 与摄入日期仅为背景，原始日期事实才进入核验",async()=>{
  const {projectContext}=await import("@/lib/performance/project-context");
  const goal={key:"g_12345678",rel:"Work/Goals/2026/A.md",title:"明确目标",category:"工作"};
  await seed(goal.rel,"目标计划 [[wiki/主题/项目A]] [[Personal/Notes/秘密]]");
  await seed("Work/wiki/主题/项目A.md","2026-12-12: AI推断100项成功。\n[[raw/原始A]]");
  await seed("Work/raw/原始A.md","2026-12-15: 我负责完成接口验证。\n2025-12-15: 历史结果。\n未注明日期的结果。");
  await seed("Work/wiki/log.md","## [2026-12-20] ingest | Work/wiki/主题/项目A.md\n知识摄入不是完成时间\n## [2026-12-21] ingest | Work/raw/无关.md\nUNRELATED_LOG");
  await seed("Work/raw/无关.md","2026-12-15: UNRELATED_RAW");
  await seed("Personal/Notes/秘密.md","PRIVATE_SECRET");
  const result=await projectContext(new VaultStore(root),period,[goal],[goal.key],[]);
  expect(result.evidence.map(x=>x.text)).toEqual(["2026-12-15: 我负责完成接口验证。"]);
  expect(result.refs.map(x=>x.ref)).toEqual([goal.rel,"Work/wiki/主题/项目A.md","Work/raw/原始A.md","Work/wiki/log.md"]);
  expect(JSON.stringify(result)).not.toMatch(/UNRELATED_RAW|UNRELATED_LOG|PRIVATE_SECRET/);
  expect((await projectContext(new VaultStore(root),period,[goal],[],[])).refs).toEqual([]);
});

it("真实帮助、未来计划和求助进入各自辅助章节，不需要虚构行动/结果，不计为个人业绩；待补在正文外",async()=>{
  await seed("Work/Reviews/2026/12/2026-12.md","王同学协助我完成方案评审。\n计划下一步完善指标模型。\n需要李同学协助确认边界条件。");
  model.skill=(packet,rows)=>{
    const source=rows.find(r=>r[3].includes("联合完成32项指标验证")),item=rows.find(r=>r[3].includes("王同学协助"));
    const blocks=[{section:"一、我对团队、商业、客户成功的关键个人贡献",text:"联合完成32项指标验证。",kind:"contribution",role:"协作",stage:"探索验证",citations:[{id:source[0],quote:"联合完成32项指标验证"}]},
      {section:"三、我借助哪些别人的帮助",text:"王同学协助我完成方案评审。",kind:"help_received",citations:[{id:item[0],quote:"王同学协助我完成方案评审。"}]},
      {section:"五、下一步工作计划",text:"计划下一步完善指标模型。",kind:"plan",citations:[{id:item[0],quote:"计划下一步完善指标模型。"}]},
      {section:"六、问题与求助",text:"需要李同学协助确认边界条件。",kind:"request",citations:[{id:item[0],quote:"需要李同学协助确认边界条件。"}]}];
    return [...blocks.map(b=>({type:"block",...b})),{type:"gap",section:"二、我对他人成功的贡献",text:"待补具体贡献"},{type:"end",checks:blocks.map((_,index)=>({index,passed:true,reason:"逐段核对原文和事实类型"}))}].map(r=>JSON.stringify(r)).join("\n");
  };
  const response=await post({action:"auto",period,goals:[],mode:"performance",limit:1500,requirements:"中期总结",styleRefs:[],history:true});
  expect(response.status).toBe(200);const result=await response.json();
  expect(result.coverage).toMatchObject({contributions:1,selected:1,supporting:3,selectedSupporting:3});
  expect(result.content).toContain("三、我借助哪些别人的帮助");expect(result.content).toContain("计划下一步完善指标模型");expect(result.content).not.toContain("待补");
  expect(result.gaps[0].section).toBe("二、我对他人成功的贡献");
  expect(result.supportEvidence.map((f:{kind:string})=>f.kind)).toEqual(["help_received","plan","request"]);
  expect(model.turns).toHaveLength(1);expect(model.observed.at(-1)).toContain('"kind":"plan"');expect(result.reviewKind).toBe("same-session-semantic-review");
});

it("direct writer invalid numeric output remains provisional and cannot be saved as generated archive",async()=>{
 model.skill=(packet,rows)=>{
  const src=rows.find(r=>r[3].includes("联合完成32项指标验证"));
  return [{type:"block",section:"成果",text:"联合完成99项。",kind:"contribution",role:"协作",stage:"探索验证",citations:[{id:src[0],quote:"联合完成32项指标验证"}]},{type:"end",checks:[{index:0,passed:true,reason:"合成错误"}]}].map(r=>JSON.stringify(r)).join("\n");
 };
 const response=await post({action:"auto",period,goals:[],mode:"performance",limit:1500,requirements:"",styleRefs:[],history:true},{accept:"text/event-stream"});
 const events=(await response.text()).split("\n").filter(l=>l.startsWith("data: ")).map(l=>JSON.parse(l.slice(6)));
 const id=events.find(e=>e.progress?.jobId)?.progress.jobId;
 expect(events.find(e=>e.error)?.error).toContain("数字");expect(events.some(e=>e.result)).toBe(false);expect(model.turns).toHaveLength(2);expect(model.turns[1].session).toBe(model.turns[0].session);expect(model.turns[1].prompt).not.toContain("联合完成32项指标验证");
 expect(events.some(e=>e.type==="text_replace"&&e.text.includes("99项"))).toBe(true);
 expect((await post({action:"saveDocument",mode:"performance",period,title:"未核验稿",content:"联合完成99项。",generated:true,jobId:id})).status).toBe(422);
 expect((await (await get({history:"1"})).json()).documents.map((d:any)=>d.title)).not.toContain("未核验稿");
});
