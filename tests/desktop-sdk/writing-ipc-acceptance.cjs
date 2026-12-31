'use strict';
// Synthetic fixture-only acceptance via the actual production IPC worker.
// Real provider is opt-in by supplying a dedicated key through the environment;
// never print the key, prompts, or provider error bodies.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const appDir=path.resolve(process.argv[2]||process.cwd());
const {startBridge}=require(path.join(appDir,'desktop/electron/bridge.cjs'));
const {prepareEnvironment}=require(path.join(appDir,'desktop/electron/runtime-env.cjs'));
const {ORIGIN}=require(path.join(appDir,'desktop/electron/local-origin.cjs'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-fusion-fixture-'));
const env=prepareEnvironment(root,process.execPath);
const real=process.env.WORKASIS_FUSION_REAL_MODEL==='1';
const key=real?process.env.WORKASIS_DEEPSEEK_API_KEY:'sk-fixture-not-real';
if(!key)throw Error('Dedicated opted-in model key required');
delete env.WORKASIS_DEEPSEEK_API_KEY;
for(const n of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy'])if(!real)delete env[n];
if(!real)env.WORKASIS_SDK_SELFTEST='1';
const vault=path.join(root,'vault');
const fixtures = {
  'Work/taskbook.json': JSON.stringify({version:1,plans:[],order:{categories:[],goals:{}},receipts:{}}),
  'Personal/Achievements/customer.md':'---\ntitle: 合成客户验收\ndate: 2026-12-20\ntype: manual\ndomain: work\nnote: 本人负责客户验收，耗时缩短至40秒\n---\n',
  'Personal/Achievements/throughput.md':'---\ntitle: 合成吞吐验证\ndate: 2026-12-21\ntype: manual\ndomain: work\nnote: 本人负责验证，吞吐量提升3倍\n---\n',
  'Personal/Achievements/life.md':'---\ntitle: 私密生活合成记录\ndate: 2026-12-22\ntype: manual\ndomain: life\nnote: LIFE_DECOY_DO_NOT_SEND\n---\n',
  'Personal/Achievements/old.md':'---\ntitle: 往年合成记录\ndate: 2025-12-22\ntype: manual\ndomain: work\nnote: OLD_DECOY_DO_NOT_SEND\n---\n',
  'Work/绩效/2025.md':'# 上年格式\n\n去年已完成合成项目；99% 是往年数据，不得归入本期。\n',
  'workasis/prompts/performance-self-review.md':'# 用户自定义旧版绩效模板\nCUSTOM_LEGACY_PROMPT_KEEP\n客户价值优先，工作事实与来源一致。\n',
};
for(const [rel,body] of Object.entries(fixtures)){const f=path.join(vault,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body);}
const bridge=startBridge({nodePath:process.execPath,workerPath:path.join(appDir,'desktop/electron/worker.cjs'),appDir,env,log:()=>{}});
const endpoint='/api/work/performance',period={from:'2026-01-01',to:'2026-12-31'};
const makeReq=(url,method='GET',body,accept='application/json',hasOrigin=true)=>new Request(ORIGIN+url,{method,headers:{...(hasOrigin?{origin:ORIGIN}:{}),'content-type':'application/json',accept},...(body!==undefined?{body:JSON.stringify(body)}:{})});
async function json(url,method='GET',body,expected=200){
 const r=await bridge.request(makeReq(url,method,body,'application/json',false),{initiatorOrigin:ORIGIN});assert.equal(r.status,expected,method+' '+url+' status');return r.json();
}
async function collect(mode){
 const begin=Date.now(),response=await bridge.request(makeReq(endpoint,'POST',{action:'auto',mode,period,goals:[],limit:mode==='performance'?1500:300,requirements:'',styleRefs:[],history:true},'text/event-stream',false),{initiatorOrigin:ORIGIN});
 assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/event-stream/);
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',terminal=null,first=null,count=0,progress=0,lastText='';
 for(;;){
  const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let n;
  while((n=buffer.indexOf('\n\n'))>=0){
   const frame=buffer.slice(0,n);buffer=buffer.slice(n+2);if(!frame.startsWith('data: '))continue;
   const evt=JSON.parse(frame.slice(6));
   if(evt.type==='text_replace'){
    assert.equal(evt.verified,false);assert.equal(typeof evt.text,'string');
    assert.doesNotMatch(evt.text,/\{"type":"block"|LIFE_DECOY_DO_NOT_SEND|OLD_DECOY_DO_NOT_SEND/);
    if(evt.text.trim()){first??=Date.now();count++;lastText=evt.text;}
   }
   if(evt.type==='progress')progress++;
   if(evt.type==='terminal'){terminal=evt;break;}
  }
  if(terminal)break;
 }
 await reader.cancel().catch(()=>{});
 assert.equal(terminal?.status,'success',mode+' did not return verified terminal');
 assert.equal(terminal.result.reviewed,true);assert(first!==null&&count>0,mode+' no ordinary-text preview');
 assert(progress>0);assert(terminal.result.coverage.processed===terminal.result.coverage.total);
 assert.doesNotMatch(terminal.result.content,/LIFE_DECOY_DO_NOT_SEND|OLD_DECOY_DO_NOT_SEND|99%/);
 assert.match(terminal.result.content,/40秒|40 秒/);
 if(mode==='performance')assert.match(terminal.result.content,/3倍|3 倍/);
 const now=Date.now();if(!real)assert(now-first>=200,'ordinary preview must arrive appreciably before terminal');
 console.log(JSON.stringify({mode,synthetic:!real,elapsedMs:now-begin,firstPreviewMs:first-begin,previewCount:count,progressEvents:progress,previewChars:lastText.length,covered:terminal.result.coverage.processed,total:terminal.result.coverage.total}));
 return terminal.result;
}
(async()=>{
 try{
  await bridge.ready;
  // Replay the native Windows receipt: HTTP Origin missing, Chromium initiator local.
  // Missing/forged/untrusted metadata must still fail before AI or writes.
  const writeProbe=()=>makeReq(endpoint,'POST',{action:'auto',mode:'performance',period,goals:[],limit:1500,requirements:'',styleRefs:[],history:true},'text/event-stream',false);
  const denied=await bridge.request(writeProbe());assert.equal(denied.status,403);
  await assert.rejects(bridge.request(writeProbe(),{initiatorOrigin:'https://evil.test'}),/Cross-origin/);
  const forged=makeReq(endpoint,'POST',{action:'auto',mode:'performance',period,goals:[],limit:1500,requirements:'',styleRefs:[],history:true},'text/event-stream',false);
  forged.headers.set('x-initiator-origin',ORIGIN);assert.equal((await bridge.request(forged)).status,403);
  const before=await json('/api/settings/ai');assert.equal(before.enabled,false);
  // Unchanged legacy user prompt, same local directory. Verify before generation.
  const prompt=await json(endpoint+'?prompt=performance');assert.match(prompt.content,/CUSTOM_LEGACY_PROMPT_KEEP/);
  const initial=await json(endpoint+'?history=1');
  const summary=await json(endpoint+'?from='+period.from+'&to='+period.to+'&summary=1');assert(summary.total>=2);
  const catalogue=await json(endpoint+'?from='+period.from+'&to='+period.to);
  assert.match(JSON.stringify(catalogue),/合成客户验收/);assert.doesNotMatch(JSON.stringify(catalogue),/LIFE_DECOY_DO_NOT_SEND|OLD_DECOY_DO_NOT_SEND/);
  await json('/api/settings/ai','POST',{sdkAction:'configure',key,model:process.env.WORKASIS_FUSION_TEST_MODEL||'deepseek-flash',remember:false});
  await json('/api/ai/health','POST');await json('/api/settings/ai','POST',{enabled:true});
  for(const mode of ['performance','award']){
   const result=await collect(mode);
   const archive=await json(endpoint+'?history=1');assert.equal(archive.documents.length,initial.documents.length+(mode==='award'?1:0),'generation wrote archive prematurely');
   await json(endpoint,'POST',{action:'saveDocument',mode,period,title:'合成未核验',content:result.content,generated:true},422);
   const saved=await json(endpoint,'POST',{action:'saveDocument',mode,period,title:'合成验收',content:result.content,generated:true,jobId:result.jobId});
   assert(saved.rel.startsWith(mode==='performance'?'Work/绩效/':'Work/各种获奖/'));
   assert.equal((await json(endpoint+'?document='+encodeURIComponent(saved.rel))).content,result.content);
  }
  for(const [rel,body] of Object.entries(fixtures))assert.equal(fs.readFileSync(path.join(vault,rel),'utf8'),body,rel+' unexpectedly changed');
  await json('/api/settings/ai','POST',{enabled:false});
  console.log('PASS actual production IPC bridge; evidence, live preview, verified save and readback; old files preserved; no real user data.');
 }finally{await bridge.stop();fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error('Acceptance failed:',e.message);process.exitCode=1});
