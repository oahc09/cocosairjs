const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('commercial',Object.freeze({
 sandboxed:process.sandboxed===true,contextIsolated:process.contextIsolated===true,
 load:slot=>ipcRenderer.invoke('commercial-save',{op:'load',slot}),
 save:(slot,payload)=>ipcRenderer.invoke('commercial-save',{op:'save',slot,payload}),
}));
