'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createDisplayPreference,SCALES,DEFAULT_SCALE,stepScale,authorizedSender}=require('./display-settings.cjs');

test('fresh 115% recommendation, strict bounds, persistence and corrupt recovery',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-display-'));
  try{
    const preference=createDisplayPreference(dir);
    assert.equal(preference.get(),115);
    assert.throws(()=>preference.set(999));
    assert.throws(()=>preference.set('125'));
    assert.equal(preference.set(125),125);
    assert.equal(createDisplayPreference(dir).get(),125);
    preference.set(100);
    assert.equal(createDisplayPreference(dir).get(),100);
    fs.writeFileSync(path.join(dir,'display-settings.json'),'{"scale":0}');
    assert.equal(createDisplayPreference(dir).get(),DEFAULT_SCALE);
    fs.writeFileSync(path.join(dir,'display-settings.json'),'corrupt');
    assert.equal(createDisplayPreference(dir).get(),DEFAULT_SCALE);
    assert.deepEqual(SCALES,[100,115,125,150]);
    assert.equal(stepScale(150,1),150);
    assert.equal(stepScale(100,-1),100);
    assert.equal(stepScale(115,1),125);
    assert.equal(stepScale(125,-1),115);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('native settings IPC accepts only the actual main frame and local origin',()=>{
  const contents={mainFrame:{processId:1,routingId:2,url:'https://workasis.invalid/work/settings'}};
  const win={webContents:contents};
  const event={sender:contents,senderFrame:contents.mainFrame};
  assert.equal(authorizedSender(win,event),true);
  assert.equal(authorizedSender(win,{...event,sender:{}}),false);
  assert.equal(authorizedSender(win,{...event,senderFrame:{...contents.mainFrame,routingId:3}}),false);
  assert.equal(authorizedSender(win,{...event,senderFrame:{...contents.mainFrame,url:'https://example.com/'}}),false);
  assert.ok(!authorizedSender(win,{...event,senderFrame:null}));
});
