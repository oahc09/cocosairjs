import {classifyWindowsGpu} from './windows-gpu-evidence.mjs';
import {app,BrowserWindow,ipcMain,protocol,session} from 'electron';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import path from 'node:path';import assert from 'node:assert/strict';
import {mountAssets,parseRequestTarget} from './local-resource-contract.mjs';
import {createHostDispatcher,validProgress,migrateProgress} from './game-platform.mjs';
import {createSaveSlots} from './save-slot.mjs';
const appDir=path.dirname(fileURLToPath(import.meta.url)),dataDir=process.env.AIR_HOST_WITNESS_DATA||path.join(app.getPath('userData'),'host-witness');
const runMode=process.env.AIR_HOST_WITNESS_MODE||(existsSync(path.join(dataDir,'saves/slot1/current.json'))||existsSync(path.join(dataDir,'saves/slot1/backup.json'))?'restore':'first');
mkdirSync(dataDir,{recursive:true});app.setPath('userData',dataDir);app.setPath('cache',path.join(dataDir,'cache'));
protocol.registerSchemesAsPrivileged([{scheme:'airapp',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
const expected='airapp://game/index.html',auth='airapp://game';
const importmap='{ "imports": { "cocosair": "/node_modules/cocosair/build/npm/cocosair.module.js" } }';
const mapHash=createHash('sha256').update(importmap).digest('base64');
const csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-"+mapHash+"'; style-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'self'; frame-src 'none'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const events=[],denied=[],saveReceipts=[];let win,rogue;
function waitFor(test,timeout=60000){return new Promise(async(resolve,reject)=>{const start=Date.now();while(Date.now()-start<timeout){try{const value=await test();if(value)return resolve(value)}catch{}await new Promise(r=>setTimeout(r,100));}reject(Error('timed out waiting for SDK witness'));})}
function windowFor(){
 const w=new BrowserWindow({width:640,height:480,useContentSize:true,show:true,webPreferences:{offscreen:process.platform!=='win32',sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,preload:path.join(appDir,'preload.cjs'),backgroundThrottling:false}});
 w.webContents.setWindowOpenHandler(details=>{denied.push({kind:'window-open',url:details.url});return {action:'deny'}});
 w.webContents.on('will-navigate',(e,url)=>{if(url!==expected){denied.push({kind:'navigation',url});e.preventDefault()}});
 w.webContents.on('render-process-gone',(_e,details)=>events.push({kind:'renderer-gone',details}));
 return w;
}
app.whenReady().then(async()=>{
 const m=mountAssets(path.join(appDir,'resources'),JSON.parse(readFileSync(path.join(appDir,'manifest.json'),'utf8')));
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
 session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,cb)=>{let accepted=false;try{const u=new URL(details.url);accepted=u.protocol==='airapp:'&&u.hostname==='game'}catch{}if(!accepted)denied.push({kind:'external-request',url:details.url});cb({cancel:!accepted})});
 protocol.handle('airapp',request=>{
  let u;try{u=new URL(request.url)}catch{return new Response('',{status:400})}
  const headers={'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'};
  if(u.hostname!=='game'||u.username||u.password||u.port||u.search||u.hash)return new Response('',{status:400,headers});
  if(!['GET','HEAD'].includes(request.method))return new Response('',{status:405,headers});
  const id=parseRequestTarget(u.pathname),asset=id&&m.get(u.pathname);if(!asset)return new Response('',{status:404,headers});
  return new Response(request.method==='HEAD'?null:asset.bytes,{headers:{...headers,'Content-Type':asset.type,'Content-Length':String(asset.bytes.length)}});
 });
 const saveRoot=path.join(dataDir,'saves');mkdirSync(saveRoot,{recursive:true});const adapter=createSaveSlots(saveRoot,{validate:validProgress,migrate:migrateProgress});
 win=windowFor();const senderId=win.webContents.id,dispatch=createHostDispatcher({adapter,allowedOrigin:auth,allowedSender:senderId,validatePayload:validProgress});
 ipcMain.handle('commercial-save',async(e,message)=>{
  const trusted=e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame?.url===expected;
  if(!trusted){denied.push({kind:'ipc-sender',id:e.sender.id});return {ok:false,error:'denied'}}
  const reply=await dispatch(message,{id:e.sender.id,origin:auth});
  if(message?.op==='save'&&reply.ok)saveReceipts.push({revision:reply.value.revision,version:reply.value.version,directoryFlush:reply.value.directoryFlush});return reply;
 });
 await win.loadURL(expected);
 const before=await waitFor(()=>win.webContents.executeJavaScript("window.witness?.appStarted==='Main'?window.witness:null"));
 console.log('HOST_METRICS='+JSON.stringify({content:win.getContentSize(),dom:await win.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})'),before}));
 assert.ok(before.width>=100&&before.height>=100,'framebuffer not sized');
 let windowsGpu;
 if(process.platform==='win32'){
  windowsGpu=classifyWindowsGpu(before.gpu,await app.getGPUInfo('complete'));
  console.log('WINDOWS_GPU_EVIDENCE='+JSON.stringify({renderer:before.gpu,...windowsGpu}));
  assert.equal(windowsGpu.status,'hardware-candidate','Windows hardware GPU witness unavailable');
 }
 assert.deepEqual(before.output,[[20,60,120,255],[20,60,120,255],[20,60,120,255]]);
 const r11=m.get('/r11-asset-witness.mjs')?await win.webContents.executeJavaScript("import('/r11-asset-witness.mjs').then(m=>m.runR11AssetWitness())"):null;
 if(r11){
  console.log('R11_ASSETS='+JSON.stringify(r11));
  assert.equal(r11.secure,true);assert.equal(r11.origin,auth);assert.equal(r11.crypto,'function');
  assert.deepEqual(r11.order,['image','level']);assert.deepEqual(r11.i18n,['开始','2 items','Play']);
  assert.deepEqual(r11.image,{native:true,width:4,height:4,ref:1});assert.deepEqual(r11.json,{native:true,level:2});
  assert.equal(r11.corrupt,'AIR_E_MANIFEST');assert.match(r11.missing,/HTTP 404/);assert.equal(r11.invalidDecode,'AIR_E_LOAD_FAILED');
  assert.equal(r11.bankSize,2);assert.deepEqual(r11.cleanup,{size:0,inFlight:0});assert.equal(r11.glError,0);
  assert.deepEqual(r11.pixels,[[255,0,0,255],[0,255,0,255],[255,0,255,255],[0,255,255,255],[128,128,128,255],[255,255,255,255],[0,0,0,255],[128,0,0,255],[128,128,0,255],[0,128,128,255],[200,200,200,255],[60,60,60,255],[255,255,0,255],[0,0,255,255],[160,82,45,255],[0,128,0,255]]);
 }
 if(runMode==='restore'){
  const restored=await win.webContents.executeJavaScript("commercial.load('slot1')");
  assert.equal(restored.value.payload.points,113);assert.equal(restored.value.revision,3);
  const state=await win.webContents.executeJavaScript("({sandboxed:commercial.sandboxed,contextIsolated:commercial.contextIsolated})");assert.deepEqual(state,{sandboxed:true,contextIsolated:true});
  const report={version:process.versions.electron,before,windowsGpu,restored,state,events,assets:m.count,r11,gpuFeatureStatus:app.getGPUFeatureStatus()};writeFileSync(path.join(dataDir,'host-restart.json'),JSON.stringify(report,null,2));console.log('HOST_RESTART='+JSON.stringify(report));
  app.exit(0);return;
 }
 if(process.env.AIR_HOST_WITNESS_PNG){const shot=await win.webContents.capturePage();assert.ok(!shot.isEmpty());writeFileSync(process.env.AIR_HOST_WITNESS_PNG,shot.toPNG());}
 const result=await win.webContents.executeJavaScript(`(async()=>{const {createGamePort,earnPoints}=await import('/game-platform.mjs');const port=createGamePort(m=>m.op==='load'?commercial.load(m.slot):commercial.save(m.slot,m.payload));const rewards=[];for(const n of [42,60,11])rewards.push(await earnPoints(port,n));const invalid=await commercial.load('../private');const worker=await new Promise((resolve,reject)=>{const w=new Worker('/worker.mjs',{type:'module'});w.onmessage=e=>{w.terminate();resolve(e.data)};w.onerror=()=>reject(Error('worker error'));});return {rewards,invalid,worker,requireType:typeof require,processType:typeof process,sandboxed:commercial.sandboxed,contextIsolated:commercial.contextIsolated}})()`);
 assert.deepEqual(result.rewards,[{points:42,level:1},{points:102,level:2},{points:113,level:2}]);assert.equal(result.invalid.ok,false);assert.ok(result.worker.exports>0);assert.equal(result.requireType,'undefined');assert.equal(result.processType,'undefined');assert.equal(result.sandboxed,true);assert.equal(result.contextIsolated,true);
 rogue=windowFor();await rogue.loadURL('airapp://game/rogue.html');const reject=await rogue.webContents.executeJavaScript("commercial.load('slot1')");assert.deepEqual(reject,{ok:false,error:'denied'});rogue.destroy();rogue=null;
 await win.webContents.executeJavaScript("window.open('https://example.invalid/window');location.assign('https://example.invalid/navigation');true");await new Promise(r=>setTimeout(r,400));assert.equal(win.webContents.getURL(),expected);
 const reloaded=new Promise(r=>win.webContents.once('did-finish-load',r));win.reload();await reloaded;const ready=await waitFor(()=>win.webContents.executeJavaScript("window.witness?.appStarted==='Main'?window.witness:null"));
 const restored=await win.webContents.executeJavaScript("commercial.load('slot1')");assert.equal(restored.value.payload.points,113);assert.equal(restored.value.revision,3);assert.deepEqual(ready.output,before.output);
 assert.equal(saveReceipts.length,3);assert.ok(saveReceipts.every(x=>typeof x.directoryFlush==='boolean'));
 const report={version:process.versions.electron,chromium:process.versions.chrome,sandbox:win.webContents.getLastWebPreferences().sandbox,before,windowsGpu,result,rejectedSender:reject,restored,denied,events,saveReceipts,assets:m.count,r11,gpuFeatureStatus:app.getGPUFeatureStatus()};writeFileSync(path.join(dataDir,'host-result.json'),JSON.stringify(report,null,2));console.log('HOST_RESULT='+JSON.stringify(report));
 app.exit(0);
}).catch(e=>{console.error('HOST_FAILURE',e);try{writeFileSync(path.join(dataDir,'host-failure.txt'),String(e))}catch{}app.exit(1)});
