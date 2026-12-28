'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const MODELS=new Set(['deepseek-flash','deepseek-v4-pro']);
function valid(value) {
  return value&&typeof value.key==='string'&&value.key.trim()===value.key&&value.key.length>0&&value.key.length<=512&&!/[\r\n\0]/.test(value.key)&&MODELS.has(value.model);
}
/** Only the Electron main process holds OS-encrypted credentials. Never fall back to plaintext. */
function createCredentialStorage({safeStorage,dataRoot,platform=process.platform}) {
  const file=path.join(dataRoot,'desktop-sdk.credentials.enc');
  function supported() {
    try {
      // Electron's Linux basic_text fallback is not an OS-protected secret store.
      return safeStorage.isEncryptionAvailable() &&
        (platform==='win32'||platform==='darwin'||['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend?.()));
    } catch {return false;}
  }
  function metadata() {return {supported:supported(),remembered:fs.existsSync(file)};}
  function clear() {fs.rmSync(file,{force:true});return metadata();}
  function save(value) {
    if(!supported()||!valid(value))throw new Error('OS credential storage unavailable or invalid');
    const encrypted=safeStorage.encryptString(JSON.stringify(value));
    if(!Buffer.isBuffer(encrypted)||encrypted.length===0)throw new Error('OS encryption failed');
    const tmp=path.join(dataRoot,`.desktop-sdk.credentials.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tmp,encrypted,{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file);
    } finally {fs.rmSync(tmp,{force:true});}
    return metadata();
  }
  function load() {
    const status=metadata();
    if(!status.supported||!status.remembered) return status;
    try{
      const stats=fs.statSync(file);
      if(!stats.isFile()||stats.size>65536)throw new Error('Invalid encrypted credential');
      const value=JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      if(!valid(value))throw new Error('Invalid credential');
      return {...status,credential:value};
    }catch{return {...status,unreadable:true};}
  }
  return {metadata,save,load,clear};
}
module.exports={createCredentialStorage};
