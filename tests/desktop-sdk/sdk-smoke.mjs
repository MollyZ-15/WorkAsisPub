import assert from 'node:assert/strict';
import {DesktopSdkClient} from '../../server/desktop-sdk/client.mjs';
import path from 'node:path';
// Avoid inherited test host proxies; process only uses the hermetic provider.
for(const name of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete process.env[name];
const client=new DesktopSdkClient({key:'sk-fixture-not-real',model:'deepseek-flash',history:{domain:'work',from:'2026-12-01',to:'2026-12-31',notes:[{date:'2026-12-10',text:'fixture-work-history'}]},testPreload:path.resolve('tests/desktop-sdk/provider.cjs')});
try{
  assert.equal(await client.turn('READ_FIXTURE_HISTORY'),'verified history');
  assert.equal(await client.turn('FOLLOWUP_FIXTURE'),'follow-up retained history');
  const cancel=new AbortController();
  const timer=setTimeout(()=>cancel.abort(),100);
  await assert.rejects(client.turn('CANCEL_FIXTURE',cancel.signal));
  clearTimeout(timer);
  await assert.rejects(client.turn('late turn must not run'));
  console.log('PASS pinned DSH SDK handshake, exact read-only MCP roster, real invocation, retained turn context, cancellation and no silent retry');
}finally{await client.close();}

for(const bad of ['UNKNOWN_TOOL_FIXTURE','OUTSIDE_QUERY_FIXTURE','PARTIAL_OUTPUT_FIXTURE']) {
  const invalid=new DesktopSdkClient({key:'sk-fixture-not-real',model:'deepseek-flash',history:{domain:'work',from:'2026-12-01',to:'2026-12-31',notes:bad==='OUTSIDE_QUERY_FIXTURE'?[{date:'2026-12-10',text:'fixture-work-history'}]:[]},testPreload:path.resolve('tests/desktop-sdk/provider.cjs')});
  try {await assert.rejects(invalid.turn(bad),bad==='UNKNOWN_TOOL_FIXTURE'?/协议错误/:bad==='OUTSIDE_QUERY_FIXTURE'?/未完整读取/:/未确认当前请求完整结束/);}finally{await invalid.close();}
}
console.log('PASS unexpected tool, out-of-period scope and partial/token-limited output are rejected');

// Genuine pinned SDK transient event: first ordinary text must arrive while
// provider body is open (not chunks fabricated from the final promise).
const emptyHistory={domain:'work',from:'2026-12-01',to:'2026-12-31',notes:[]};
const make=opts=>new DesktopSdkClient({key:'sk-fixture-not-real',model:'deepseek-flash',history:emptyHistory,testPreload:path.resolve('tests/desktop-sdk/provider.cjs'),...opts});
assert.throws(()=>make({key:'non-fixture-key'}),/只允许合成凭据/);
// Subprocess startup, MCP initialization and event dispatch are real I/O, not
// virtual-clock operations. Use multi-second test windows on every OS; retain
// a provider gap strictly between the first warning and the terminal bound.
const live=make({testTiming:{idleMs:5_000,maxIdleMs:20_000,hardMs:45_000}});
function trace(label,p){
  // Only timing metadata; no prompt, model or reasoning payload.
  if(['turn-start','attempt-start','text-delta','running-status','turn-end'].includes(p.event))
    console.log(label,p.event,p.phase,p.elapsedMs+'ms');
}
try {
  const chunks=[],progress=[];
  let done=false, resolveFirst;
  const first=new Promise(r=>{resolveFirst=r});
  const turn=live.turn('REASONING_STREAM_FIXTURE',undefined,{onText(text){chunks.push(text);resolveFirst();},onProgress:p=>{progress.push(p);trace('live',p);}})
    .finally(()=>{done=true;});
  await Promise.race([first,turn]);
  assert.equal(done,false);assert.deepEqual(chunks,['首段🙂']);
  assert.equal(await turn,'首段🙂第二段');
  assert.deepEqual(chunks,['首段🙂','第二段']);
  assert.ok(progress.some(p=>p.event==='text-delta'&&p.observedTextChars>0));
  assert.equal(progress.at(-1).event,'turn-end');
  assert.ok(progress.some(p=>p.phase==='waiting'),'actual 8s provider gap exceeds scaled 5s warning but remains within the 20s bound');
  assert.ok(progress.some(p=>p.observedReasoningEvents>0),'real provider thinking event mapped to count');
  assert.ok(progress.every(p=>!JSON.stringify(p).includes('首段')&&!JSON.stringify(p).includes('PRIVATE_REASONING_DECOY')));
} finally { await live.close(); }
console.log('PASS genuine pinned SDK text delta before completion, ordered unicode, counters only, durable settlement');

const direct=make({writing:true});
try{
  assert.equal(await direct.turn('WRITE_NO_TOOLS_FIXTURE'),'无工具正文');
  assert.equal(await direct.turn('WRITE_NO_TOOLS_FIXTURE'),'无工具正文');
  await assert.rejects(direct.turn('WRITE_NO_TOOLS_FIXTURE INJECT_TOOL_FIXTURE'),/协议错误/);
}finally{await direct.close();}
console.log('PASS direct writing actual provider tool roster is empty; retained private correction session');

// Scale the time constants only in the hermetic fixture: a running turn is
// allowed past its ordinary idle boundary, then stops at bounded silence.
const stall=make({testTiming:{idleMs:5_000,maxIdleMs:10_000,hardMs:45_000}});
try {
  const seen=[];
  await assert.rejects(stall.turn('STALL_STREAM_FIXTURE',undefined,{onProgress:p=>{seen.push(p);trace('stall',p);}}),/长时间没有新输出/);
  assert.ok(seen.some(p=>p.phase==='waiting'));
  assert.ok(seen.some(p=>p.event==='text-delta'));
  // Confirm warning follows actual body output and no second body arrives.
  const textEvents=seen.filter(p=>p.event==='text-delta');
  assert.equal(textEvents.length,1);
  assert.ok(seen.some(p=>p.phase==='waiting'&&p.elapsedMs>=textEvents[0].elapsedMs+4_500));
}finally{await stall.close();}
console.log('PASS bounded idle policy and visible waiting; no automatic retry after partial output');


// A completed durable answer cannot impersonate a genuinely streamed one.
// A duplicated frame is ignored; a gap or disagreement aborts the draft.
const {SdkTurnStream}=await import('../../server/desktop-sdk/turn-stream.mjs');
function verifier(){const v=new SdkTurnStream({history:emptyHistory,covered:new Set(),writing:true,revision:0,observe(){}});v.event({type:'turn/start',seq:0,data:{turn:1}});v.event({type:'user/message',seq:1,data:{id:'owned'}});v.event({type:'step/start',seq:2,data:{turn:1,step:1}});v.frame({type:'start',revision:1,attemptId:'a',turn:1,step:1});return v;}
assert.throws(()=>verifier().event({type:'assistant/message',seq:3,data:{turn:1,step:1,message:{content:[{type:'text',text:'durable-only'}]}}}),/协议错误/);
assert.throws(()=>verifier().frame({type:'chunk',revision:3,index:0,attemptId:'a',chunk:{type:'text-delta',text:'gap'}}),/协议错误/);
const v=verifier();
const delta={type:'chunk',revision:2,index:0,attemptId:'a',chunk:{type:'text-delta',text:'actual'}};
v.frame(delta);v.frame(delta);
assert.equal(v.published,'actual');
assert.throws(()=>v.event({type:'assistant/attempt',seq:3,data:{turn:1,step:1}}),/协议错误/);
console.log('PASS missing transient, duplicate/out-of-order frames and retry after published text fail closed');
