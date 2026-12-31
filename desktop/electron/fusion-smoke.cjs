'use strict';
// Actual Chromium -> virtual origin -> IPC worker -> pinned SDK (synthetic provider)
// Do not run with production credentials or any real user's vault.
const assert=require('node:assert/strict');
const {ORIGIN}=require('./local-origin.cjs');
async function fusionSmoke({win,waitFor,api}){
 const js=code=>win.webContents.executeJavaScript(code);
 const click=async label=>{
   const expr='[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+'&&!b.disabled&&b.offsetParent!==null)';
   await waitFor(win,'Boolean('+expr+')','Missing enabled timeline action '+label,40000);
   await js(expr+'.click()');
 };
 await api('/api/achievements','POST',{title:'合成客户验收',note:'本人负责客户验收，耗时缩短至40秒',domain:'work'});
 await api('/api/achievements','POST',{title:'合成吞吐验证',note:'本人负责验证，吞吐量提升3倍',domain:'work'});
 await api('/api/achievements','POST',{title:'合成生活隔离',note:'LIFE_DECOY_DO_NOT_SEND',domain:'life'});
 await win.loadURL(ORIGIN+'/timeline');
 await waitFor(win,'Boolean(document.querySelector(\'[aria-label="存档类型筛选"]\'))','Life timeline filters unavailable');
 assert.equal(await js('Boolean([...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="＋ 绩效"))'),false,'Life timeline must not expose work writing');
 await win.loadURL(ORIGIN+'/work/timeline');
 await waitFor(win,'Boolean(document.querySelector(\'[aria-label="存档类型筛选"]\'))','Work timeline filters unavailable');
 for(const label of ['全部','复盘','绩效','获奖']){
  assert.ok(await js('[...document.querySelectorAll(\'[aria-label="存档类型筛选"] button\')].some(b=>b.textContent.trim()==='+JSON.stringify(label)+')'),'Missing work archive filter: '+label);
 }
 for(const [mode,entry] of [['performance','＋ 绩效'],['award','＋ 报奖']]){
  const original=await api('/api/work/performance?history=1');
  await click(entry);
  await waitFor(win,'Boolean(document.querySelector(\'input[aria-label="开始日期"]\'))','Writing scope unavailable');
  // Install before clicking: brief real streaming preview must not be lost
  // merely because the next poll falls after completion.
  await js(`(()=>{window.__writingReceipt={preview:false,early:false,leak:false};const check=()=>{const region=document.querySelector('[aria-label="未核验实时预览"]');if(region&&region.textContent.includes('40秒')){window.__writingReceipt.preview=true;window.__writingReceipt.early ||= ![...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='确认保存'&&!b.disabled);window.__writingReceipt.leak ||= region.textContent.includes('LIFE_DECOY_DO_NOT_SEND')||region.textContent.includes('{"type":"block"');}};window.__writingObserver?.disconnect();window.__writingObserver=new MutationObserver(check);window.__writingObserver.observe(document.body,{subtree:true,childList:true,characterData:true});})()`);
  // Read back the scope shown by the actual editor before invoking AI. This
  // catches clock/range problems at their origin rather than a later timeout.
  const scope=await js(`({from:document.querySelector('[aria-label="开始日期"]').value,to:document.querySelector('[aria-label="结束日期"]').value})`);
  const count=await api('/api/work/performance?summary=1&from='+encodeURIComponent(scope.from)+'&to='+encodeURIComponent(scope.to));
  assert.ok(count.counts.achievement>=2,'Synthetic work records absent from selected range: '+JSON.stringify({scope,counts:count.counts}));
  console.log('Writing start '+mode+' '+JSON.stringify({scope,counts:count.counts}));
  // Record just the state of the synthetic renderer request, without consuming
  // or cloning the streaming response. This preserves production backpressure.
  await js(`(()=>{const current=window.fetch;window.__writingRequest={started:false};window.fetch=async function(...args){const request=args[0];const url=typeof request==='string'?request:request?.url;const isWriting=!!url&&url.endsWith('/api/work/performance')&&(args[1]?.method==='POST'||request?.method==='POST');if(!isWriting)return current.apply(this,args);const receipt=window.__writingRequest;receipt.started=true;try{const response=await current.apply(this,args);receipt.status=response.status;receipt.contentType=response.headers.get('content-type');return response;}catch(e){receipt.error=e?.name||'fetch error';throw e;}finally{window.fetch=current;}};})()`);
  await click('生成初稿');
  // Surface an actual terminal error immediately instead of hiding it under a
  // generic minute-long timeout. Only synthetic self-test text is reported.
  try {
    await waitFor(win,`document.body.innerText.includes("初稿待确认")||Boolean(document.querySelector('[aria-label="绩效自评"] [role="alert"],[aria-label="报奖词"] [role="alert"]'))`,'Writing draft never verified: '+mode,60000);
    assert.ok(await js('document.body.innerText.includes("初稿待确认")'),'Writing terminal error: '+mode);
  }catch(error){
    const details=await js(`({http:window.__writingRequest,preview:window.__writingReceipt,alerts:[...document.querySelectorAll('[role="alert"]')].map(e=>e.textContent.slice(0,500)),statuses:[...document.querySelectorAll('[role="status"]')].map(e=>e.textContent.slice(0,300)),buttons:[...document.querySelectorAll('button')].filter(b=>/生成|确认保存|停止/.test(b.textContent)).map(b=>({label:b.textContent.trim(),disabled:b.disabled}))})`);
    throw new Error(error.message+'; synthetic renderer diagnostics '+JSON.stringify(details));
  }
  const receipt=await js('window.__writingReceipt');
  assert.ok(receipt.preview&&receipt.early&&!receipt.leak,'No early ordinary-text preview or raw payload leaked: '+JSON.stringify(receipt));
  assert.equal((await api('/api/work/performance?history=1')).documents.length,original.documents.length,'AI prematurely archived');
  await click('确认保存');
  await waitFor(win,'document.body.innerText.includes("已保存")','Writing archive not saved: '+mode);
  const after=await api('/api/work/performance?history=1');
  assert.equal(after.documents.length,original.documents.length+1);
  const doc=after.documents.find(x=>!original.documents.some(y=>y.rel===x.rel));
  assert.ok(doc.rel.startsWith(mode==='award'?'Work/各种获奖/':'Work/绩效/'));
  const read=await api('/api/work/performance?document='+encodeURIComponent(doc.rel));
  assert.match(read.content,/40秒/);assert.doesNotMatch(read.content,/LIFE_DECOY_DO_NOT_SEND/);
  await js('window.__writingObserver?.disconnect()');
 }
 console.log('PASS: actual Chromium Life/Work timeline, truthful early writing preview before confirmation, verified local archive for both modes and domain isolation');
}
module.exports={fusionSmoke};
