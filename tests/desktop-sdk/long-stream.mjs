import assert from 'node:assert/strict';
import path from 'node:path';
import {DesktopSdkClient} from '../../server/desktop-sdk/client.mjs';
for(const n of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete process.env[n];
const client=new DesktopSdkClient({key:'sk-fixture-not-real',model:'deepseek-flash',history:{domain:'work',from:'2026-01-01',to:'2026-12-31',notes:[]},testPreload:path.resolve('tests/desktop-sdk/provider.cjs')});
const started=Date.now();let first=null,waiting=null,latest=null,finished=null;
try {
 const result=await client.turn('LONG_STREAM_FIXTURE',undefined,{onText(text){const now=Date.now();first??=now;latest=now;console.log('text',text,now-started)},onProgress(p){if(p.phase==='waiting'){waiting=Date.now();console.log('waiting',waiting-started);}}});
 finished=Date.now();
 assert.equal(result,'首段🙂第二段');
 assert(first&&waiting&&latest&&finished);
 assert(latest-first>=130_000,'proves real delay without scaling');
 assert(waiting>first&&waiting<latest,'waiting reported before real delta');
 assert(finished-started>=130_000);
 console.log(JSON.stringify({status:'PASS',realSdk:true,syntheticProvider:true,elapsedMs:finished-started,firstTextMs:first-started,waitingMs:waiting-started,lastTextMs:latest-started}));
} finally { await client.close(); }
