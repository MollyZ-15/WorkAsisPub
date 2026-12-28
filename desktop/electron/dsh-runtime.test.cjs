'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareEnvironment } = require('./runtime-env.cjs');
test('desktop package exposes the real DSH backend, not permanently gated mock mode',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-dsh-config-'));
  try {
    const env=prepareEnvironment(root,process.execPath);
    assert.equal(env.AGENT_BACKEND,'dsh');
    assert.ok(env.DSH_INTERNAL_SECRET && env.DSH_INTERNAL_SECRET.length>=32);
    assert.equal(require('../../package.json').dependencies['@deepseek-ai/dsh'],'0.2.2-rc.3');
    for (const name of ['WEREAD','BBDC','CALDAV','XUNJI','LIBRARY_PROGRESS','QUANTITY_SYNC']) assert.equal(env[name+'_SCHEDULER_DISABLED'],'1');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
const {authorized,isDshPath}=require('./dsh-callback.cjs');
test('DSH callback is limited to exact authorized internal API routes',()=>{
  const key='secret-value';
  assert.equal(authorized({url:'/api/internal/ai-policy',method:'GET',headers:{'x-dsh-internal':key}},key),true);
  for(const req of [
    {url:'/api/internal/ai-policy',method:'GET',headers:{}},
    {url:'/api/internal/ai-policy',method:'GET',headers:{'x-dsh-internal':key,origin:'https://workasis.invalid'}},
    {url:'/api/settings/vault',method:'PUT',headers:{'x-dsh-internal':key}},
    {url:'/api/internal/ai-policy/extra',method:'GET',headers:{'x-dsh-internal':key}},
  ]) assert.equal(authorized(req,key),false);
  assert.ok(isDshPath('/dsh/api/session/list'));
  assert.equal(isDshPath('/dsh-not-the-service'),false);
});
