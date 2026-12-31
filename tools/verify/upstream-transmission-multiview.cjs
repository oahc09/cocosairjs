const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/transmission-multiview');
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
 const cases=process.env.AIR_MULTIVIEW_SCALE==='1'?[['legacy-10','count=10'],['custom-10','pipeline=custom&count=10'],['legacy-100','count=100'],['custom-100','pipeline=custom&count=100']]:[['legacy',''],['custom','pipeline=custom']];
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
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
  for(const [name,r] of Object.entries(rows)){assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);assert(r.receipt.webgl);}
  for(const [name,result] of Object.entries(rows)){
    const x=result.receipt,r=Object.fromEntries(x.rows.map(row=>[row.name,row]));
    assert(r['single-A'].captured[1]>150&&r['single-A'].captured[2]<80,name+' A distinct native capture');
    assert(r['single-B'].captured[2]>150&&r['single-B'].captured[1]<100,name+' B distinct native capture');
    assert(r['single-A'].main[1]>r['single-A'].main[2]+40&&r['single-B'].main[2]>r['single-B'].main[1]+40,name+' actual glass samples independent view');
    if(process.env.AIR_EXPECT_RED==='1')assert(x.limitation?.includes('only one capture per scene')||x.limitation?.includes('did not allocate'),name+' baseline documented limitation: '+x.limitation);
    else{
      assert(!x.limitation,name+' independent view should activate');assert(x.duplicate?.includes('main camera'),name+' duplicate camera rejected');
      for(const [target,control] of [['dual-A','single-A'],['dual-B','single-B'],['duplicate-preserved-B','single-B'],['B-survives-A-disable','single-B'],['restored-dual-A','single-A'],['restored-dual-B','single-B'],['resized-dual-A','single-A'],['resized-A-alone','single-A']]){
        assert.equal(r[target].mainHash,r[control].mainHash,name+' same actual rendered view '+target);
        assert.equal(r[target].captureHash,r[control].captureHash,name+' independent capture '+target);
      }
      assert.deepEqual(r['resized-dual-B'].captureSize,[144,88]);assert(r['resized-dual-B'].main[2]>r['resized-dual-B'].main[1]+40);
      assert.equal(r['dual-A'].glassLayer,1<<30);assert.equal(r['dual-B'].glassLayer,1<<30);
      assert.equal(r['dual-A'].visibility,x.visibilityA);assert.equal(r['dual-B'].visibility,x.visibilityB);
      assert(r['all-disabled'].external);assert.deepEqual(r['all-disabled'].optics,x.opticalOriginal);assert(r['all-disabled'].extraRestored,'all extra owner-bound materials restored');
      assert.equal(r['dual-A'].glassPixelsDifferentFromCapture,r['single-A'].glassPixelsDifferentFromCapture);
      assert.equal(r['dual-B'].glassPixelsDifferentFromCapture,r['single-B'].glassPixelsDifferentFromCapture);
      if(x.count>1){assert.equal(x.rendererCount,x.count);assert.equal(x.measurements.length,2);for(const m of x.measurements){assert.equal(m.samples.length,8);assert(m.samples.every(t=>Number.isFinite(t)&&t>0));assert(m.drawCalls.every(n=>n>x.count));}}
      assert.deepEqual(r['all-disabled'].info,[1,1,1,1]);assert.equal(r['all-disabled'].visibilityA,x.visibilityA);assert.equal(r['all-disabled'].visibilityB,x.visibilityB);
    }
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
