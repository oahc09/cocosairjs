const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/taau-runtime-webgpu');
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
 const cases=process.env.AIR_AUTO_ONLY==='1'?[['motion-none','mode=candidate&scale=1&motion=1&authored=none'],['motion-valid','mode=candidate&scale=1&motion=1&authored=valid'],['motion-auto','mode=candidate&scale=1&motion=1&authored=auto'],['motion-auto-sequence','mode=candidate&scale=.5&jitter=1&motion=1&authored=auto&sequence=1'],['motion-auto-unsupported','mode=candidate&scale=1&authored=auto&unsupported=1'],['motion-off-unsupported','mode=off&scale=1&authored=auto&unsupported=1'],['motion-auto-new','mode=candidate&scale=1&authored=auto&newObject=1'],['motion-off-new','mode=off&scale=1&authored=auto&newObject=1'],['motion-auto-blend','mode=candidate&scale=1&authored=auto&blend=1'],['motion-off-blend','mode=off&scale=1&authored=auto&blend=1'],['motion-auto-dual','mode=candidate&scale=.5&authored=auto&twoCamera=1'],['motion-auto-aux-only','mode=candidate&scale=.5&authored=auto&twoCamera=1&disableMain=1'],['motion-auto-perspective','mode=candidate&scale=1&authored=auto&perspective=1']]:process.env.AIR_EXPECT_RED==='1'?[['off-full','mode=off&scale=1'],['stock-full','mode=stock&scale=1'],['candidate-full','mode=candidate&scale=1'],['candidate-half','mode=candidate&scale=.5']]:[
 ['off-full','mode=off&scale=1'],['stock-full','mode=stock&scale=1'],['candidate-full','mode=candidate&scale=1'],['candidate-half','mode=candidate&scale=.5'],['candidate-two-thirds','mode=candidate&scale=.67'],['candidate-sequence','mode=candidate&scale=.5&jitter=1&motion=1&sequence=1'],['motion-none','mode=candidate&scale=1&motion=1&authored=none'],['motion-valid','mode=candidate&scale=1&motion=1&authored=valid'],['motion-wrong-depth','mode=candidate&scale=1&motion=1&authored=wrong-depth'],['candidate-bilinear-fsr','mode=candidate&scale=.5&filter=bilinear&fsr=1'],['stock-fsr-control','mode=stock&scale=.5&fsr=1'],['fallback-isolation','mode=candidate&scale=1&isolation=1'],['two-temporal','mode=candidate&scale=.5&twoCamera=1'],['aux-only-control','mode=candidate&scale=.5&twoCamera=1&disableMain=1']];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--use-webgpu-adapter=swiftshader','--use-vulkan=swiftshader','--enable-features=Vulkan','--disable-vulkan-surface','--enable-unsafe-webgpu']});
  const rows={};
  for(const [name,q] of cases){const page=await browser.newPage({viewport:{width:384,height:256}}),errors=[];
    page.on('pageerror',e=>{errors.push(e.message);void page.evaluate(s=>window.taauError=s,e.message).catch(()=>{});});
    page.on('console',m=>{if(m.type()==='error'||process.env.AIR_DIAGNOSTICS==='1'&&m.type()==='warning')console.error(name,m.text().slice(0,600));});
    await page.route('**/*',r=>r.request().url().startsWith(uri+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
    await page.goto(uri+'/?'+q+(process.env.AIR_DIAGNOSTICS==='1'?'&diagnostics=1':''));await page.waitForFunction(()=>!!window.taauReceipt||!!window.taauError,undefined,{timeout:90000});
    const result=await page.evaluate(()=>({receipt:window.taauReceipt,error:window.taauError,shots:window.shots}));
    if(result.shots&&process.env.AIR_ARTIFACT_DIR){fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});for(const [k,v] of Object.entries(result.shots))fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,name+'-'+k+'.png'),Buffer.from(v.split(',')[1],'base64'));}
    delete result.shots;rows[name]={...result,errors};await page.close();
  }
  console.log(JSON.stringify({chromium:browser.version(),sdkSha256:crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),sourceBinding,rows},null,2));
  for(const [name,r] of Object.entries(rows)){assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);assert(r.receipt.webgpu);assert(!r.receipt.validation,r.receipt.validation);assert(r.receipt.records.length>=2);}
  const frame=(n,i=1)=>rows[n].receipt.records[i],at=(n,x)=>frame(n).scan[x-69];
  if(process.env.AIR_AUTO_ONLY==='1'){
    const a=frame('motion-auto'),n=frame('motion-none'),v=frame('motion-valid');
    assert(a.status.active);assert.equal(a.status.motionReason,'native rigid raster');
    assert(a.autoMotion);const [revealed,moving]=a.autoMotion.at;
    assert(Math.abs(moving[0]+8/160)<.001&&Math.abs(moving[1])<.001&&Math.abs(moving[2]-4.975)<.015&&moving[3]===1,JSON.stringify(moving));
    assert(Math.abs(revealed[0])<.001&&revealed[3]===1,JSON.stringify(revealed));
    assert(at('motion-auto',81)>at('motion-none',81)+50,'actual automatic rigid raster retains moving-object history');
    assert(Math.abs(at('motion-auto',81)-at('motion-valid',81))<=2,'automatic vector agrees with independent authored control');
    assert.equal(a.uiHash,n.uiHash);assert.equal(a.uiHash,v.uiHash);
    const seq=rows['motion-auto-sequence'].receipt.records;
    const resolve=f=>f.draws.find(d=>d.camera==='main'&&d.passName?.startsWith('CameraTAAUResolve'));
    for(const [i,f] of seq.entries()){
      assert.equal(f.status.motionReason,'native rigid raster');assert(f.autoMotion,JSON.stringify(f.status));
      assert.deepEqual([f.autoMotion.width,f.autoMotion.height],f.extent.map(v=>Math.floor(v*f.scale)));
      assert.equal(resolve(f).params[2],[0,3,4,5,6].includes(i)?0:.9);
      if([0,3,4,5,6].includes(i))assert(f.autoMotion.at.every(v=>v[3]===-1),'invalid prior at first/cut/scale/resize '+i);
      assert.equal(f.uiHash,a.uiHash);
    }
    const bad=frame('motion-auto-unsupported');assert.equal(bad.status.motionReason,'unsupported-visible-geometry-or-device');assert.equal(resolve(bad).params[2],0);assert.equal(bad.autoMotion,null);
    assert.equal(bad.mainHash,frame('motion-off-unsupported').mainHash,'unsupported actual geometry has no invalid history');
    const fresh=frame('motion-auto-new');assert.equal(fresh.autoMotion.at[1][3],-1,'new actual rigid occluder has no prior identity');
    assert.equal(at('motion-auto-new',81),at('motion-off-new',81),'new visible rigid occluder rejects history');
    const blend=frame('motion-auto-blend');assert.equal(blend.status.motionReason,'unsupported-visible-geometry-or-device');assert.equal(resolve(blend).params[2],0);assert.equal(blend.mainHash,frame('motion-off-blend').mainHash);
    const dualAuto=rows['motion-auto-dual'].receipt.records,auxOnly=rows['motion-auto-aux-only'].receipt.records;
    for(const [i,f] of dualAuto.entries()){
      assert.equal(f.auxHash,auxOnly[i].auxHash,'actual aux independent output '+i);assert.deepEqual(f.auxAutoMotion,auxOnly[i].auxAutoMotion,'actual aux independent vectors '+i);
      if(i===2){assert.equal(f.auxAutoMotion,null);continue;}
      assert(f.distinctMotionTextures,'actual per-camera distinct resources '+i);assert.deepEqual([f.auxAutoMotion.width,f.auxAutoMotion.height],[107,64]);
    }
    const rapid=frame('motion-auto-perspective');assert(rapid.autoMotion&&rapid.oracle);
    for(let i=0;i<2;i++){const v=rapid.autoMotion.at[i],e=rapid.oracle[i];assert(Math.abs(v[0]-e[0])<.002&&Math.abs(v[1]-e[1])<.002&&Math.abs(v[2]-e[2])<.1&&v[3]===1,JSON.stringify({v,e}));}

    return;
  }
  assert(at('off-full',74)===0&&at('off-full',75)>200,'actual newly revealed far surface / adjacent same-depth bright control');
  if(process.env.AIR_EXPECT_RED==='1'){
    for(const n of ['candidate-full','candidate-half']) assert(!frame(n).status.active,'existing candidate should explicitly fallback');
  }else{
    assert(at('candidate-full',74)<5,'previous-depth reject actual trail');
    assert.equal(at('candidate-full',75),at('off-full',75),'newly revealed adjacent bright pixel must not retain wrong depth history');
    assert(frame('candidate-full').stableScan[2]>frame('off-full').stableScan[2]+50,'same-depth history retained; not a global feedback disable');
    const pass=(r,kind)=>r.draws.find(d=>d.camera==='main'&&d.passName?.startsWith(kind));
    for(const [k,extent] of [['candidate-full',[160,96]],['candidate-half',[80,48]],['candidate-two-thirds',[107,64]],['candidate-bilinear-fsr',[80,48]]]){
      const f=frame(k),d=pass(f,'CameraTAAUDepth'),q=pass(f,'CameraTAAUResolve');
      assert(f.status.active,k);assert.deepEqual([d.w,d.h],extent);assert.deepEqual([q.w,q.h],[160,96]);
      assert.equal(f.uiHash,frame('off-full').uiHash,'same native UI pixels '+k);assert(q.params[2]>.8,'valid prior depth feedback');
      assert.equal(pass(frame(k,0),'CameraTAAUResolve').params[2],0,'first frame seeds rather than history');
    }
    assert.equal(pass(frame('candidate-bilinear-fsr'),'CameraTAAUResolve').temporal[1],0);
    assert(!pass(frame('candidate-bilinear-fsr'),'CameraFSR_'),'no second FSR');assert(pass(frame('stock-fsr-control'),'CameraFSR_'),'stock FSR unaffected');
    assert(!frame('fallback-isolation').status.active&&frame('fallback-isolation').status.reason.includes('transparent isolation'));
    assert(at('motion-valid',81)>at('motion-none',81)+50,'authored actual object motion preserves history on moving object');
    assert.equal(at('motion-wrong-depth',81),at('motion-none',81),'wrong prior object depth rejects history');
    const seq=rows['candidate-sequence'].receipt.records;
    for(const [i,f] of seq.entries()){
      const q=pass(f,'CameraTAAUResolve'),d=pass(f,'CameraTAAUDepth');
      assert.equal(f.uiHash,frame('off-full').uiHash);assert.deepEqual([q.w,q.h],f.extent);
      assert.deepEqual([d.w,d.h],f.extent.map(v=>Math.floor(v*f.scale)));
      assert.equal(q.params[2],[0,3,4,5,6].includes(i)?0:.9,'first/cut/scale/resize feedback state '+i);
    }
    const dual=rows['two-temporal'].receipt.records,control=rows['aux-only-control'].receipt.records;
    const forCamera=(f,camera,kind)=>f.draws.find(d=>d.camera===camera&&d.passName?.startsWith(kind));
    for(const [i,f] of dual.entries()){
      assert.equal(f.auxHash,control[i].auxHash,'second-camera rendered output independent of first history '+i);
      const mainDepth=forCamera(f,'main','CameraTAAUDepth'),auxDepth=forCamera(f,'aux','CameraTAAUDepth');
      const mainResolve=forCamera(f,'main','CameraTAAUResolve'),auxResolve=forCamera(f,'aux','CameraTAAUResolve');
      assert(mainDepth&&mainResolve);assert.equal(mainResolve.params[2],i===0||i===1?0:.9);
      if(i===2){assert(!auxDepth&&!auxResolve);continue;}
      assert(auxDepth&&auxResolve);assert.deepEqual([mainDepth.w,mainDepth.h],[80,48]);assert.deepEqual([auxDepth.w,auxDepth.h],[107,64]);
      assert.notEqual(auxDepth.outputs[0],mainDepth.outputs[0]);assert.notEqual(auxResolve.outputs[0],mainResolve.outputs[0]);
      assert.equal(auxResolve.params[2],i===1?.9:0,'aux history survives other camera cut, restarts after disabled');
    }
    assert.notDeepEqual(pass(seq[1],'CameraTAAUResolve').params.slice(0,2),pass(seq[0],'CameraTAAUResolve').params.slice(0,2),'real jitter phase changes');
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
