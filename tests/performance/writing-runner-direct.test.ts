import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import {it,expect,vi} from "vitest";
import {VaultStore} from "@/lib/vault/store";
import {serializeFrontmatter} from "@/lib/vault/frontmatter";
import {beginVaultSwitch,finishVaultSwitch,vaultContext} from "@/lib/agent/vault-context";
import {setAiEnabled} from "@/lib/settings/ai";
import {getTimelineWritingJob} from "@/lib/performance/writing-job";
import {runWritingSkill,type WritingPreview,type SkillProgress} from "@/lib/performance/writing-runner";
import type {AgentGateway} from "@/lib/agent/gateway";
it("direct turn has no tools, partial prose survives stop, resume resends frozen evidence to a new SDK process",async()=>{
 const root=await mkdtemp(path.join(tmpdir(),"direct-writer-")),db=path.join(root,"app.db");
 vi.stubEnv("APP_DB_PATH",db);vi.stubEnv("VAULT_PATH",root);vi.stubEnv("AGENT_BACKEND","desktop-sdk");
 try{
  await mkdir(path.join(root,"Work"),{recursive:true});await writeFile(path.join(root,"Work/taskbook.json"),JSON.stringify({version:1,plans:[{id:"synthetic",goal:null,parentId:null,title:"合成验证",notes:"本人协作完成32项测试。",state:"done",completedAt:"2026-12-20T12:00:00Z",schedule:{precision:"none"}}],order:{categories:[],goals:{}},receipts:{}}));
  setAiEnabled(db,true);const token=beginVaultSwitch(db);finishVaultSwitch(db,root,{ready:true,error:null},token);
  const scope={period:{from:"2026-01-01",to:"2026-12-31"},goals:[],mode:"performance" as const,limit:1500,requirements:"",styleRefs:[],history:true};
  const previews:WritingPreview[]=[],progress:SkillProgress[]=[],turns:{session:string;prompt:string}[]=[];
  const controller=new AbortController();
  const block={type:"block",section:"合成贡献",text:"协作完成32项测试。",kind:"contribution",role:"协作",stage:"探索验证",citations:[{id:"E1",quote:"本人协作完成32项测试。"}]};
  const payload=JSON.stringify(block)+"\n"+JSON.stringify({type:"end",checks:[{index:0,passed:true,reason:"合成逐字核验"}]});
  const gateway={async *chat(session:string,prompt:string,_domain:unknown,signal:AbortSignal,opts:any){
   turns.push({session,prompt});
   expect(prompt.split("\n")[0]).toContain('"type":"block"');expect(prompt.split("\n")[0]).toContain('"type":"end"');expect(opts.writingStream).toBe(true);expect(opts.root).toBe(root);expect(opts.history).toEqual({domain:"work",from:scope.period.from,to:scope.period.to,notes:[]});
   opts.onProgress({phase:"running",event:"turn-start",elapsedMs:10,observedTextChars:0,observedReasoningEvents:0,observedToolEvents:0,lastObservedAt:Date.now()});
   if(turns.length===1){yield JSON.stringify(block)+"\n";controller.abort();signal.throwIfAborted();return;}
   for(let n=0;n<payload.length;n+=9)yield payload.slice(n,n+9);
  }} as unknown as AgentGateway;
  const input={db,store:new VaultStore(root),scope,gateway,onProgress:(p:SkillProgress)=>progress.push(p),onPreview:(p:WritingPreview)=>previews.push(p)};
  await expect(runWritingSkill({...input,signal:controller.signal})).rejects.toThrow("取消");
  const id=progress[0].jobId,st=getTimelineWritingJob(db,id);
  expect(st.status).toBe("ready");expect(st.direct?.preview).toContain("协作完成32项测试");expect(st.direct?.observed).toBe(true);expect(st.direct?.runId).toBeUndefined();
  const result=await runWritingSkill({...input,resumeJob:id,signal:new AbortController().signal});
  expect(result.reviewed).toBe(true);expect(result.content).toContain("32项");expect(turns).toHaveLength(2);
  expect(turns[0].session).toBe(turns[1].session);expect(turns[0].prompt).toContain("本人协作完成32项测试");expect(turns[1].prompt).toContain("本人协作完成32项测试");
  expect(previews.every(p=>p.verified===false)).toBe(true);expect(previews.some(p=>p.content.includes("32项"))).toBe(true);
  expect(getTimelineWritingJob(db,id).revision).toBe(1);
 }finally{vi.unstubAllEnvs();await rm(root,{recursive:true,force:true})}
});

