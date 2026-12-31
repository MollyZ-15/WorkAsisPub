'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { requestInMemory } = require('./memory-http.cjs');
const { ORIGIN, localUrl, requestEnvelope, isObsidianOpen, officialBrowserUrl } = require('./local-origin.cjs');
test('same production contract: methods, status, repeated headers, binary payload and streaming with no listen', async () => {
  const input = Buffer.from([0,1,2,255]);
  const server = http.createServer((req, res) => {
    assert.equal(req.url,'/binary?x=1');
    assert.equal(req.method,'POST');
    const chunks = [];
    req.on('data',c=>chunks.push(c));
    req.on('end',()=>{
      assert.deepEqual(Buffer.concat(chunks),input);
      res.writeHead(201,{'set-cookie':['a=1','b=2'],'content-type':'application/octet-stream'});
      res.write(input);
      setTimeout(()=>res.end(input),5);
    });
  });
  const response = await new Promise((resolve,reject)=>{
    const req = requestInMemory(server,{method:'POST',path:'/binary?x=1',headers:{'content-length':input.length},body:input});
    req.on('error',reject); req.on('response',resolve);
  });
  assert.equal(response.statusCode,201);
  assert.deepEqual(response.headers['set-cookie'],['a=1','b=2']);
  const results=[]; for await (const c of response) results.push(c);
  assert.deepEqual(Buffer.concat(results),Buffer.concat([input,input]));
  assert.equal(server.address(),null);
  assert.equal(server.listening,false);
});
test('origin and normalized headers are strict and never forward to a proxy or a different host',()=>{
  assert.ok(localUrl(ORIGIN+'/work'));
  for (const u of ['http://workasis.invalid','https://workasis.invalid.evil.test','https://evil.test','https://user@workasis.invalid','https://workasis.invalid:8443']) assert.equal(localUrl(u),null);
  assert.throws(()=>requestEnvelope(new Request(ORIGIN,{headers:{origin:'https://evil.test'}})));
  const e=requestEnvelope(new Request(ORIGIN+'/foo?x=2',{headers:{host:'evil.test','x-forwarded-host':'evil.test','proxy-authorization':'secret'}}));
  assert.equal(e.path,'/foo?x=2');
  assert.equal(e.headers.host,'workasis.invalid');
  assert.equal(e.headers['x-forwarded-host'],'workasis.invalid');
  assert.equal(e.headers['proxy-authorization'],undefined);
  assert.equal(isObsidianOpen('obsidian://open?vault=Notes'),true);
  assert.equal(isObsidianOpen('obsidian://new?file=Notes'),false);
});

test('normalize missing Origin only for the exact trusted Electron initiator on unsafe methods',()=>{
  const req=(method='POST',headers={})=>new Request(ORIGIN+'/api/work/performance',{method,headers});
  for(const method of ['POST','PUT','PATCH','DELETE']) {
    // No trusted metadata: the backend must still see no Origin and enforce its normal CSRF rule.
    assert.equal(requestEnvelope(req(method)).headers.origin,undefined);
    assert.equal(requestEnvelope(req(method,{'x-initiator-origin':ORIGIN,referer:ORIGIN})).headers.origin,undefined);
    assert.equal(requestEnvelope(req(method),undefined,{initiatorOrigin:ORIGIN}).headers.origin,ORIGIN);
  }
  assert.equal(requestEnvelope(req('GET'),undefined,{initiatorOrigin:ORIGIN}).headers.origin,undefined);
  assert.equal(requestEnvelope(req('POST',{origin:ORIGIN}),undefined,{initiatorOrigin:ORIGIN}).headers.origin,ORIGIN);
  for(const bad of ['https://evil.test','null','https://workasis.invalid.evil.test','https://workasis.invalid:444'])
    assert.throws(()=>requestEnvelope(req(),undefined,{initiatorOrigin:bad}),/Cross-origin/);
  for(const origin of ['https://evil.test','null',''])
    assert.throws(()=>requestEnvelope(req('POST',{origin}),undefined,{initiatorOrigin:ORIGIN}),/Cross-origin/);
  assert.throws(()=>requestEnvelope(req('POST',{'sec-fetch-site':'cross-site'}),undefined,{initiatorOrigin:ORIGIN}),/Cross-origin/);
  assert.throws(()=>requestEnvelope(new Request('https://evil.test',{method:'POST'}),undefined,{initiatorOrigin:ORIGIN}),/Not a WorkAsis origin/);
});
const {encodeBytes,decodeBytes}=require('./wire.cjs');
test('IPC messages roundtrip in portable JSON without V8 structured-clone coupling',()=>{
  const bytes=Buffer.from(Array.from({length:256},(_,i)=>i));
  const wire=JSON.parse(JSON.stringify({type:'chunk',chunk:encodeBytes(bytes)}));
  assert.deepEqual(decodeBytes(wire.chunk),bytes);
  assert.deepEqual(decodeBytes(encodeBytes(Buffer.alloc(0))),Buffer.alloc(0));
  assert.equal(decodeBytes(JSON.parse(JSON.stringify({body:encodeBytes(undefined)})).body),undefined);
  assert.throws(()=>decodeBytes('not base64!'));
  assert.throws(()=>decodeBytes(encodeBytes(bytes),255));
});

test('only the fixed official reading authorization page can be handed to the default browser',()=>{
  const safe='https://weread.qq.com/r/weread-skills';
  assert.equal(officialBrowserUrl(safe),safe);
  for (const unsafe of [
    'http://weread.qq.com/r/weread-skills','https://weread.qq.com.evil.test/r/weread-skills',
    'https://weread.qq.com@evil.test/r/weread-skills','https://user@weread.qq.com/r/weread-skills',
    'https://weread.qq.com:8443/r/weread-skills','https://weread.qq.com/r/weread-skills?token=x',
    'https://weread.qq.com/r/weread-skills#redirect','https://weread.qq.com/r/other',
    'file:///C:/Windows/System32/calc.exe','javascript:alert(1)','obsidian://open?vault=Notes',
  ]) assert.equal(officialBrowserUrl(unsafe),null,unsafe);
});
