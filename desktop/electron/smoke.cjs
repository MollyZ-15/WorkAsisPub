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
  const api = async (url, method='GET', data) => {
    const code = `(async()=>{const r=await fetch(${JSON.stringify(url)},${JSON.stringify({method,headers:{'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})})});return {status:r.status,body:await r.json()}})()`;
    const result = await win.webContents.executeJavaScript(code);
    assert.equal(result.status,200,JSON.stringify(result));
    return result.body;
  };
  assert.equal((await api('/api/settings/ai')).enabled,false);
  assert.equal((await api('/api/settings/vault')).absolutePath,path.join(dataRoot,'vault'));
  await api('/api/settings/vault','PUT',{path:customVault,obsidianLocalPath:customVault});
  assert.equal((await api('/api/vault-name')).name,'工作 笔记');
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
  await stopBackend();
  const receipt = 'PASS: Electron Chromium UI, bad-proxy session, RSC navigation, task CRUD, custom vault, SQLite profile, restart persistence, zero TCP listeners';
  fs.writeFileSync(path.join(dataRoot,'smoke-receipt.txt'),receipt);
  console.log(receipt);
}
module.exports = { smoke };
