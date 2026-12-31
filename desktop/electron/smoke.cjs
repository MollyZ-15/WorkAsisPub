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
  // Wait for the real hydrated tab handler, not merely the server-rendered DOM.
  const settingsTab=async name=> {
    const sel=JSON.stringify('[data-settings-tab="'+name+'"]');
    await waitFor(win,`(()=>{const tab=document.querySelector(${sel});if(!tab)return false;if(tab.getAttribute("aria-selected")==="true")return true;tab.click();return false})()`,'Tab did not become selected: '+name);
  };
  const action=async name=> {
    const selector=JSON.stringify('[data-ai-action="'+name+'"]');
    await waitFor(win,`Boolean(document.querySelector(${selector}) && !document.querySelector(${selector}).matches(':disabled'))`, 'AI action unavailable: '+name);
    await win.webContents.executeJavaScript(`document.querySelector(${selector}).click()`);
  };
  const feedback=async text=>waitFor(win,`document.querySelector('[data-ai-feedback]')?.textContent.includes(${JSON.stringify(text)})`,'Missing AI action feedback: '+text,45000);
  const enterKey=async key=>{
    await waitFor(win,`Boolean(document.querySelector('[data-ai-input="key"]'))`,'AI credential field missing');
    await win.webContents.executeJavaScript(`document.querySelector('[data-ai-input="key"]').focus()`);
    await win.webContents.insertText(key);
    await waitFor(win,`document.querySelector('[data-ai-input="key"]').value===${JSON.stringify(key)}`,'AI input did not update');
  };
  const name = '桌面 IPC 用户';
  const customVault = path.join(dataRoot,'工作 笔记');
  fs.mkdirSync(customVault);
  const customizedAgents='# 用户自定义规则\n不要覆盖此文件。\n';
  fs.writeFileSync(path.join(customVault,'AGENTS.md'),customizedAgents);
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
  const sdkState=await api('/api/settings/ai');
  assert.equal(sdkState.enabled,false);
  assert.equal(sdkState.desktopSdk.configured,false);
  assert.equal(sdkState.desktopSdk.remembered,false);
  if(process.platform==='win32') assert.equal(sdkState.desktopSdk.secureStorage,true,'Windows DPAPI unavailable');
  const secretFile=path.join(dataRoot,'desktop-sdk.credentials.enc');
  assert.ok(!fs.existsSync(secretFile));
  await win.loadURL(ORIGIN+'/work/settings');
  await require('./settings-smoke.cjs').settingsSmoke({win,dataRoot,waitFor});
  await settingsTab('ai');
  await waitFor(win,'document.body.innerText.includes("桌面 AI（DSH SDK）")','SDK configuration card absent');
  assert.equal(await win.webContents.executeJavaScript('Boolean(document.querySelector("iframe"))'),false);
  for(const name of ['configure','clear','test','enable']) {
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[data-ai-action="${name}"]')?.matches(':disabled')`),true,`Expected unconfigured action disabled: ${name}`);
  }
  assert.equal((await api('/api/settings/ai','POST',{sdkAction:'configure',key:'',model:'deepseek-flash'},400)).error,'请输入非空 API Key，并选择模型');
  assert.equal((await api('/api/ai/health','GET',undefined,405)).ok,false);
  assert.equal((await api('/api/ai/health','POST',undefined,400)).ok,false);

  // New-install templates must be visible even with AI disabled. Use actual
  // Chromium controls, then verify the file and the confirmed reset readback.
  const templateRoot = path.join(dataRoot,'vault');
  const templates=await api('/api/settings/templates');
  assert.equal(templates.items.length,20);
  assert.ok(templates.items.every(item=>item.exists&&fs.existsSync(path.join(templateRoot,item.rel))));
  assert.ok(fs.readFileSync(path.join(templateRoot,'AGENTS.md'),'utf8').includes('# WorkAsis 数据仓库规则'));
  for(const dir of ['绩效','各种获奖']) assert.ok(fs.statSync(path.join(templateRoot,'Work',dir)).isDirectory());
  await waitFor(win,'document.querySelector("#template-choice")?.value==="system-encouragement"','Default template not visible');
  const item=templates.items.find(x=>x.id==='system-encouragement');
  const fixtureText='桌面模板编辑验收：仅本地合成文本';
  await win.webContents.executeJavaScript('document.querySelector("#template-text").select()');
  await win.webContents.insertText(fixtureText);
  await waitFor(win,`document.querySelector("#template-text")?.value===${JSON.stringify(fixtureText)}`,'Template edit failed');
  const clickTemplateButton=async label=>{
    const button=`[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`;
    await waitFor(win,`Boolean(${button})`,'Template button missing: '+label);
    await win.webContents.executeJavaScript(`${button}.click()`);
  };
  await clickTemplateButton('保存模板');
  await waitFor(win,'document.body.innerText.includes("已保存到当前本地数据目录")','Template save feedback missing');
  assert.equal(fs.readFileSync(path.join(templateRoot,item.rel),'utf8'),fixtureText);
  await clickTemplateButton('恢复默认');
  assert.equal(fs.readFileSync(path.join(templateRoot,item.rel),'utf8'),fixtureText);
  await clickTemplateButton('确认恢复');
  await waitFor(win,'document.body.innerText.includes("已恢复默认")','Template reset feedback missing');
  assert.equal(fs.readFileSync(path.join(templateRoot,item.rel),'utf8'),item.content);
  assert.equal((await api('/api/settings/ai')).enabled,false);
  console.log('PASS: 20 local templates initialized, Chinese vault rules and empty work folders, actual editor save and confirmed reset, no AI enabled');

  // Exercise the real authorization link, not an API-only assertion.
  await settingsTab('extensions');
  await waitFor(win,`Boolean(document.querySelector('[data-extension-add="weread"],[data-weread-manage]'))`,'WeRead optional settings entry absent');
  await win.webContents.executeJavaScript(`document.querySelector('[data-extension-add="weread"]')?.click()`);
  await waitFor(win,`Boolean(document.querySelector('[data-weread-manage],[data-weread-auth-link]'))`,'WeRead manage entry absent');
  await win.webContents.executeJavaScript(`if(!document.querySelector('[data-weread-auth-link]')) document.querySelector('[data-weread-manage]')?.click()`);
  await waitFor(win,`Boolean(document.querySelector('[data-weread-auth-link]'))`,'Official WeRead link absent');
  await win.webContents.executeJavaScript(`(()=>{const a=document.querySelector('[data-weread-auth-link]');const d=a.closest('details');if(d&&!d.open)d.querySelector('summary').click();a.click();})()`);
  await waitFor(win,`document.querySelector('[data-weread-auth-feedback]')?.textContent.includes('已请求系统浏览器')`,'Missing authorization click feedback');
  const authUrl='https://weread.qq.com/r/weread-skills';
  assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[data-weread-auth-url]').value`),authUrl);
  const browserReceipt=path.join(dataRoot,'official-browser-open-receipt.txt');
  for(let i=0;i<100&&!fs.existsSync(browserReceipt);i++) await new Promise(r=>setTimeout(r,100));
  assert.ok(fs.existsSync(browserReceipt),'Native official URL handoff missing');
  assert.equal(fs.readFileSync(browserReceipt,'utf8').trim(),authUrl);
  for(const bad of ['https://weread.qq.com.evil.test/r/weread-skills','https://weread.qq.com/r/weread-skills?token=fake','https://evil.invalid/']) {
    await win.webContents.executeJavaScript(`window.open(${JSON.stringify(bad)},'_blank');void 0`);
  }
  await new Promise(r=>setTimeout(r,300));
  assert.equal(fs.readFileSync(browserReceipt,'utf8').trim(),authUrl,'Unapproved external popup opened');
  const handoffPage=new URL(win.webContents.getURL());
  assert.equal(handoffPage.origin,ORIGIN);
  assert.equal(handoffPage.pathname,'/work/settings');
  assert.equal(handoffPage.hash,'#extensions');
  assert.equal(await win.webContents.executeJavaScript(`fetch(${JSON.stringify(authUrl)}).then(()=>false,()=>true)`),true,'Renderer external network must remain blocked');
  console.log('PASS: clicked official WeRead authorization -> native browser handoff receipt; clear feedback, copyable URL, other popup/network blocked');
  await win.loadURL(ORIGIN+'/work');
  assert.equal((await api('/api/settings/vault')).absolutePath,path.join(dataRoot,'vault'));
  await api('/api/settings/vault','PUT',{path:customVault,obsidianLocalPath:customVault});
  assert.equal((await api('/api/vault-name')).name,'工作 笔记');
  assert.equal(fs.readFileSync(path.join(customVault,'AGENTS.md'),'utf8'),customizedAgents);
  assert.ok((await api('/api/settings/templates')).items.every(item=>item.exists));
  if (process.platform === 'win32') {
    const registry = path.join(dataRoot, 'test-appdata', 'obsidian', 'obsidian.json');
    const receiptPath = path.join(dataRoot, 'obsidian-open-receipt.txt');
    const makeRegistry = entry => JSON.stringify({vaults:entry});
    const decoy = {'123456789abcdef0': { path: path.join(dataRoot,'unrelated','工作 笔记') }};
    const missing = await api('/api/settings/vault/obsidian','POST');
    assert.deepEqual(missing,{status:'registration_required',reason:'registry_missing'});
    fs.mkdirSync(path.dirname(registry), {recursive:true});
    const wrong = makeRegistry(decoy);
    fs.writeFileSync(registry,wrong);
    assert.deepEqual(await api('/api/settings/vault/obsidian','POST'),{status:'registration_required',reason:'not_registered'});
    assert.equal(fs.readFileSync(registry,'utf8'), wrong);
    assert.deepEqual(await api('/api/vault-name'),{name:'工作 笔记',obsidianVaultId:null});
    await win.loadURL(ORIGIN + '/work/settings');
    await settingsTab('data');
    await waitFor(win,`document.querySelector("#current-vault-path")?.value===${JSON.stringify(customVault)}`,'Current selected vault not rendered');
    const button = '[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="在 Obsidian 中打开"&&!b.disabled&&b.offsetParent!==null)';
    await waitFor(win, `Boolean(${button})`, 'Obsidian settings button unavailable after vault loaded');
    await win.webContents.executeJavaScript(`${button}.click()`);
    await waitFor(win, `Boolean(document.querySelector('[aria-label="当前 Obsidian 仓库完整路径"]'))`, 'First-run Obsidian instructions not displayed');
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[aria-label="当前 Obsidian 仓库完整路径"]').value`),customVault);
    // Read the actual native launch request, without opening a real OS handler.
    const waitReceipt = async expected => {
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        if (fs.existsSync(receiptPath) && fs.readFileSync(receiptPath,'utf8').trim().split(/\r?\n/).includes(expected)) return;
        await new Promise(r=>setTimeout(r,100));
      }
      throw new Error('Missing native Obsidian navigation receipt: '+expected);
    };
    await waitReceipt('obsidian://choose-vault');
    const registered = makeRegistry({...decoy,'abcdef0123456789': {path:customVault+path.sep}});
    fs.writeFileSync(registry,registered);
    assert.deepEqual(await api('/api/settings/vault/obsidian','POST'),{status:'registered',vaultId:'abcdef0123456789',uri:'obsidian://open?vault=abcdef0123456789'});
    assert.deepEqual(await api('/api/vault-name'),{name:'工作 笔记',obsidianVaultId:'abcdef0123456789'});
    await waitFor(win, `Boolean(${button})`, 'Obsidian button did not recover');
    await win.webContents.executeJavaScript(`${button}.click()`);
    await waitReceipt('obsidian://open?vault=abcdef0123456789');
    assert.equal(fs.readFileSync(registry,'utf8'),registered);
    assert.ok(!fs.readFileSync(receiptPath,'utf8').includes('123456789abcdef0'));
    console.log('PASS: first-run Obsidian chooser, copyable exact path, duplicate basename isolation, registered vault ID, read-only registry, native navigation receipt');
    await win.loadURL(ORIGIN + '/work');
  }
  // Use only the test provider copied into the extracted temporary directory.
  const textApi=async (url,method='GET',data,stream=false)=>{
    const code=`(async()=>{const r=await fetch(${JSON.stringify(url)},${JSON.stringify({method,headers:{'content-type':'application/json',...(stream?{accept:'text/event-stream','x-workasis-stream':'1'}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})})});return {status:r.status,body:await r.text(),contentType:r.headers.get('content-type')}})()`;
    const r=await win.webContents.executeJavaScript(code);
    assert.equal(r.status,200,JSON.stringify(r));if(stream)assert.match(r.contentType,/text\/event-stream/);return r.body;
  };
  assert.equal(await textApi('/api/encouragement'),'');
  // All setup operations are clicked in the real Chromium interface.
  await win.loadURL(ORIGIN+'/work/settings');
  await settingsTab('ai');
  await enterKey('sk-fixture-failure');
  await action('configure');await feedback('凭据已保存');
  await action('test');await feedback('连接测试未完成');
  assert.equal((await api('/api/settings/ai')).enabled,false);
  assert.equal((await api('/api/settings/ai')).desktopSdk.connectionVerified,false);
  assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[data-ai-action="enable"]').matches(':disabled')`),true);
  await action('clear');await action('confirm-clear');await feedback('凭据已清除');
  assert.equal((await api('/api/settings/ai')).desktopSdk.configured,false);
  await enterKey('sk-fixture-not-real');
  if(process.platform==='win32') await win.webContents.executeJavaScript(`(()=>{const el=document.querySelector('[data-ai-input="remember"]');if(!el.checked)el.click();})()`);
  await action('configure');await feedback(process.platform==='win32'?'凭据已在本机加密保存':'凭据已保存');
  await action('test');await feedback('连接测试通过');
  assert.equal((await api('/api/settings/ai')).enabled,false);
  assert.equal((await api('/api/settings/ai')).desktopSdk.connectionVerified,true);
  assert.equal(await textApi('/api/encouragement'),'');
  console.log('PASS: actual desktop AI controls: blank-key rejection, failed canary visible, clearing, successful canary independent of AI authorization');
  if(process.platform==='win32') {
    assert.ok(fs.existsSync(secretFile));assert.ok(!fs.readFileSync(secretFile).includes('sk-fixture-not-real'));
    assert.equal((await api('/api/settings/ai')).desktopSdk.remembered,true);
  }
  await action('enable');await feedback('AI 已开启，可以');
  assert.equal((await api('/api/settings/ai')).enabled,true);
  assert.equal(await textApi('/api/encouragement'),'fixture reply');
  assert.equal(await textApi('/api/encouragement'),'fixture reply');
  await win.loadURL(ORIGIN+'/');
  await waitFor(win,'document.body.innerText.includes("fixture reply")','Daily encouragement not rendered');
  await api('/api/notes','POST',{date:'2026-12-10',text:'fixture-work-history'});
  await api('/api/notes','POST',{date:'2026-11-10',text:'OUTSIDE_PERIOD_DECOY'});
  await api('/api/review/template','PUT',{kind:'month',domain:'life',content:'# 月复盘\n{{ai:READ_FIXTURE_HISTORY}}\n{{ai:FOLLOWUP_FIXTURE}}'});
  const generated=await textApi('/api/review/generate','POST',{id:'2026-12',domain:'life'},true);
  assert.ok(generated.includes('"type":"terminal","status":"success"'),'Packaged renderer did not receive verified review SSE terminal');
  console.log('PASS: actual packaged renderer received review SSE terminal');
  assert.ok(generated.includes('verified history')&&generated.includes('follow-up retained history'),generated);
  assert.ok(!generated.includes('OUTSIDE_PERIOD_DECOY'));
  const savedDraft=(await api('/api/review?id=2026-12&domain=life')).draft;
  assert.ok(savedDraft.includes('verified history')&&savedDraft.includes('follow-up retained history'));
  assert.equal((await api('/api/review?id=2026-12&domain=work')).draft,null);
  const secondVault=path.join(dataRoot,'隔离数据目录');fs.mkdirSync(secondVault);
  await api('/api/settings/vault','PUT',{path:secondVault});
  assert.equal((await api('/api/review?id=2026-12&domain=life')).draft,null);
  await api('/api/settings/vault','PUT',{path:customVault});
  assert.equal((await api('/api/review?id=2026-12&domain=life')).draft,savedDraft);
  await require('./fusion-smoke.cjs').fusionSmoke({win,waitFor,api});
  await win.loadURL(ORIGIN+'/work/settings');
  await settingsTab('ai');
  await action('disable');await feedback('AI 已关闭，正在执行');
  assert.equal((await api('/api/settings/ai')).enabled,false);
  assert.equal(await textApi('/api/encouragement'),'');
  await win.loadURL(ORIGIN+'/work');
  console.log('PASS: packaged SDK desktop opt-in, actual daily encouragement UI/cache, multi-turn scoped history review, saved draft readback and domain isolation');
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
  assert.equal((await api('/api/review?id=2026-12&domain=life')).draft,savedDraft);
  const restarted=await api('/api/settings/ai');
  assert.equal(restarted.enabled,false);
  assert.equal(restarted.desktopSdk.configured,process.platform==='win32');
  assert.equal(restarted.desktopSdk.remembered,process.platform==='win32');
  if(restarted.desktopSdk.configured){
    await win.loadURL(ORIGIN+'/work/settings');
    await settingsTab('ai');
    await action('clear');await action('confirm-clear');await feedback('凭据已清除');
  }
  assert.ok(!fs.existsSync(secretFile));
  const cleared=await api('/api/settings/ai');assert.equal(cleared.desktopSdk.configured,false);assert.equal(cleared.desktopSdk.remembered,false);
  await stopBackend();
  const receipt = 'PASS: Electron Chromium UI, bad-proxy session, RSC navigation, task CRUD, custom vault, SQLite profile, restart persistence, zero TCP listeners; Obsidian first-run chooser and registered vault ID (Windows isolated registry and OS-handoff receipt); SDK result and OS-encrypted opt-in credential restart+clear; guided AI setup and official browser handoff; four settings tabs, native app zoom, folder chooser, optional integrations; 18 local templates, Chinese rules, work folders, custom file preservation and confirmed editor reset';
  fs.writeFileSync(path.join(dataRoot,'smoke-receipt.txt'),receipt);
  console.log(receipt);
}
module.exports = { smoke };
