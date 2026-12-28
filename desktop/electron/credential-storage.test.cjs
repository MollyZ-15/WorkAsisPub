'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const {createCredentialStorage}=require('./credential-storage.cjs');
const key=randomBytes(32);
const api={isEncryptionAvailable:()=>true,encryptString(value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]);
},decryptString(buf){
  const dec=createDecipheriv('aes-256-gcm',key,buf.subarray(0,12));dec.setAuthTag(buf.subarray(-16));
  return Buffer.concat([dec.update(buf.subarray(12,-16)),dec.final()]).toString('utf8');
}};
test('explicit encrypted storage, rotation, isolated corruption, clear and unavailable',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workasis-credential-test-'));
  try{
    const file=path.join(root,'desktop-sdk.credentials.enc');
    const store=createCredentialStorage({safeStorage:api,dataRoot:root,platform:'win32'});
    assert.deepEqual(store.load(),{supported:true,remembered:false});
    assert.ok(!fs.existsSync(file)); // no default persistence
    const value={key:'synthetic-not-real-key',model:'deepseek-flash'};
    assert.deepEqual(store.save(value),{supported:true,remembered:true});
    assert.ok(!fs.readFileSync(file).includes(value.key));
    assert.deepEqual(store.load().credential,value);
    const next={key:'another-synthetic-key',model:'deepseek-v4-pro'};
    store.save(next);assert.deepEqual(store.load().credential,next);
    const unavailable=createCredentialStorage({safeStorage:{isEncryptionAvailable:()=>false},dataRoot:root,platform:'win32'});
    assert.throws(()=>unavailable.save(value));assert.deepEqual(store.load().credential,next);
    fs.writeFileSync(file,'corrupt');
    assert.deepEqual(store.load(),{supported:true,remembered:true,unreadable:true});
    assert.deepEqual(store.clear(),{supported:true,remembered:false});
    assert.ok(!fs.existsSync(file));
    const linux=createCredentialStorage({safeStorage:{...api,getSelectedStorageBackend:()=> 'basic_text'},dataRoot:root,platform:'linux'});
    assert.throws(()=>linux.save(value));assert.ok(!fs.existsSync(file));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
