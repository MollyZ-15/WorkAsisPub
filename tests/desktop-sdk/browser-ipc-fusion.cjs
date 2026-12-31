'use strict';
// Linux acceptance shim: real Chromium, real production Next worker and SDK
// through the desktop virtual-origin bridge. This test-only loopback relay is
// NOT part of Electron, and is never in the shipped package.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('../playwright.cjs');
const {startBridge}=require('../../desktop/electron/bridge.cjs');
const {prepareEnvironment}=require('../../desktop/electron/runtime-env.cjs');
const {ORIGIN}=require('../../desktop/electron/local-origin.cjs');
const {fusionSmoke}=require('../../desktop/electron/fusion-smoke.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-browser-ipc-fixture-'));
const env=prepareEnvironment(root,process.execPath);
delete env.WORKASIS_DEEPSEEK_API_KEY;
for(const n of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy'])delete env[n];
env.WORKASIS_SDK_SELFTEST='1';
const bridge=startBridge({nodePath:process.execPath,workerPath:path.resolve('desktop/electron/worker.cjs'),appDir:process.cwd(),env});
let localOrigin, browser;
const server=http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!==new URL(localOrigin).host || (req.headers.origin&&req.headers.origin!==localOrigin)){res.writeHead(403).end();return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined&&!['host','connection','transfer-encoding','content-length'].includes(k))headers.set(k,Array.isArray(v)?v.join(','):v);
  // Replicate observed native Electron behavior. Chromium's actual loopback
  // Origin was already validated above. Pass this separately as the trusted
  // initiator; deliberately omit HTTP Origin on same-origin mutations.
  const initiatorOrigin=headers.get('origin')===localOrigin?ORIGIN:undefined;
  if(initiatorOrigin===ORIGIN)headers.delete('origin');
  if(headers.get('referer')?.startsWith(localOrigin))headers.set('referer',ORIGIN+headers.get('referer').slice(localOrigin.length));
  const request=new Request(ORIGIN+req.url,{method:req.method,headers,...(chunks.length&&!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
  const response=await bridge.request(request,{initiatorOrigin});
  const rh=Object.fromEntries(response.headers);
  if(typeof rh.location==='string'&&rh.location.startsWith(ORIGIN))rh.location=localOrigin+rh.location.slice(ORIGIN.length);
  delete rh['content-length'];delete rh['content-encoding'];
  res.writeHead(response.status,rh);
  if(!response.body){res.end();return;}
  const reader=response.body.getReader();
  res.once('close',()=>void reader.cancel().catch(()=>{}));
  for(;;){const {done,value}=await reader.read();if(done)break;if(!res.write(Buffer.from(value)))await new Promise(r=>res.once('drain',r));}
  res.end();
 }catch(e){if(!res.headersSent)res.writeHead(500);if(!res.destroyed)res.end('synthetic acceptance relay error');}
});
(async()=>{
 try{
  await bridge.ready;
  await new Promise(r=>server.listen(0,'127.0.0.1',r));localOrigin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']}:{})});
  const apiDirect=async(url,method='GET',body,expected=200)=>{
   const r=await bridge.request(new Request(ORIGIN+url,{method,headers:{origin:ORIGIN,'content-type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})}));
   assert.equal(r.status,expected,url);return r.json();
  };
  // Mirror the packaged UI state, including a non-default data directory,
  // prior review and switching away/back. A fresh-only acceptance can miss
  // stale scope/session bugs in the real desktop upgrade path.
  const customVault=path.join(root,'工作 笔记');
  fs.mkdirSync(customVault);
  fs.writeFileSync(path.join(customVault,'AGENTS.md'),'# 用户自定义规则\n不要覆盖此文件。\n');
  await apiDirect('/api/settings/vault','PUT',{path:customVault,obsidianLocalPath:customVault});
  await apiDirect('/api/settings/ai','POST',{sdkAction:'configure',key:'sk-fixture-not-real',model:'deepseek-flash',remember:false});
  await apiDirect('/api/ai/health','POST');await apiDirect('/api/settings/ai','POST',{enabled:true});
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  page.on('pageerror',e=>console.error('Chromium error:',e.message.slice(0,240)));
  const win={loadURL:url=>page.goto(localOrigin+url.slice(ORIGIN.length)),webContents:{executeJavaScript:expr=>page.evaluate(expr)}};
  async function waitFor(win,expr,message,timeout=30000){
   try{await page.waitForFunction(expr,{},{timeout});}catch{throw Error(message);}
  }
  const api=async(url,method='GET',data,expected=200)=>{
   const r=await page.evaluate(async({url,method,data})=>{
    const r=await fetch(url,{method,headers:{'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});return {status:r.status,body:await r.json()};
   },{url,method,data});assert.equal(r.status,expected,url);return r.body;
  };
  await win.loadURL(ORIGIN+'/work');
  await api('/api/notes','POST',{date:'2026-12-10',text:'fixture-work-history'});
  await api('/api/notes','POST',{date:'2026-11-10',text:'OUTSIDE_PERIOD_DECOY'});
  await api('/api/review/template','PUT',{kind:'month',domain:'life',content:'# 月复盘\n{{ai:READ_FIXTURE_HISTORY}}\n{{ai:FOLLOWUP_FIXTURE}}'});
  const review=await page.evaluate(async()=>{const r=await fetch('/api/review/generate',{method:'POST',headers:{'content-type':'application/json',accept:'text/event-stream','x-workasis-stream':'1'},body:JSON.stringify({id:'2026-12',domain:'life'})});return {status:r.status,body:await r.text()}});
  assert.equal(review.status,200);assert.ok(review.body.includes('"type":"terminal","status":"success"'));assert.match(review.body,/verified history/);assert.match(review.body,/follow-up retained history/);
  const secondVault=path.join(root,'隔离数据目录');fs.mkdirSync(secondVault);
  await api('/api/settings/vault','PUT',{path:secondVault});
  await api('/api/settings/vault','PUT',{path:customVault});
  await fusionSmoke({win,waitFor,api});
  assert.equal((await apiDirect('/api/settings/ai')).enabled,true);
  console.log('PASS actual Chromium click -> production IPC bridge -> real pinned DSH SDK synthetic provider -> ordinary preview -> archive.');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));await bridge.stop();fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
