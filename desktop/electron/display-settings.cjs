'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { localUrl } = require('./local-origin.cjs');

const SCALES = Object.freeze([100,115,125,150]);
const DEFAULT_SCALE = 115;
function createDisplayPreference(dataRoot) {
  const file = path.join(dataRoot,'display-settings.json');
  let scale = DEFAULT_SCALE;
  try {
    const stored = JSON.parse(fs.readFileSync(file,'utf8'));
    if (SCALES.includes(stored.scale)) scale = stored.scale;
  } catch { /* fresh or corrupt preference: keep the readable default */ }
  return {
    get: () => scale,
    set(value) {
      if (!SCALES.includes(value)) throw new Error('不支持的界面缩放比例');
      if (value===scale) return scale;
      const temp=path.join(dataRoot, '.display-settings.'+randomUUID()+'.tmp');
      try {
        fs.writeFileSync(temp,JSON.stringify({scale:value}),{mode:0o600,flag:'wx'});
        fs.renameSync(temp,file);
      } finally { fs.rmSync(temp,{force:true}); }
      scale=value;
      return scale;
    }
  };
}
function stepScale(current,direction) {
  const index = SCALES.indexOf(current);
  return SCALES[Math.max(0,Math.min(SCALES.length-1,(index<0?1:index)+direction))];
}
function authorizedSender(win,event) {
  const frame=event.senderFrame;
  const top=win.webContents.mainFrame;
  return event.sender===win.webContents && frame && top &&
    frame.processId===top.processId && frame.routingId===top.routingId && !!localUrl(frame.url);
}
function installDisplaySettings({win,dataRoot,selfTest=false}) {
  const {ipcMain,dialog,shell}=require('electron');
  const preference=createDisplayPreference(dataRoot);
  const contents=win.webContents;
  const apply=()=>{ if(!contents.isDestroyed()) contents.setZoomFactor(preference.get()/100); };
  const publish=()=>{ if(!contents.isDestroyed() && localUrl(contents.getURL())) contents.send('display-settings:changed',preference.get()); };
  const set=value=>{ const next=preference.set(value); apply(); publish(); return next; };
  const safeMenuSet=value=>{try{set(value);}catch{dialog.showErrorBox('无法调整界面大小','无法保存本机显示设置，请检查数据目录权限。');}};
  apply();
  contents.on('did-finish-load',()=>{apply();publish();});
  const services={
    'display-settings:get':()=>preference.get(),
    'display-settings:set':(_event,value)=>set(value),
    'display-settings:pick-directory':async(_event,current)=>{
      const options={title:'选择 WorkAsis 笔记目录',properties:['openDirectory','createDirectory']};
      if(typeof current==='string'&&current.length<=4096&&path.isAbsolute(current))options.defaultPath=current;
      else options.defaultPath=path.join(dataRoot,'vault');
      if(selfTest){
        // Exercise real renderer-to-main IPC and constrained chooser contract;
        // CI never manipulates the operator's actual filesystem picker.
        const selected=path.join(dataRoot,'桌面选择目录');
        fs.mkdirSync(selected,{recursive:true});
        fs.writeFileSync(path.join(dataRoot,'directory-picker-receipt.json'),JSON.stringify(options));
        return {canceled:false,path:selected};
      }
      const result=await dialog.showOpenDialog(win,options);
      return result.canceled||result.filePaths.length!==1?{canceled:true}:{canceled:false,path:result.filePaths[0]};
    },
    'display-settings:open-data-folder':async()=>{
      if(selfTest){fs.writeFileSync(path.join(dataRoot,'data-folder-receipt.txt'),dataRoot);return {ok:true};}
      const error=await shell.openPath(dataRoot);
      if(error)throw new Error('无法打开本机数据文件夹');
      return {ok:true};
    }
  };
  for(const [channel,handler] of Object.entries(services)) ipcMain.handle(channel,(event,...args)=>{
    if(!authorizedSender(win,event))throw new Error('仅 WorkAsis 主窗口可使用本机显示设置');
    return handler(event,...args);
  });
  win.on('closed',()=>{for(const channel of Object.keys(services))ipcMain.removeHandler(channel);});
  contents.on('before-input-event',(event,input)=>{
    if(input.type!=='keyDown'||(!input.control&&!input.meta)||input.alt)return;
    const key=input.key;
    if(key==='0'){event.preventDefault();safeMenuSet(DEFAULT_SCALE);}
    else if(key==='+'||key==='='){event.preventDefault();safeMenuSet(stepScale(preference.get(),1));}
    else if(key==='-'){event.preventDefault();safeMenuSet(stepScale(preference.get(),-1));}
  });
  return {menuItems:[
    {label:'放大界面 (Ctrl +)',click:()=>safeMenuSet(stepScale(preference.get(),1))},
    {label:'缩小界面 (Ctrl -)',click:()=>safeMenuSet(stepScale(preference.get(),-1))},
    {label:'恢复推荐大小 115% (Ctrl 0)',click:()=>safeMenuSet(DEFAULT_SCALE)}
  ]};
}
module.exports={SCALES,DEFAULT_SCALE,createDisplayPreference,stepScale,authorizedSender,installDisplaySettings};
