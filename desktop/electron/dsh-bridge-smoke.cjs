'use strict';
// Actual pinned upstream DSH runtime and Next production app over desktop IPC.
// No real model key, external model calls, or real user data.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {startBridge}=require('./bridge.cjs');
const {prepareEnvironment}=require('./runtime-env.cjs');
const {ORIGIN}=require('./local-origin.cjs');
async function main(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'WorkAsis DSH 测试 '));
  const appDir=path.resolve(__dirname,'../..');
  const env=prepareEnvironment(root,process.execPath);
  const bridge=startBridge({nodePath:process.execPath,workerPath:path.join(__dirname,'worker.cjs'),appDir,env,log:b=>console.log(String(b))});
  async function api(endpoint,method='GET',body,expected=200) {
    const r=await bridge.request(new Request(ORIGIN+endpoint,{method,headers:{'content-type':'application/json',origin:ORIGIN},...(body===undefined?{}:{body:JSON.stringify(body)})}));
    const raw=await r.text();
    assert.equal(r.status,expected,raw.slice(0,300));
    return JSON.parse(raw);
  }
  try {
    await bridge.ready;
    const off=await api('/api/ai/config'); assert.deepEqual(off.runtime,{status:'off'});
    await api('/api/settings/ai','POST',{enabled:true});
    const config=await api('/api/ai/config'); console.log('DSH config state:',config.runtime?.status,config.aiSetup?.ready);
    assert.equal(config.runtime?.status,'ready',JSON.stringify(config.runtime));
    assert.equal(config.aiSetup?.ready,true);
    assert.equal(config.proxyOrigin,ORIGIN+'/dsh/');
    const page=await bridge.request(new Request(config.proxyOrigin));
    const html=await page.text();
    assert.equal(page.status,200,html.slice(0,300));
    assert.ok(html.includes('__DSH_BOOT__')&&html.includes('/dsh/workasis-prefix.js'));
    const rpc=async(method,request)=>{
      const reply=await api('/dsh/api/'+method,'POST',{type:'client-request',rpcId:randomUUID(),method,payload:{args:method==='session/list'?{_request:request}:{request}}});
      assert.equal(reply.result?.ok,true,JSON.stringify(reply.result?.error));
      return reply.result.value;
    };
    const workspace=await rpc('workspace/create',{path:config.aiSetup.root});
    const created=await rpc('session/create',{workspaceId:workspace.workspace.workspaceId});
    assert.ok(created.sessionId);
    await rpc('session/rename',{sessionId:created.sessionId,title:'桌面 DSH 测试'});
    const listing=await rpc('session/list',{});
    assert.ok(listing.items.some(s=>s.sessionId===created.sessionId));
    const carrier=await api('/dsh/workasis-stream','POST',{},201);
    assert.match(carrier.id,/^[a-f0-9]{48}$/);
    const unauthorized=await fetch('http://127.0.0.1:'+env.DSH_PROXY_PORT+'/dsh/');
    assert.equal(unauthorized.status,401);
    console.log('PASS: real desktop DSH startup, authenticated operator page, session CRUD, HTTP stream and direct local auth gate');
  } finally {
    await bridge.stop();
    const file=path.join(root,'data','dsh','local.log');
    if(fs.existsSync(file)) console.log(fs.readFileSync(file,'utf8').split('\n').slice(-35).join('\n').replace(/([?&]token=)[A-Za-z0-9_-]+/g,'$1<redacted>'));
    // Test fixture retained briefly for diagnosis; no user data.
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
