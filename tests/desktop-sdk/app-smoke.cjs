'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {startBridge}=require('../../desktop/electron/bridge.cjs');
const {prepareEnvironment}=require('../../desktop/electron/runtime-env.cjs');
const {ORIGIN}=require('../../desktop/electron/local-origin.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-sdk-app-'));
const env=prepareEnvironment(root,process.execPath);
env.WORKASIS_SDK_SELFTEST='1';
for(const n of ['WORKASIS_DEEPSEEK_API_KEY','HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete env[n];
const bridge=startBridge({nodePath:process.execPath,workerPath:path.resolve('desktop/electron/worker.cjs'),appDir:process.cwd(),env});
async function req(url,method='GET',body, accept) {
 const res=await bridge.request(new Request(ORIGIN+url,{method,headers:{'content-type':'application/json',...(accept?{accept}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 const text=await res.text();assert.equal(res.status,200,text);return text;
}
const json=async (...args)=>JSON.parse(await req(...args));
(async()=>{
 try{
  await bridge.ready;
  assert.equal((await json('/api/settings/ai')).enabled,false);
  assert.equal(await req('/api/encouragement'),'');
  await json('/api/settings/ai','POST',{sdkConfiguration:true,key:'sk-fixture-not-real',model:'deepseek-flash'});
  await json('/api/settings/ai','POST',{enabled:true});
  assert.equal(await req('/api/encouragement'),'fixture reply');
  assert.equal(await req('/api/encouragement'),'fixture reply');
  await json('/api/notes','POST',{date:'2026-12-10',text:'fixture-work-history'});
  await json('/api/notes','POST',{date:'2026-11-10',text:'OUTSIDE_PERIOD_DECOY'});
  await json('/api/review/template','PUT',{kind:'month',domain:'life',content:'# 月复盘\n{{ai:READ_FIXTURE_HISTORY}}\n{{ai:FOLLOWUP_FIXTURE}}'});
  const generated=await req('/api/review/generate','POST',{id:'2026-12',domain:'life'},'text/event-stream');
  assert.ok(generated.includes('event: done'),generated);
  const saved=(await json('/api/review?id=2026-12&domain=life')).draft;
  assert.ok(saved.includes('verified history')&&saved.includes('follow-up retained history'),saved);
  assert.equal((await json('/api/review?id=2026-12&domain=work')).draft,null);
  const second=path.join(root,'other-vault');fs.mkdirSync(second);
  await json('/api/settings/vault','PUT',{path:second});
  assert.equal((await json('/api/review?id=2026-12&domain=life')).draft,null);
  await json('/api/settings/vault','PUT',{path:path.join(root,'vault')});
  assert.equal((await json('/api/review?id=2026-12&domain=life')).draft,saved);
  await json('/api/settings/ai','POST',{enabled:false});
  assert.equal(await req('/api/encouragement'),'');
  console.log('PASS real Next IPC API: opt-in, daily encouragement cache, exact period MCP review, retained context, saved draft, cross-domain/vault isolation');
 }finally{await bridge.stop();fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
