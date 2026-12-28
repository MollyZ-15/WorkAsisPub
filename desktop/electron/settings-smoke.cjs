'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createDisplayPreference}=require('./display-settings.cjs');
async function settingsSmoke({win,dataRoot,waitFor}){
  const js=code=>win.webContents.executeJavaScript(code);
  const clickTab=async(tab)=>{
    const selector='[data-settings-tab="'+tab+'"]';
    await waitFor(win,'Boolean(document.querySelector('+JSON.stringify(selector)+'))','Settings tab absent: '+tab);
    await js('document.querySelector('+JSON.stringify(selector)+').click()');
    await waitFor(win,'document.querySelector('+JSON.stringify(selector)+').getAttribute("aria-selected")==="true"','Settings tab failed: '+tab);
  };
  const clickText=async(label)=>{
    const expr='[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+'&&!b.closest("[hidden]")&&!b.disabled)';
    await waitFor(win,'Boolean('+expr+')','Missing action: '+label);
    await js(expr+'.click()');
  };
  await waitFor(win,'document.querySelector("[data-settings-tab=general]")?.getAttribute("aria-selected")==="true"','Default General settings absent');
  // Initial exact main-process zoom, zoom toolbar, file persistence, keyboard
  // handler, and constrained chooser exercised in the actual packaged renderer.
  assert.equal(win.webContents.getZoomFactor(),1.15);
  assert.equal(await js('typeof window.workasisDesktopSettings.getZoom'),'function');
  assert.equal(await js('typeof window.workasisDesktopSettings.invoke'),'undefined');
  await clickText('125%');
  await waitFor(win,'window.workasisDesktopSettings.getZoom().then(x=>x===125)','Zoom did not apply');
  assert.equal(win.webContents.getZoomFactor(),1.25);
  assert.equal(createDisplayPreference(dataRoot).get(),125);
  // Test event path without requiring the hidden CI window to obtain OS focus.
  let prevented=false;
  win.webContents.emit('before-input-event',{preventDefault(){prevented=true;}},{type:'keyDown',control:true,key:'0'});
  assert.ok(prevented);
  assert.equal(win.webContents.getZoomFactor(),1.15);
  assert.equal(createDisplayPreference(dataRoot).get(),115);
  const noOverflow=async(label)=>{
    const good=await js('document.documentElement.scrollWidth <= innerWidth + 2');
    assert.ok(good,'Horizontal overflow on '+label);
  };
  const previous=win.getSize();
  win.setSize(1304,890); await new Promise(r=>setTimeout(r,300)); await noOverflow('General 1304px');
  win.setSize(800,600); await new Promise(r=>setTimeout(r,300)); await noOverflow('General 800px');
  await clickTab('data');
  await waitFor(win,'Boolean(document.querySelector("#current-vault-path"))','Current vault path absent');
  await js('[...document.querySelectorAll("summary")].find(n=>n.textContent.includes("更改数据目录")).click()');
  await clickText('选择文件夹');
  await waitFor(win,'document.querySelector("#new-vault-path")?.value.includes("桌面选择目录")','Native directory chooser did not return selected path');
  const options=JSON.parse(fs.readFileSync(path.join(dataRoot,'directory-picker-receipt.json'),'utf8'));
  assert.deepEqual(options.properties,['openDirectory','createDirectory']);
  assert.equal(await js('(async()=>{const r=await fetch("/api/settings/vault");return (await r.json()).absolutePath})()'),path.join(dataRoot,'vault'));
  assert.ok(await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="保存并切换目录").disabled'));
  await clickText('打开本机数据文件夹');
  await waitFor(win,'document.body.innerText.includes("已打开数据目录")','Backup folder button did not acknowledge');
  assert.equal(fs.readFileSync(path.join(dataRoot,'data-folder-receipt.txt'),'utf8'),dataRoot);
  await noOverflow('Data 800px');
  await clickTab('extensions');
  await waitFor(win,'Boolean(document.querySelector("[data-extension-add=weread]:not([disabled])"))','Optional app catalog not ready');
  assert.equal(await js('Boolean([...document.querySelectorAll("h2")].find(n=>n.textContent==="微信读书"))'),false);
  await js('document.querySelector("[data-extension-add=weread]").click()');
  await waitFor(win,'Boolean([...document.querySelectorAll("h2")].find(n=>n.textContent==="微信读书"))','Optional app was not added');
  await clickText('隐藏微信读书设置入口');
  await waitFor(win,'Boolean(document.querySelector("[data-extension-add=weread]"))','Optional app was not hidden');
  await noOverflow('Extensions 800px');
  win.setSize(...previous);
  await clickTab('ai');
  console.log('PASS: four clear settings tabs, default 115% native zoom, saved zoom/reset keyboard handler, compact optional applications, safe native folder chooser and manual backup instructions');
}
module.exports={settingsSmoke};
