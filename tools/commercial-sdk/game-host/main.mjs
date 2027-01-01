import {app,BrowserWindow,ipcMain,protocol,session} from 'electron';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {mountAssets,parseRequestTarget} from './local-resource-contract.mjs';
import {createSaveSlots} from './save-slot.mjs';
import {createRuneCampaign} from './resources/rules/rune-expedition-run.js';
const root=path.dirname(fileURLToPath(import.meta.url)),testMode=process.env.AIR_GAME_TEST==='1',dataDir=process.env.AIR_GAME_TEST_DATA&&testMode?path.resolve(process.env.AIR_GAME_TEST_DATA):path.join(app.getPath('userData'),'rune-expedition');
fs.mkdirSync(dataDir,{recursive:true});app.setPath('userData',dataDir);app.setPath('cache',path.join(dataDir,'cache'));
protocol.registerSchemesAsPrivileged([{scheme:'airapp',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
const expected='airapp://game/index.html',events=[],receipts=[];
const csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; font-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
function valid(p){try{return !!p&&p.schema===1&&typeof p.seed==='number'&&typeof p.archetype==='string'&&Array.isArray(p.commands)&&p.commands.length<=4096&&!!createRuneCampaign(p.seed,p.archetype,p)}catch{return false}}
let win,closing=false;function waitFor(fn,ms=120000){return new Promise(async(resolve,reject)=>{const start=Date.now();while(Date.now()-start<ms){try{const value=await fn();if(value)return resolve(value)}catch{}await new Promise(r=>setTimeout(r,150))}reject(Error('native game readiness timeout'))})}
app.whenReady().then(async()=>{
 const mounted=mountAssets(path.join(root,'resources'),JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'))),saveRoot=path.join(dataDir,'saves');fs.mkdirSync(saveRoot,{recursive:true});const slots=createSaveSlots(saveRoot,{version:1,validate:valid});
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,cb)=>{let accepted=false;try{const u=new URL(details.url);accepted=u.protocol==='airapp:'&&u.hostname==='game'||u.protocol==='blob:'&&u.pathname.startsWith('airapp://game/')}catch{}if(!accepted)events.push({kind:'external-denied',url:details.url});cb({cancel:!accepted})});
 protocol.handle('airapp',request=>{
  let u;try{u=new URL(request.url)}catch{return new Response('',{status:400})}
  const headers={'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'};
  if(u.hostname!=='game'||u.username||u.password||u.port||u.search||u.hash)return new Response('',{status:400,headers});
  if(!['GET','HEAD'].includes(request.method))return new Response('',{status:405,headers});
  const id=parseRequestTarget(u.pathname),a=id&&mounted.get(u.pathname);if(!a)return new Response('',{status:404,headers});
  return new Response(request.method==='HEAD'?null:a.bytes,{headers:{...headers,'Content-Type':a.type,'Content-Length':String(a.bytes.length)}})
 });
 win=new BrowserWindow({width:1280,height:720,useContentSize:true,show:true,webPreferences:{offscreen:testMode&&process.platform!=='win32',sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:testMode,preload:path.join(root,'preload.cjs'),backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(({url})=>{events.push({kind:'window-denied',url});return {action:'deny'}});
 win.webContents.on('will-navigate',(e,url)=>{if(url!==expected){events.push({kind:'navigation-denied',url});e.preventDefault()}});
 win.webContents.on('render-process-gone',(_e,d)=>events.push({kind:'renderer-gone',details:d}));
 ipcMain.handle('commercial-campaign',async(e,message)=>{
  if(e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||e.senderFrame?.url!==expected)return {ok:false,error:'denied'};
  if(!message||typeof message!=='object')return {ok:false,error:'invalid'};
  const keys=Object.keys(message);try{
   if(message.op==='load'&&keys.length===1)return {ok:true,value:slots.load('slot1')};
   if(message.op==='save'&&keys.length===2&&Object.hasOwn(message,'payload')&&valid(message.payload)){const r=slots.save('slot1',message.payload);receipts.push({...r,campaignRevision:message.payload.state.revision});return {ok:true,value:r}}
   if(message.op==='quit'&&keys.length===1){closing=true;setTimeout(()=>app.quit(),40);return {ok:true}}
   return {ok:false,error:'invalid'};
  }catch(e){return {ok:false,error:'storage-error'}}
 });
 win.on('closed',()=>{win=null});
 await win.loadURL(expected);
 if(testMode){
  let s=await waitFor(()=>win.webContents.executeJavaScript("window.__ready&&__rune.inspect()"));if(s.campaignStore.mode!=='desktop-host')throw Error('actual desktop store not selected');
  const inspect=()=>win.webContents.executeJavaScript('__rune.inspect()');
  async function click(id){const a=await inspect(),p=a.controls[id];if(!p)throw Error('missing actual control '+id);await new Promise(r=>setTimeout(r,210));win.webContents.sendInputEvent({type:'mouseMove',x:p.x,y:p.y});win.webContents.sendInputEvent({type:'mouseDown',x:p.x,y:p.y,button:'left',clickCount:1});await new Promise(r=>setTimeout(r,85));win.webContents.sendInputEvent({type:'mouseUp',x:p.x,y:p.y,button:'left',clickCount:1});return waitFor(async()=>{const n=await inspect();return n.epoch>a.epoch&&!n.busy?n:null})}
  const old=slots.load('slot1');if(old){s=await click('resume');if(JSON.stringify(s.save)!==JSON.stringify(old.payload))throw Error('native restore differs from host file');}
  else{await click('new');s=await click('role-warden');const route=Object.keys(s.controls).find(k=>k.startsWith('route-'));if(!route)throw Error('native map unavailable');s=await click(route);if(s.save.state.revision!==1||s.save.state.phase!=='battle')throw Error('native route did not commit');}
  const saved=slots.load('slot1');if(!saved||JSON.stringify(saved.payload)!==JSON.stringify(s.save))throw Error('host file differs');
  const sec=await win.webContents.executeJavaScript("({origin:location.origin,require:typeof require,process:typeof process,sandboxed:commercialCampaign.sandboxed,contextIsolated:commercialCampaign.contextIsolated})");
  if(sec.require!=='undefined'||sec.process!=='undefined'||!sec.sandboxed||!sec.contextIsolated)throw Error('renderer sandbox failed');
  const reject=await win.webContents.executeJavaScript("commercialCampaign.save({schema:1,seed:1,commands:[]})");if(reject.ok)throw Error('invalid campaign accepted');
  const report={scope:'native Linux/Windows host witness; hardware and Steam separate',restored:!!old,save:saved,receipts,security:sec,mountedAssets:mounted.count,gpu:app.getGPUFeatureStatus(),events};
  if(process.env.AIR_GAME_TEST_PNG){const image=await win.webContents.capturePage();fs.writeFileSync(process.env.AIR_GAME_TEST_PNG,image.toPNG())}
  fs.writeFileSync(path.join(dataDir,old?'native-game-restart.json':'native-game-first.json'),JSON.stringify(report,null,2));console.log('GAME_HOST_PASS '+JSON.stringify({restored:!!old,campaignRevision:s.save.state.revision,hostRevision:saved.revision,security:sec,assets:mounted.count,receipts}));app.exit(0);
 }
}).catch(e=>{console.error('GAME_HOST_FAILURE',e);app.exit(1)});
app.on('window-all-closed',()=>app.quit());
