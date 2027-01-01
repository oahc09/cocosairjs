const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/transmission-mixed-slot');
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
 const allCases=process.env.AIR_U12_LIGHT_VARIANTS==='1'?[...['1','sphere','spot','ranged','directional'].flatMap(kind=>[['legacy-'+kind,'light='+kind+'&bounds=1'],['custom-'+kind,'pipeline=custom&light='+kind+'&bounds=1']]),['legacy-multi','light=1&bounds=1&multi=1'],['custom-multi','pipeline=custom&light=1&bounds=1&multi=1']]:process.env.AIR_U12_EXTRA==='1'?[['legacy-light','light=1'],['custom-light','pipeline=custom&light=1'],['legacy-lifecycle','lifecycle=1'],['custom-lifecycle','pipeline=custom&lifecycle=1']]:[['legacy',''],['custom','pipeline=custom'],['legacy-blend','transparent=1'],['custom-blend','pipeline=custom&transparent=1']];
 const requested=process.env.AIR_U12_CASES?.split(',');const cases=requested?allCases.filter(([name])=>requested.includes(name)):allCases;assert(cases.length&&(!requested||cases.length===requested.length),'unknown/empty explicit scope');
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const rows={};
  for(const [name,q] of cases){const page=await browser.newPage({viewport:{width:384,height:256}}),errors=[];
    page.on('pageerror',e=>{errors.push(e.message);void page.evaluate(s=>window.taauError=s,e.message).catch(()=>{});});
    page.on('console',m=>{if(m.type()==='error')console.error(name,m.text().slice(0,600));});
    await page.route('**/*',r=>r.request().url().startsWith(uri+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
    await page.goto(uri+'/?'+q+(process.env.AIR_U12_TRACE==='1'?'&trace=1':''));await page.waitForFunction(()=>!!window.taauReceipt||!!window.taauError,undefined,{timeout:90000});
    const result=await page.evaluate(()=>({receipt:window.taauReceipt,error:window.taauError,shots:window.shots}));
    if(result.shots&&process.env.AIR_ARTIFACT_DIR){fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});for(const [k,v] of Object.entries(result.shots))fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,name+'-'+k+'.png'),Buffer.from(v.split(',')[1],'base64'));}
    delete result.shots;rows[name]={...result,errors};await page.close();
  }
  console.log(JSON.stringify({chromium:browser.version(),sdkSha256:crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),sourceBinding,scope:cases.map(([name])=>name),rows},null,2));
  for(const [name,r] of Object.entries(rows)){assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);assert(r.receipt.webgl);}
  for(const [name,result] of Object.entries(rows)){
    const [separate,mixed]=result.receipt.rows;
    if(result.receipt.withLight){
      for(const f of [separate,mixed]){assert(f.captureSample[1]>f.lightOffSample[1]+20,name+': real punctual-light contribution not skipped');assert(f.captureSample[1]>f.captureSample[0]+15,name+': physical green lit surface');
        assert.deepEqual(f.mainSample,f.captureSample,name+': main and capture actual light contribution');
        if(f.lightOutsideSample)assert.deepEqual(f.lightOutsideSample,f.lightOffSample,name+': finite bounds still reject outside geometry');
        if(f.lightDiagnostics){
          const d=f.lightDiagnostics;assert(d.lightCount>0,name+': real light resource');
          assert.deepEqual(d.cpuFloats,d.nativeFloats,name+': native light UBO exact');
          assert.deepEqual(d.cpuRows,d.nativeRows,name+': every aligned native light UBO record exact');
          if(name==='custom-multi'){assert.equal(d.nativeRows.length,2,name+': actual two aligned light records');assert.notDeepEqual(d.nativeRows[0],d.nativeRows[1],name+': distinct native lights');}
          assert(d.lightCullResults.length>0&&d.lightCullResults.every(q=>q.length>0),name+': per-camera light candidates');
          for(const q of d.lightCullResults)assert(q.every(model=>!model.startsWith('outside-camera-')),name+': camera-frustum rejects offscreen native models');
          if(f.outsideCull)assert(f.outsideCull.filter(q=>q.phase===3).every(q=>q.draws===0),name+': finite bounds reject additive queues');
        }}
    }else assert(separate.captureGreen>300&&separate.mainGreen>300,name+': real separate opaque control');
    const expectedSlots=result.receipt.withBlend?3:2;
    assert(mixed.renderers.length===1&&mixed.renderers[0].slots===expectedSlots,name+': one native mixed renderer');
    if(!result.receipt.withLight)assert(mixed.mainGreen>300,name+': mixed opaque actual main pixels still visible');
    assert(separate.renderers.every(r=>r.modelFlags===0)&&mixed.renderers.every(r=>r.modelFlags===0),name+': no model visibility override');
    assert.equal(separate.peerOnOpaqueROI,separate.peerOffOpaqueROI,name+': same opaque peer ROI split');
    if(!result.receipt.withLight)assert(mixed.peerOffGreen>300,name+': peer visible with capture disabled');
    assert.deepEqual(separate.captureGlassSample,separate.emptySample,name+': split glass excluded even when alpha opaque');
    if(process.env.AIR_EXPECT_RED==='1'){
      assert(mixed.captureGreen===0,name+': RED opaque slot excluded');
      assert(mixed.peerOnGreen===0,name+': RED whole layer removed ordinary peer opaque slot');
    }else{
      assert.equal(mixed.captureGreen,separate.captureGreen,name+': mixed and separate capture opaque pixels equal');
      assert.equal(mixed.captureHash,separate.captureHash,name+': split/mixed capture exact pixels');
      assert.deepEqual(mixed.captureGlassSample,mixed.emptySample,name+': mixed glass not self-captured');
      assert.equal(mixed.peerOnOpaqueROI,mixed.peerOffOpaqueROI,name+': original-layer ordinary peer opaque ROI unaffected');
    }
    if(result.receipt.withLifecycle){
      const cases=Object.fromEntries(result.receipt.lifecycle.map(x=>[x.name,x])),bit=1<<26;
      assert(cases['mixed-initial'].bound&&cases['mixed-initial'].captureGreen===870,name+': bound initial actual capture');
      assert(!cases['live-opaque'].trans&&cases['live-opaque'].restored&&!cases['live-opaque'].bound,name+': actual MaterialInstance macro off restored external texture');
      assert(cases['live-glass'].bound&&cases['live-glass'].trans,name+': actual instance macro on binds');
      assert(cases['all-glass'].layer&bit);assert.equal(cases['all-glass'].captureGreen,0);
      assert(!(cases['mixed-again'].layer&bit));assert.equal(cases['mixed-again'].captureGreen,870);assert.equal(cases['mixed-again'].peerGreen,870);
      assert(cases['reparent-out'].restored&&!cases['reparent-out'].bound,name+': detached owner release');assert(cases['reparent-back'].bound,name+': reparent back re-adopts');
      if(process.env.AIR_EXPECT_CAMERA_RED==='1'){assert(cases['camera-null'].captureSize&&cases['camera-null'].bound,name+': RED null main leaves active capture/texture');assert(cases['peer-camera'].offProjection!==result.receipt.peerOrthographic,name+': RED projection stale');}
      else {assert.equal(cases['camera-null'].captureSize,null);assert(cases['camera-null'].restored&&!cases['camera-null'].oldTargetValid);assert.equal(cases['camera-null'].mainVisibility,result.receipt.origMainVisibility);
      assert.deepEqual(cases['peer-camera'].captureSize,[128,80]);assert.equal(cases['peer-camera'].offProjection,result.receipt.peerOrthographic);assert.equal(cases['peer-camera'].offPriority,4);assert(cases['peer-camera'].bound);
      assert.deepEqual(cases['main-camera-return'].captureSize,[96,96]);assert(cases['main-camera-return'].bound);}
    }
    if(result.receipt.withBlend){assert(separate.mainRed>300&&mixed.mainRed>300,name+': actual blended control visible');
      if(process.env.AIR_EXPECT_RED==='1')assert(separate.captureRed>300,name+': RED blended object incorrectly captured');
      else assert(separate.captureRed===0&&mixed.captureRed===0,name+': ordinary blends excluded from capture only');}
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
