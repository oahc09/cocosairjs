const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/transmission-webgpu-multiview');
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
 const old=process.env.AIR_EXPECT_RED==='1';const scale=process.env.AIR_GPU_TX_SCALE==='1';
 const cases=scale?[['overlap-10','count=10'],['overlap-100','count=100']]:[['overlap',''],['disjoint','disjoint=1']];
 if(old)for(const c of cases)c[1]+=(c[1]?'&':'')+'old=1';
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
   assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);
   const x=r.receipt,by=Object.fromEntries(x.rows.map(q=>[q.name,q]));
   assert.equal(x.validation,null,name+' native validation');
   assert(by['A-alone'].main[1]>by['A-alone'].main[2]+40,name+' independent original A green');
   assert(by['B-alone'].main[2]>by['B-alone'].main[1]+40,name+' independent original B blue');
   assert.equal(by['A-alone'].captureHash,by['opaque-A'].captureHash,name+' no recursive A capture');
   assert.equal(by['B-alone'].captureHash,by['opaque-B'].captureHash,name+' no recursive B capture');
   assert(x.originalPreserved,name+' original capture intact');
   if(old){assert(x.limitation?.includes('multiple captures')||x.limitation?.includes('overlapping deferred'),name+' actual previous restriction');continue;}
   assert(!x.limitation,name+' dual capture expected');assert(x.duplicate?.includes('one capture per main camera'),name+' duplicate rejection');
   for(const [a,b] of [['dual-A','A-alone'],['dual-B','B-alone'],['duplicate-A','A-alone'],['duplicate-B','B-alone'],['resize-B-keep-A','A-alone'],['A-restored','A-alone'],['A-after-peer','A-alone'],['B-survives-A','resize-B'],['B-restored','resize-B'],['B-after-peer','resize-B']]){
    assert.equal(by[a].mainHash,by[b].mainHash,name+' actual same-state main '+a);
    assert.equal(by[a].captureHash,by[b].captureHash,name+' actual same-state capture '+a);
   }
   const a=by['dual-A'],b=by['dual-B'];
   assert(a.nativeCapture!==b.nativeCapture&&a.nativeMaterialGroups.length&&b.nativeMaterialGroups.length,name+' actual distinct material bind groups/capture textures');
   assert(a.nativeUniformBuffers.length&&b.nativeUniformBuffers.length&&a.nativeUniformBuffers.every(v=>!b.nativeUniformBuffers.includes(v)),name+' actual unique camera-local GPU buffers');
   assert(x.privateBufferRetirement.observed.length&&x.privateBufferRetirement.observed.every(v=>x.privateBufferRetirement.destroyed.includes(v)),name+' actual retired private native buffers');
   assert.deepEqual(by['resize-B'].captureExtent,[144,88]);
   assert(by['resize-B'].main[2]>by['resize-B'].main[1]+40);
   assert(x.unregisteredOverlap?.includes('overlapping deferred camera')&&x.failClosed,name+' unregistered camera overlap refuses and restores');
   assert(x.restored.every(m=>m.external&&m.info.join('/')==='1/1/1/1'&&m.optics.join('/')==='0/0.800000011920929/1.2000000476837158/1.399999976158142'||m.external&&m.info.join('/')==='1/1/1/1'&&Math.abs(m.optics[1]-.8)<1e-5&&Math.abs(m.optics[2]-1.2)<1e-5&&Math.abs(m.optics[3]-1.4)<1e-5),name+' external material state restored');
   assert.equal(x.materialCount,scale?x.count:(x.disjoint?2:1));
   if(scale){
    assert.equal(x.measurements.length,2,name+' actual two mode measurements');
    for(const m of x.measurements){
     assert.equal(m.samples.length,8);const expected=m.name==='single-A'?1:2;
     for(const frame of m.samples){
      const captureGraphs=frame.graph.filter(c=>c.label==='AirTransmissionCapture');
      assert.equal(captureGraphs.length,expected,name+' capture camera graph count independent of materials');
      assert(captureGraphs.every(c=>c.passes===2)&&frame.drawCalls>x.count&&frame.elapsedMs>0,name+' actual capture passes and native frame counter');
     }
    }
   }

  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