it.each([true,false])("aggregates all objective failures, repairs only once in the same session (success=%s)",async success=>{
 const root=await mkdtemp(path.join(tmpdir(),"direct-objective-repair-")),db=path.join(root,"app.db");
 vi.stubEnv("APP_DB_PATH",db);vi.stubEnv("VAULT_PATH",root);vi.stubEnv("AGENT_BACKEND","desktop-sdk");
 try{
  const p={goal:null,parentId:null,state:"done",schedule:{precision:"none"},completedAt:"2026-12-20T12:00:00Z"};
  await mkdir(path.join(root,"Work"),{recursive:true});await writeFile(path.join(root,"Work/taskbook.json"),JSON.stringify({version:1,plans:[{...p,id:"fixture-a",title:"虚构性能测试",notes:"我负责验证时延小于12秒，覆盖约3项。"},{...p,id:"fixture-b",title:"虚构协作",notes:"我协作评估耗时约2小时。"}],order:{categories:[],goals:{}},receipts:{}}));
  setAiEnabled(db,true);const token=beginVaultSwitch(db);finishVaultSwitch(db,root,{ready:true,error:null},token);
  const scope={period:{from:"2026-01-01",to:"2026-12-31"},goals:[],mode:"performance" as const,limit:80,requirements:"",styleRefs:[],history:true};
  const previews:WritingPreview[]=[],progress:SkillProgress[]=[],turns:{session:string;prompt:string}[]=[];
  const mk=(text:string,id:string,quote:string)=>({type:"block",section:"合成",text,kind:"contribution",role:"协作",stage:"探索验证",citations:[{id,quote}]});
  const a=mk("协作验证低于12s，覆盖3项。"+"合成说明".repeat(22),"E1","我负责验证时延小于12秒，覆盖约3项。");
  const b=mk("协作评估耗时2小时。","E2","我协作评估耗时约2小时。");
  const gap={type:"gap",section:"不足",text:"未记录其他证据"};
  const end=(n:number)=>({type:"end",checks:Array.from({length:n},(_,index)=>({index,passed:true,reason:"合成核验"}))});
  const gateway={async *chat(session:string,prompt:string){turns.push({session,prompt});const good=[mk("负责验证低于12s，覆盖约3项。",a.citations[0].id,a.citations[0].quote),mk("协作评估耗时约2小时。",b.citations[0].id,b.citations[0].quote),gap,end(2)];const bad=[a,b,gap,end(3)];const payload=(turns.length===2&&success?good:bad).map(x=>JSON.stringify(x)).join("\n");for(let n=0;n<payload.length;n+=7)yield payload.slice(n,n+7);}} as unknown as AgentGateway;
  // Use source IDs in actual packet order, not an assumed taskbook ordering.
  const orderedGateway={...gateway,async *chat(session:string,prompt:string,domain:unknown,signal:AbortSignal,options:any){
   if(turns.length===0){const packet=JSON.parse(prompt.slice(prompt.indexOf("\n")+1));const rows=packet.facts.groups.flatMap((g:any)=>g.rows);a.citations[0].id=rows.find((r:any)=>r[3].includes(a.citations[0].quote))[0];b.citations[0].id=rows.find((r:any)=>r[3].includes(b.citations[0].quote))[0];}
   yield* gateway.chat(session,prompt,domain as any,signal,options);
  }} as unknown as AgentGateway;
  const input={db,store:new VaultStore(root),scope,gateway:orderedGateway,signal:new AbortController().signal,onProgress:(p:SkillProgress)=>progress.push(p),onPreview:(p:WritingPreview)=>previews.push(p)};
  if(success){const result=await runWritingSkill(input);expect(result.reviewed).toBe(true);expect(result.content).toContain("约3项");}
  else{await expect(runWritingSkill(input)).rejects.toThrow(/数字|字数|核验/);expect(getTimelineWritingJob(db,progress[0].jobId).status).toBe("ready");}
  expect(turns).toHaveLength(2);expect(turns[1].session).toBe(turns[0].session);expect(turns[1].prompt).not.toContain(a.citations[0].quote);expect(turns[1].prompt).toContain('"kind":"numeric"');expect(turns[1].prompt).toContain('"kind":"length"');expect(turns[1].prompt).toContain('"kind":"check-coverage"');expect(turns[1].prompt).toContain('"received":[0,1,2]');expect(turns[1].prompt).not.toContain('"claim":"<12s"');expect(progress.some(p=>p.attempt===2)).toBe(true);expect(previews.every(p=>p.verified===false)).toBe(true);
 }finally{vi.unstubAllEnvs();await rm(root,{recursive:true,force:true})}
});

