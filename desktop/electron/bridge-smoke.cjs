'use strict';
// Run against the real production Next build without Electron or any listener.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startBridge } = require('./bridge.cjs');
const { prepareEnvironment } = require('./runtime-env.cjs');
const { ORIGIN } = require('./local-origin.cjs');
async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workasis-ipc-'));
  const appDir = path.resolve(__dirname,'../..');
  const bridge = startBridge({ nodePath: process.execPath, workerPath: path.join(__dirname,'worker.cjs'), appDir, env: prepareEnvironment(root, process.execPath) });
  try {
    await bridge.ready;
    for (const p of ['/','/work','/work/taskbook','/api/settings/vault','/api/settings/ai']) {
      const r = await bridge.request(new Request(ORIGIN+p));
      const body = await r.text();
      console.log(p,r.status,body.length,body.slice(0,100));
      assert.equal(r.status,200);
      assert.ok(body.length>0);
    }
    const r = await bridge.request(new Request(ORIGIN+'/api/settings/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({name:'IPC 用户'})}));
    console.log('PUT profile',r.status,await r.text()); assert.equal(r.status,200);
    const get = await bridge.request(new Request(ORIGIN+'/api/settings/profile'));
    assert.equal((await get.json()).name,'IPC 用户');
    await assert.rejects(bridge.request(new Request('https://external.invalid/')));
    await assert.rejects(bridge.request(new Request(ORIGIN+'/api/settings/profile',{headers:{origin:'https://external.invalid'}})));
    console.log('PASS: real Next RSC pages, API, IPC persistence and origin boundary');
  } finally { await bridge.stop(); fs.rmSync(root,{recursive:true,force:true}); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
