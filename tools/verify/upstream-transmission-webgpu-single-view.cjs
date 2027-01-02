const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/transmission-webgpu-single-view');
async function main(){
 const bundle=path.join(sdk,'cocosair.module.js'),sourceBinding=verifySourceBinding(root,bundle);assert(sourceBinding.matches,JSON.stringify(sourceBinding));
 const routes=new Map([['/fixture.mjs',path.join(dir,'probe.mjs')],['/vendor/custom-effects.json',path.join(root,'vendor/builtin-source/generated/custom-effects.json')],['/vendor/custom-layout.bin',path.join(root,'vendor/builtin-source/generated/custom-layout.bin')]]);
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(p==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="384" height="256"></canvas></div></div><script type="module" src="/fixture.mjs"></script>');
  let f=routes.get(p);
  if(p.startsWith('/build/')){f=path.resolve(sdk,p.slice(7));if(!f.startsWith(sdk+path.sep))f=null;}
  if(!f||!fs.existsSync(f)||!fs.statSync(f).isFile())return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':f.endsWith('.json')?'application/json':f.endsWith('.bin')?'application/octet-stream':f.endsWith('.wasm')?'application/wasm':'text/javascript'});fs.createReadStream(f).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 const uri='http://127.0.0.1:'+server.address().port;
 const cases=process.env.AIR_GPU_TX_SCALE==='1'?[['gl2-scale10','count=10'],['webgpu-scale10','gpu=1&opt=1&count=10'],['gl2-scale100','count=100'],['webgpu-scale100','gpu=1&opt=1&count=100']]:process.env.AIR_GPU_TX_OPTICAL==='1'?[['gl2-optical','optical=1'],['webgpu-optical','gpu=1&opt=1&optical=1']]:[['gl2-control',''],['webgpu-default','gpu=1'],['webgpu-opt','gpu=1'+(process.env.AIR_GPU_TX_OPT==='1'?'&opt=1':'')]];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader']});
  const rows={};
  for(const [name,q] of cases){const page=await browser.newPage({viewport:{width:384,height:256}}),errors=[];
    page.on('pageerror',e=>{errors.push(e.message);void page.evaluate(s=>window.taauError=s,e.message).catch(()=>{});});
    page.on('console',m=>{if(m.type()==='error')console.error(name,m.text().slice(0,600));});
    await page.route('**/*',r=>r.request().url().startsWith(uri+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
    await page.goto(uri+'/?'+q);await page.waitForFunction(()=>!!window.taauReceipt||!!window.taauError,undefined,{timeout:90000});
    const result=await page.evaluate(()=>({receipt:window.taauReceipt,error:window.taauError,shots:window.shots}));
    if(result.shots&&process.env.AIR_ARTIFACT_DIR){fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});for(const [k,v] of Object.entries(result.shots))fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,name+'-'+k+'.png'),Buffer.from(v.split(',')[1],'base64'));}
    delete result.shots;rows[name]={...result,errors};await page.close();
  }
  console.log(JSON.stringify({chromium:browser.version(),sdkSha256:crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),sourceBinding,scope:cases.map(([name])=>name),rows},null,2));
  for(const [name,r] of Object.entries(rows)){
   assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);assert(r.receipt.custom);assert.equal(r.receipt.gpu,!name.startsWith('gl2'));assert.equal(r.receipt.validation,null);
   const x=r.receipt,by=Object.fromEntries(x.rows.map(v=>[v.name,v]));
   if(x.count>1){
    assert.equal(x.parseError,null,name+' required glass parsed');assert.equal(x.liveMaterials,x.count,name+' distinct real live materials');
    assert(x.allBound&&x.externalRestored&&x.extraRestored,name+' shared texture and genuine retirement');
    assert.equal(by['shared-scale'].captureHash,by['opaque-control-green'].captureHash,name+' all surfaces excluded from single capture');
    assert.equal(x.measurements.length,8);
    for(const m of x.measurements){
     assert(m.drawCalls>x.count&&m.elapsedMs>0,name+' real observed draw calls and elapsed');
     assert.equal(m.graph.filter(q=>q.label==='AirTransmissionCapture').length,1,name+' one actual capture camera graph per frame');
    }
    continue;
   }
   if(x.optical){
    assert.equal(x.configError,null,name+' no config errors');assert.equal(x.parseError,null,name+' legally required volume/dispersion parsed');
    assert(x.opticalMacros.USE_AIR_TRANSMISSION&&x.opticalMacros.USE_AIR_DISPERSION,name+' actual optical shader variants');
    const baseline=by['volume-clear-no-disp'];
    for(const [caseName,diff] of Object.entries(x.comparisons)){
     assert(by[caseName].bound&&by[caseName].captureHash===baseline.captureHash,name+' same captured pattern '+caseName);
     if(caseName.endsWith('restored'))assert.equal(diff.changed,0,name+' exact reset');
     else {assert(diff.windowChanged>20&&diff.max>4,name+' actual local optical change '+caseName);assert.equal(diff.outsideChanged,0,name+' outside glass unchanged '+caseName);}
    }
    assert(x.terminalRestored,name+' external restore');continue;
   }
   assert(by['opaque-control-green'].capture[1]>150&&by['opaque-control-green'].main[1]>150,name+' true opaque control');
   assert.equal(x.configError,null,name+' no configure errors');
   if(name==='webgpu-default'){assert.equal(x.parseError?.code,'GLTF_DEVICE_UNSUPPORTED',name+' unchanged explicit unsupported default');continue;}
   assert.equal(x.parseError,null,name+' required glass parsed');
   for(const name of ['glass-green','glass-blue','glass-blue-resized','same-material-glass-again','green-restored-blue'])assert(by[name].bound,name+' actual texture identity');
   assert(by['glass-green'].main[1]>by['glass-green'].main[2]+40,name+' actual transmitted green');
   assert(by['glass-blue'].main[2]>by['glass-blue'].main[1]+40,name+' actual transmitted blue');
   assert.deepEqual(by['glass-green'].captureHash,by['opaque-control-green'].captureHash,name+' no recursive glass capture');
   assert.deepEqual(by['glass-blue-resized'].size,[112,80]);
   assert.equal(x.opaqueTransmitting,false,name+' actual optical macro disabled');
   assert(x.opaqueExternalRestored&&!by['same-material-now-opaque'].bound,name+' opaque releases borrowed texture');
   assert.notEqual(by['same-material-now-opaque'].captureHash,by['glass-blue-resized'].captureHash,name+' opaque enters capture');
   assert.equal(by['same-material-glass-again'].captureHash,by['glass-blue-resized'].captureHash,name+' rearmed glass excluded again');
   assert.equal(by['same-material-glass-again'].mainHash,by['glass-blue-resized'].mainHash,name+' rearmed optical appearance');assert(x.externalRestored&&x.terminalRestored,name+' external texture restored');
   if(name==='webgpu-opt'){
    assert(x.overlapRejected?.includes('overlapping deferred camera'),name+' second camera rejected');
    assert(x.secondCaptureRejected?.includes('multiple captures'),name+' simultaneous capture rejected');
    assert(x.originalPreserved,name+' original capture identity preserved');
    assert.equal(by['single-view-preserved'].mainHash,by['green-restored-blue'].mainHash,name+' original optical appearance preserved');
   }
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