it("goal inventory rejects omission-heavy annual draft and repairs actual goal-linked citation once; routine/no-source goals remain unforced",async()=>{
 const root=await mkdtemp(path.join(tmpdir(),"direct-goal-coverage-")),db=path.join(root,"app.db");vi.stubEnv("APP_DB_PATH",db);vi.stubEnv("VAULT_PATH",root);vi.stubEnv("AGENT_BACKEND","desktop-sdk");
 try{
  const seed=async(rel:string,text:string)=>{await mkdir(path.dirname(path.join(root,rel)),{recursive:true});await writeFile(path.join(root,rel),text)};
  const gs=[{rel:"Work/Goals/2026/A.md",id:"g_12345678",title:"合成实质目标"},{rel:"Work/Goals/2026/B.md",id:"g_abcdefgh",title:"合成例行目标"},{rel:"Work/Goals/2026/C.md",id:"g_ijklmnop",title:"合成无材料目标"}];for(const g of gs)await seed(g.rel,serializeFrontmatter({title:g.title,taskbook_policy:"v1",taskbook_goal_id:g.id},"合成目标"));
  const plan={parentId:null,state:"done",schedule:{precision:"none"},completedAt:"2026-12-20T12:00:00Z"};
  await seed("Work/taskbook.json",JSON.stringify({version:1,plans:[{...plan,id:"goal-result",title:"实质验证",notes:"我负责完成合成5项验证。",goal:{rel:gs[0].rel,id:gs[0].id}},{...plan,id:"routine",title:"例行签到",notes:"",goal:{rel:gs[1].rel,id:gs[1].id}}],order:{categories:[],goals:{}},receipts:{}}));
  await seed("Personal/Achievements/work.md",serializeFrontmatter({title:"未关联合成成果",date:"2026-12-20",domain:"work",note:"我协作完成2项合成验证。"},""));
  setAiEnabled(db,true);finishVaultSwitch(db,root,{ready:true,error:null},beginVaultSwitch(db));const scope={period:{from:"2026-01-01",to:"2026-12-31"},goals:[],mode:"performance" as const,limit:300,requirements:"",styleRefs:[],history:true};
  const turns:{session:string;prompt:string}[]=[],previews:WritingPreview[]=[],progress:SkillProgress[]=[];let packet:any;
  const mk=(text:string,citations:any[])=>({type:"block",section:"合成成果",text,kind:"contribution",role:"负责",stage:"探索验证",citations});
  const gateway={async *chat(session:string,prompt:string){turns.push({session,prompt});if(turns.length===1)packet=JSON.parse(prompt.slice(prompt.indexOf("\n")+1));const groups=packet.facts.groups;const result=groups.find((g:any)=>g.goal?.title===gs[0].title),routine=groups.find((g:any)=>g.goal?.title===gs[1].title),unlinked=groups.find((g:any)=>g.goalId==="U");const a=result.rows[0],b=routine.rows[0],u=unlinked.rows.find((r:any)=>r[3].includes("2项"));
   const body0={...mk("协作完成2项合成验证。",[{id:u[0],quote:"我协作完成2项合成验证。"}]),role:"协作"};
   const body1=mk("负责完成合成5项验证。",[{id:a[0],quote:"我负责完成合成5项验证。"}]);
   const checks=(n:number)=>Array.from({length:n},(_,index)=>({index,passed:true,reason:"合成核对"}));
   const invalid=[body0,{type:"end",checks:checks(1)}];
   const valid=[body0,body1,{type:"end",checks:checks(2),coverage:[{goalId:unlinked.goalId,status:"covered",blockIndices:[0],sourceIds:[u[0]],reason:""},{goalId:result.goalId,status:"covered",blockIndices:[1],sourceIds:[a[0]],reason:""},{goalId:routine.goalId,status:"no-supported-outcome",blockIndices:[],sourceIds:[b[0]],reason:"仅例行签到，无实质成果，不强写"}]}];
   const text=(turns.length===1?invalid:valid).map(x=>JSON.stringify(x)).join("\n");for(let n=0;n<text.length;n+=5)yield text.slice(n,n+5);}} as unknown as AgentGateway;
  const result=await runWritingSkill({db,store:new VaultStore(root),scope,gateway,signal:new AbortController().signal,onProgress:p=>progress.push(p),onPreview:p=>previews.push(p)});
  expect(result.reviewed).toBe(true);expect(result.goalCoverage).toMatchObject({activeLinked:2,substantiveLinked:1,noSource:1,noSupportedOutcome:1,quantifiedRetainedGroups:2});expect(turns).toHaveLength(2);expect(turns[0].session).toBe(turns[1].session);expect(turns[1].prompt).toContain("all-linked-omitted");expect(turns[1].prompt).not.toContain("我负责完成合成5项验证。");expect(previews.every(p=>!p.content.includes("仅例行签到，无实质成果"))).toBe(true);expect(result.goalLedger?.find(x=>x.status==="no-supported-outcome")?.title).toBe(gs[1].title);
 }finally{vi.unstubAllEnvs();await rm(root,{recursive:true,force:true})}
});
