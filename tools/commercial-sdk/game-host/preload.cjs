const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('commercialCampaign',Object.freeze({
 sandboxed:process.sandboxed===true,contextIsolated:process.contextIsolated===true,
 load:()=>ipcRenderer.invoke('commercial-campaign',{op:'load'}),
 save:payload=>ipcRenderer.invoke('commercial-campaign',{op:'save',payload}),
 quit:()=>ipcRenderer.invoke('commercial-campaign',{op:'quit'}),
}));
