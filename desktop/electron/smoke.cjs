'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ORIGIN } = require('./local-origin.cjs');
const { randomUUID } = require('node:crypto');

async function waitFor(win, expression, message, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await win.webContents.executeJavaScript(expression)) return;
    await new Promise(r=>setTimeout(r,250));
  }
  throw new Error(message);
}
async function smoke({ win, dataRoot, startBackend, stopBackend, backend }) {
  const name = '桌面 IPC 用户';
  const customVault = path.join(dataRoot,'工作 笔记');
  fs.mkdirSync(customVault);
  await win.loadURL(ORIGIN + '/work');
  assert.equal(win.webContents.getURL(), ORIGIN + '/work');
  await waitFor(win, 'document.body.innerText.includes("任务书")', 'Work UI did not render');
  assert.equal(await win.webContents.executeJavaScript('typeof require'), 'undefined');
  assert.equal(await win.webContents.executeJavaScript('typeof process'), 'undefined');
  // Actual Chromium fetch requests, not a Node-only smoke test.
  const api = async (url, method='GET', data, expected=200) => {
    const code = `(async()=>{const r=await fetch(${JSON.stringify(url)},${JSON.stringify({method,headers:{'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})})});return {status:r.status,body:await r.json()}})()`;
    const result = await win.webContents.executeJavaScript(code);
    assert.equal(result.status,expected,JSON.stringify(result));
    return result.body;
  };
  assert.equal((await api('/api/settings/ai')).enabled,false);
  assert.equal((await api('/api/settings/vault')).absolutePath,path.join(dataRoot,'vault'));
  await api('/api/settings/vault','PUT',{path:customVault,obsidianLocalPath:customVault});
  assert.equal((await api('/api/vault-name')).name,'工作 笔记');
  assert.equal((await api('/api/settings/vault/obsidian','POST')).status,'registration_required');
  await api('/api/settings/profile','PUT',{name});
  const t = await api('/api/taskbook?domain=work');
  const id = randomUUID();
  await api('/api/taskbook?domain=work','POST',{operationId:randomUUID(),expectedEtag:t.etag,command:{kind:'create',plan:{id,goal:null,parentId:null,title:'IPC 持久化任务',notes:'离线测试',schedule:{precision:'none'},state:'todo',origin:'quick'}}});
  assert.ok((await api('/api/taskbook?domain=work')).document.plans.some(p=>p.id===id));
  // App Router client navigation must load RSC assets over the same virtual route.
  await waitFor(win, 'Boolean([...document.querySelectorAll("a")].find(a=>a.getAttribute("href")==="/work/taskbook"))', 'Taskbook link absent');
  await win.webContents.executeJavaScript('[...document.querySelectorAll("a")].find(a=>a.getAttribute("href")==="/work/taskbook").click()');
  await waitFor(win, 'location.pathname === "/work/taskbook" && document.body.innerText.includes("任务书")', 'Client-side navigation failed');
  const external = await win.webContents.executeJavaScript('fetch("https://external.invalid/").then(()=>false,()=>true)');
  assert.equal(external,true,'External renderer requests must be denied');
  if (process.platform === 'win32') {
    const pids = new Set([process.pid,backend().pid,...require('electron').app.getAppMetrics().map(p=>p.pid)]);
    const code = `$pids=@(${[...pids].join(',')}); @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess }).Count`;
    const count = Number(execFileSync('powershell.exe',['-NoProfile','-Command',code],{encoding:'utf8',windowsHide:true}).trim());
    assert.equal(count,0,'WorkAsis processes must not listen on TCP ports');
  }
  await stopBackend();
  await startBackend();
  await win.loadURL(ORIGIN + '/work/taskbook');
  assert.equal((await api('/api/settings/profile')).name,name);
  assert.equal((await api('/api/settings/vault')).absolutePath,customVault);
  assert.ok((await api('/api/taskbook?domain=work')).document.plans.some(p=>p.id===id));
  assert.ok(fs.existsSync(path.join(dataRoot,'data','app.db')));
  // User explicitly opens AI. No model credential or network call is used.
  await api('/api/settings/ai','POST',{enabled:true});
  const config = await api('/api/ai/config');
  assert.equal(config.runtime?.status,'ready',JSON.stringify(config.runtime));
  assert.equal(config.aiSetup?.ready,true);
  assert.equal(config.proxyOrigin,ORIGIN+'/dsh/');
  // Seed a real native session in this synthetic vault and then mount the
  // existing DSH panel via its normal desktop UI entry.
  const rpc = async (method,request) => {
    const reply=await api('/dsh/api/'+method,'POST',{type:'client-request',rpcId:randomUUID(),method,payload:{args:method==='session/list'?{_request:request}:{request}}});
    assert.equal(reply.result?.ok,true,JSON.stringify(reply.result?.error));
    return reply.result.value;
  };
  const workspace=await rpc('workspace/create',{path:customVault});
  const created=await rpc('session/create',{workspaceId:workspace.workspace.workspaceId});
  assert.ok(created.sessionId);
  await rpc('session/rename',{sessionId:created.sessionId,title:'桌面 DSH 验收会话'});
  assert.ok((await rpc('session/list',{})).items.some(s=>s.sessionId===created.sessionId));
  await win.loadURL(ORIGIN+'/work');
  await waitFor(win,`Boolean(document.querySelector('button[aria-label="打开 AI"]'))`,'The AI button did not appear');
  await win.webContents.executeJavaScript(`document.querySelector('button[aria-label="打开 AI"]').click()`);
  await waitFor(win,`(()=>{const f=document.querySelector('iframe[title="WorkAsis AI(dsh 官方界面)"]');return !!f?.contentDocument?.querySelector('#root > *')})()`,'Native DSH UI did not render',60000);
  const frameState = await win.webContents.executeJavaScript(`(()=>{const f=document.querySelector('iframe[title="WorkAsis AI(dsh 官方界面)"]');return {url:f.contentWindow.location.href,text:f.contentDocument.body.innerText.slice(0,500)}})()`);
  assert.ok(frameState.url.startsWith(ORIGIN+'/dsh/'));
  assert.ok(frameState.text.trim(),'DSH iframe contains no visible text');
  // Actual renderer fetch of the HTTP stream transport, with session proxy still poisoned.
  const channel=await api('/dsh/workasis-stream','POST',{},201);
  assert.match(channel.id,/^[a-f0-9]{48}$/);
  // Only loopback listeners (core was already verified zero before AI enabled).
  const fp=JSON.parse(fs.readFileSync(path.join(dataRoot,'data','dsh','runtime.json'),'utf8'));
  if(process.platform==='win32'){
    const ps=`$pids=@(${backend().pid},${fp.pid}); $children=@(Get-CimInstance Win32_Process | Where-Object { $pids -contains $_.ParentProcessId } | ForEach-Object ProcessId); $pids+= $children; @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess -and $_.LocalAddress -notin @('127.0.0.1','::1') }).Count`;
    assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true}).trim()),0,'DSH exposed a non-loopback listener');
  }
  await stopBackend();
  // The supervisor has the actual child PID and must not leave it running.
  const exitDeadline=Date.now()+30000;
  let alive=true;
  while(alive && Date.now()<exitDeadline){
    try { process.kill(fp.pid,0); } catch(error) { if(error.code==='ESRCH') alive=false; else throw error; }
    if(alive) await new Promise(r=>setTimeout(r,250));
  }
  assert.equal(alive,false,'DSH runtime leaked after desktop exit');
  console.log('PASS: actual DSH UI and session CRUD via poisoned-proxy Electron IPC, HTTP carrier, loopback-only and exit cleanup');
  const receipt = 'PASS: Electron Chromium UI, bad-proxy session, RSC navigation, task CRUD, custom vault, SQLite profile, restart persistence, zero TCP listeners before AI; actual DSH UI/session CRUD, HTTP carrier, loopback-only, exit cleanup; Obsidian first-run detection';
  fs.writeFileSync(path.join(dataRoot,'smoke-receipt.txt'),receipt);
  console.log(receipt);
}
module.exports = { smoke };
