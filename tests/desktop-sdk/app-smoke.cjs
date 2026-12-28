'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {startBridge}=require('../../desktop/electron/bridge.cjs');
const {prepareEnvironment}=require('../../desktop/electron/runtime-env.cjs');
const {ORIGIN}=require('../../desktop/electron/local-origin.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-sdk-app-'));
const env=prepareEnvironment(root,process.execPath);
env.WORKASIS_SDK_SELFTEST='1';
for(const n of ['WORKASIS_DEEPSEEK_API_KEY','HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete env[n];
const {createCredentialStorage}=require('../../desktop/electron/credential-storage.cjs');
const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const fakeKey=randomBytes(32);
const fakeOs={isEncryptionAvailable:()=>true,encryptString(value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',fakeKey,iv);
  return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]);
},decryptString(buf){
  const dec=createDecipheriv('aes-256-gcm',fakeKey,buf.subarray(0,12));dec.setAuthTag(buf.subarray(-16));
  return Buffer.concat([dec.update(buf.subarray(12,-16)),dec.final()]).toString('utf8');
}};
const credentialStorage=createCredentialStorage({safeStorage:fakeOs,dataRoot:root,platform:'win32'});
const createBridge=()=>startBridge({nodePath:process.execPath,workerPath:path.resolve('desktop/electron/worker.cjs'),appDir:process.cwd(),env,credentialStorage});
let bridge=createBridge();
async function req(url,method='GET',body, accept, expected=200) {
 const res=await bridge.request(new Request(ORIGIN+url,{method,headers:{'content-type':'application/json',...(accept?{accept}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 const text=await res.text();assert.equal(res.status,expected,text);return text;
}
const json=async (...args)=>JSON.parse(await req(...args));
(async()=>{
 try{
  await bridge.ready;
  const init=await json('/api/settings/ai');assert.equal(init.enabled,false);assert.equal(init.desktopSdk.remembered,false);
  assert.ok(!fs.existsSync(path.join(root,'desktop-sdk.credentials.enc')));
  assert.equal(await req('/api/encouragement'),'');
  const missing=await json('/api/settings/ai','POST',{sdkAction:'configure',key:'   ',model:'deepseek-flash'},undefined,400);
  assert.match(missing.error,/非空 API Key/);
  assert.equal((await json('/api/ai/health','GET',undefined,undefined,405)).ok,false);
  assert.equal((await json('/api/ai/health','POST',undefined,undefined,400)).ok,false);
  await json('/api/settings/ai','POST',{sdkAction:'configure',key:'sk-fixture-failure',model:'deepseek-flash',remember:false});
  assert.equal((await json('/api/ai/health','POST',undefined,undefined,503)).ok,false);
  assert.equal((await json('/api/settings/ai')).desktopSdk.connectionVerified,false);
  assert.equal((await json('/api/settings/ai')).enabled,false);
  assert.match((await json('/api/settings/ai','POST',{enabled:true},undefined,400)).error,/连接测试/);
  await json('/api/settings/ai','POST',{sdkAction:'configure',key:'sk-fixture-not-real',model:'deepseek-flash',remember:true});
  assert.equal((await json('/api/ai/health','POST',{prompt:'OUTSIDE_PERIOD_DECOY'},undefined,200)).ok,true);
  const tested=await json('/api/settings/ai');
  assert.equal(tested.enabled,false);assert.equal(tested.desktopSdk.connectionVerified,true);
  assert.equal(await req('/api/encouragement'),'');
  // Misconfigured blank key must not silently clear the saved credential.
  await json('/api/settings/ai','POST',{sdkAction:'configure',key:'',model:'deepseek-flash'},undefined,400);
  assert.equal((await json('/api/settings/ai')).desktopSdk.configured,true);
  console.log('PASS desktop AI setup: explicit fixed canary with AI off, failure, gating, blank key rejection');

  assert.ok(!fs.readFileSync(path.join(root,'desktop-sdk.credentials.enc')).includes('sk-fixture-not-real'));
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
  await bridge.stop();bridge=createBridge();await bridge.ready;
  const restored=await json('/api/settings/ai');assert.equal(restored.enabled,false);assert.equal(restored.desktopSdk.configured,true);assert.equal(restored.desktopSdk.remembered,true);
  await json('/api/settings/ai','POST',{sdkAction:'clear'});
  assert.ok(!fs.existsSync(path.join(root,'desktop-sdk.credentials.enc')));
  assert.equal((await json('/api/settings/ai')).desktopSdk.configured,false);
  console.log('PASS credential storage IPC: explicit encrypted opt-in, backend restart recovery, clear and default-disabled');
  console.log('PASS real Next IPC API: opt-in, daily encouragement cache, exact period MCP review, retained context, saved draft, cross-domain/vault isolation');
 }finally{await bridge.stop();fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
