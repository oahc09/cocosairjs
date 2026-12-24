import {createServer,request} from 'node:http';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,rmSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {mountAssets,resourceResponse,digest} from './local-resource-contract.mjs';
import {createSaveSlots} from './save-slot.mjs';
import {createHostDispatcher,createGamePort,validProgress,migrateProgress,earnPoints} from './game-platform.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE);
const bundle=path.resolve(process.argv[2]),wasm=path.resolve(process.argv[3]),starterMain=path.resolve(process.argv[4]);
const root=mkdtempSync(path.join(os.tmpdir(),'cocosair-commercial-d05-'));
mkdirSync(path.join(root,'node_modules/cocosair/build/npm'),{recursive:true});mkdirSync(path.join(root,'src'));mkdirSync(path.join(root,'wasm'));
const importmap='{ "imports": { "cocosair": "/node_modules/cocosair/build/npm/cocosair.module.js" } }';
const mapHash=createHash('sha256').update(importmap).digest('base64');
writeFileSync(path.join(root,'index.html'),'<meta charset="utf-8"><title>Commercial SDK D05 witness</title><style>html,body,canvas{width:100%;height:100%;margin:0;display:block}</style><script type="importmap">'+importmap+'</script><canvas id="GameCanvas"></canvas><script type="module" src="/witness.mjs"></script>');
copyFileSync(starterMain,path.join(root,'src/main.mjs'));copyFileSync(new URL('./fixtures/witness.mjs',import.meta.url),path.join(root,'witness.mjs'));
copyFileSync(bundle,path.join(root,'node_modules/cocosair/build/npm/cocosair.module.js'));copyFileSync(wasm,path.join(root,'wasm/draco_decoder.wasm'));
writeFileSync(path.join(root,'worker.mjs'),"const m=await WebAssembly.compileStreaming(fetch('/wasm/draco_decoder.wasm'));postMessage({exports:WebAssembly.Module.exports(m).length,imports:WebAssembly.Module.imports(m).length});");
writeFileSync(path.join(root,'private.txt'),'not served');
copyFileSync(new URL('./game-platform.mjs',import.meta.url),path.join(root,'game-platform.mjs'));copyFileSync(new URL('./web-save.mjs',import.meta.url),path.join(root,'web-save.mjs'));
const ids=['game-platform.mjs','web-save.mjs','index.html','src/main.mjs','witness.mjs','node_modules/cocosair/build/npm/cocosair.module.js','wasm/draco_decoder.wasm','worker.mjs'];
const records=ids.map(id=>{const bytes=readFileSync(path.join(root,id));return {id,size:bytes.length,sha256:digest(bytes)}});
const mount=mountAssets(root,records);const requests=[];let host;
const csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-"+mapHash+"'; style-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const server=createServer((req,res)=>{const r=resourceResponse(mount,{method:req.method,target:req.url,host:req.headers.host,allowedHost:host,origin:req.headers.origin,fetchSite:req.headers['sec-fetch-site']});requests.push({target:req.url,method:req.method,status:r.status,contentType:r.headers['Content-Type']});res.writeHead(r.status,{...r.headers,'Content-Security-Policy':csp});res.end(r.body)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));host='127.0.0.1:'+server.address().port;const origin='http://'+host;
function raw(target,headers={},method='GET'){return new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:server.address().port,method,path:target,headers},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));});req.on('error',reject);req.end();});}
let browser;
try{
 const negatives={};for(const [name,route,H,method] of [['unknown','/private.txt',{},'GET'],['dot-path','/src/../private.txt',{},'GET'],['encoded','/src/%2e%2e/private.txt',{},'GET'],['cross-origin','/index.html',{origin:'https://example.invalid'},'GET'],['wrong-host','/index.html',{host:'example.invalid'},'GET'],['post','/index.html',{},'POST']]){
  const r=await raw(route,H,method);assert.equal(r.status,{unknown:404,'dot-path':400,encoded:400,'cross-origin':403,'wrong-host':403,post:405}[name]);assert.equal(r.bytes.length,0);negatives[name]=r.status;
 }
 const head=await raw('/wasm/draco_decoder.wasm',{},'HEAD');assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(head.headers['content-type'],'application/wasm');
 browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:640,height:480},deviceScaleFactor:1});const errors=[],external=[];
 page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(!r.url().startsWith(origin))external.push(r.url())});
 await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await page.goto(origin+'/index.html',{waitUntil:'load',timeout:120000});
 await page.waitForFunction(()=>window.witness?.appStarted==='Main',null,{timeout:120000,polling:1000});const before=await page.evaluate(()=>witness);
 assert.deepEqual(before.output,[[20,60,120,255],[20,60,120,255],[20,60,120,255]]);assert.equal(before.error,0);
 const worker=await page.evaluate(()=>new Promise((resolve,reject)=>{const w=new Worker('/worker.mjs',{type:'module'});w.onmessage=e=>{w.terminate();resolve(e.data)};w.onerror=e=>{w.terminate();reject(new Error(e.message))};setTimeout(()=>{w.terminate();reject(Error('worker timeout'))},30000)}));assert.ok(worker.exports>0);
 const auth={origin:'app://game',id:'trusted-window'},nodeSaveDir=path.join(root,'node-saves');mkdirSync(nodeSaveDir);
 const nodeAdapter=createSaveSlots(nodeSaveDir,{validate:validProgress,migrate:migrateProgress});
 const dispatch=createHostDispatcher({adapter:nodeAdapter,allowedOrigin:auth.origin,allowedSender:auth.id,validatePayload:validProgress});
 const port=createGamePort(m=>dispatch(m,auth));const nativeRewards=[];
 for(const n of [42,60,11])nativeRewards.push(await earnPoints(port,n));
 const webRewards=await page.evaluate(async()=>{
  const {createWebSaveSlots}=await import('/web-save.mjs'),{createHostDispatcher,createGamePort,validProgress,migrateProgress,earnPoints}=await import('/game-platform.mjs');
  const auth={origin:location.origin,id:'web'},adapter=createWebSaveSlots(localStorage,{validate:validProgress,migrate:migrateProgress});
  const invoke=createHostDispatcher({adapter,allowedOrigin:auth.origin,allowedSender:auth.id,validatePayload:validProgress});
  const port=createGamePort(m=>invoke(m,auth));const rewards=[];
  for(const n of [42,60,11])rewards.push(await earnPoints(port,n));return rewards;
 });
 assert.deepEqual(webRewards,nativeRewards);
 // Real browser reload retains last generation; damage only the current fixture slot.
 await page.reload({waitUntil:'load',timeout:120000});await page.waitForFunction(()=>window.witness?.appStarted==='Main',null,{timeout:120000,polling:1000});
 const recovered=await page.evaluate(async()=>{
  const {createWebSaveSlots}=await import('/web-save.mjs'),{validProgress,migrateProgress}=await import('/game-platform.mjs');
  const adapter=createWebSaveSlots(localStorage,{validate:validProgress,migrate:migrateProgress});
  const current=await adapter.load('slot1');
  localStorage.setItem('air-commercial-v1:slot1:current','corrupt fixture');
  const fallback=await adapter.load('slot1');return {current,fallback};
 });
 assert.equal(recovered.current.payload.points,113);assert.equal(recovered.current.revision,3);assert.equal(recovered.fallback.payload.points,102);assert.equal(recovered.fallback.revision,2);
 const remote=await page.evaluate(async()=>{try{await fetch('https://example.invalid/probe');return 'unexpected success'}catch{return 'blocked'}});
 assert.equal(remote,'blocked');const after=await page.evaluate(()=>witness);assert.deepEqual(after.output,before.output);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({scope:'Linux loopback resource adapter; software GPU, not Windows desktop IPC/Steam',assetCount:mount.count,manifest:records,negatives,head:{status:head.status,type:head.headers['content-type']},before,worker,nativeRewards,webRewards,recovered,remote,after,externalRequestsObserved:external,errors,requests},null,2));
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(root,{recursive:true,force:true});}
