'use strict';
// With sandbox/contextIsolation enabled, expose only five narrowly scoped
// operations, not the ipcRenderer, filesystem, shell or arbitrary channels.
const {contextBridge,ipcRenderer}=require('electron');
if(process.isMainFrame) contextBridge.exposeInMainWorld('workasisDesktopSettings',Object.freeze({
  getZoom:()=>ipcRenderer.invoke('display-settings:get'),
  setZoom:value=>ipcRenderer.invoke('display-settings:set',value),
  subscribeZoom:callback=>{
    const listener=(_event,value)=>callback(value);
    ipcRenderer.on('display-settings:changed',listener);
    return ()=>ipcRenderer.removeListener('display-settings:changed',listener);
  },
  pickDirectory:current=>ipcRenderer.invoke('display-settings:pick-directory',current),
  openDataFolder:()=>ipcRenderer.invoke('display-settings:open-data-folder')
}));
