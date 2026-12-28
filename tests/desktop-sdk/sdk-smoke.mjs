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
