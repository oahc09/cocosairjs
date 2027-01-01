const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),fixture=path.join(root,'test/fixtures/u11-sheen-furnace'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),bundle=path.join(sdk,'cocosair.module.js');
const binding=require('../build/source-binding.cjs').verifySourceBinding(root,bundle);assert(binding.matches,JSON.stringify(binding));
const report={completed:false,acceptance:false,binding,bundleSha256:sha(fs.readFileSync(bundle)),scope:'Native glTF sheen cloth lobe under ordinary global uniform cube IBL and clearcoat combo; actual RGBA16F output, independent Charlie directional integration, opt-in/default/control. Software GPU only.',runs:[],fixtureHashes:Object.fromEntries(['probe.mjs','plane.gltf','oracle.cjs'].map(n=>[n,sha(fs.readFileSync(path.join(fixture,n)))]))};
const server=http.createServer((q,r)=>{
 const p=new URL(q.url,'http://localhost').pathname;
 if(p==='/')return r.writeHead(200,{'Content-Type':'text/html'}).end('<canvas width="65" height="65"></canvas><script type="module" src="/fixture/probe.mjs"></script>');
 if(p==='/favicon.ico')return r.writeHead(204).end();
 const base=p.startsWith('/build/')?sdk:p.startsWith('/fixture/')?fixture:null;
 if(!base)return r.writeHead(404).end();
 const f=path.resolve(base,p.slice(base===sdk?7:9));
 if(!f.startsWith(base+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return r.writeHead(404).end();
 r.writeHead(200,{'Content-Type':f.endsWith('.gltf')?'application/json':f.endsWith('.wasm')?'application/wasm':'text/javascript'});fs.createReadStream(f).pipe(r);
});
const out=process.argv[2]||'u11-sheen-furnace-receipt.json';
const panoramaOnly=process.env.AIR_TEST_PANORAMA==='1';
if(panoramaOnly)report.scope='Existing public equirectangular Float32 RGB to RGBE native cubemap, actual glTF sheen and clearcoat with OPAQUE/MASK/BLEND, software GPU only; not direct 2D environment sampling.';
const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<.001);
async function main(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--use-webgpu-adapter=swiftshader','--use-vulkan=swiftshader','--enable-features=Vulkan','--disable-vulkan-surface','--enable-unsafe-webgpu']});
  report.browser=browser.version();
  for(const backend of ['webgl2','webgpu']){
   const page=await browser.newPage({viewport:{width:65,height:65},deviceScaleFactor:1}),run={backend,errors:[],external:[]};report.runs.push(run);
   page.on('pageerror',e=>run.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')run.errors.push(m.text());});
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(run.external.push(r.request().url()),r.abort()));
   try{
    await page.goto(origin+'/?backend='+backend+(panoramaOnly?'&panoramaOnly=1':''));await page.waitForFunction(()=>window.furnaceReady||window.furnaceFailure,undefined,{timeout:120000});
    Object.assign(run,await page.evaluate(()=>window.furnaceResult||window.furnacePartial));
    run.failure=await page.evaluate(()=>window.furnaceFailure||null);
    if(run.shots&&process.env.AIR_ARTIFACT_DIR){
     fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});run.shotSha={};
     for(const [name,img] of Object.entries(run.shots)){const bytes=Buffer.from(img.split(',')[1],'base64');run.shotSha[name]=sha(bytes);fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,backend+'-'+name+'.png'),bytes);}
    }
    delete run.shots;
   }catch(e){run.failure=String(e.stack||e);}finally{await page.close();}
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}

 if(panoramaOnly){
  report.completed=report.runs.every(r=>!r.failure&&!r.errors.length&&!r.external.length&&r.rows?.length===72);
  report.failures=[];
  for(const r of report.runs){
   if(r.failure||r.errors.length||r.external.length||r.rows?.length!==72){report.failures.push({backend:r.backend,kind:'runtime',failure:r.failure,errors:r.errors,count:r.rows?.length});continue;}
   if(r.environments?.length!==2||r.environments.some(e=>!e.isRGBE||e.mips!==4||e.contract.distribution!=='ggx'))report.failures.push({backend:r.backend,kind:'real-environment-contract',environments:r.environments});
   const sameVariant=(a,b)=>a.ibl===b.ibl&&a.coatEnabled===b.coatEnabled&&a.alphaMode===b.alphaMode&&a.sheen===b.sheen;
   for(const v of r.rows.filter(x=>x.env==='panorama-white')){
    const control=r.rows.find(x=>x.env==='cube-white'&&sameVariant(v,x));
    const colored=r.rows.find(x=>x.env==='panorama-directional'&&sameVariant(v,x));
    const abs=v.stored.slice(0,3).map((c,i)=>Math.abs(c-control.stored[i]));
    // Test directional response in the same pre-alpha source-color units
    // as OPAQUE. The actual blend-on-black is independently checked against
    // its opaque control below, including the directional environment.
    const sourceContribution=v.alphaMode==='BLEND'?v.alpha:1;
    const directionDiff=colored.stored.slice(0,3).map((c,i)=>Math.abs(c-v.stored[i])/sourceContribution);
    if(Math.max(...abs)>.01||Math.max(...v.stored.slice(0,3))<.03||Math.max(...directionDiff)<.02)report.failures.push({backend:r.backend,kind:'native-panorama-control',row:v,control,colored,abs,directionDiff});
    if(v.alphaMode==='BLEND'||v.alphaMode==='MASK'){
     const opaque=r.rows.find(x=>x.env===v.env&&x.ibl===v.ibl&&x.coatEnabled===v.coatEnabled&&x.sheen===v.sheen&&x.alphaMode==='OPAQUE');
     const expectedFactor=v.alphaMode==='BLEND'?.5:1;
     const diff=v.stored.slice(0,3).map((c,i)=>Math.abs(c-opaque.stored[i]*expectedFactor));
     const coloredOpaque=r.rows.find(x=>x.env===colored.env&&x.ibl===v.ibl&&x.coatEnabled===v.coatEnabled&&x.sheen===v.sheen&&x.alphaMode==='OPAQUE');
     const coloredDiff=colored.stored.slice(0,3).map((c,i)=>Math.abs(c-coloredOpaque.stored[i]*expectedFactor));
     if(Math.max(...diff)>.01||Math.max(...coloredDiff)>.01)report.failures.push({backend:r.backend,kind:'native-alpha-depth-state',row:v,opaque,diff,colored,coloredOpaque,coloredDiff});
    }
   }
  }
  report.acceptance=report.completed&&!report.failures.length;
  fs.writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({completed:report.completed,acceptance:report.acceptance,failures:report.failures.length,preview:report.failures.slice(0,6),runs:report.runs.map(r=>({backend:r.backend,rows:r.rows?.length,errors:r.errors,failure:r.failure}))},null,2));process.exitCode=report.acceptance?0:2;return;
 }
 report.completed=report.runs.every(r=>!r.failure&&!r.errors.length&&!r.external.length&&r.rows?.length===144);
 report.failures=[];
 const { energy }=require('../../test/fixtures/u11-sheen-furnace/oracle.cjs'),cache=new Map();
 for(const r of report.runs){
  if(r.failure||r.errors.length||r.external.length||r.rows?.length!==144){report.failures.push({backend:r.backend,kind:'runtime',failure:r.failure,errors:r.errors,count:r.rows?.length});continue;}
  for(const v of r.rows.filter(v=>v.ibl&&!v.coatEnabled&&v.sheen===1)){
   const before=r.rows.find(x=>x.ibl===v.ibl&&x.coatEnabled===v.coatEnabled&&x.base===v.base&&x.nv===v.nv&&x.rough===v.rough&&x.sheen===0),key=[v.rough,v.nv].join('/');
   if(!cache.has(key))cache.set(key,energy(v.rough,v.nv));
   const E=cache.get(key),expected=before.linear.slice(0,3).map((x,i)=>x*(1-.8*E)+[.8,.25,.1][i]*E);
   const abs=v.linear.slice(0,3).map((x,i)=>Math.abs(x-expected[i]));v.independent={E,samples:262144,expected,abs};
   if(Math.max(...abs)>.02)report.failures.push({backend:r.backend,kind:'sheen-layer-ibl',base:v.base,nv:v.nv,rough:v.rough,actual:v.linear,expected,abs});
  }
  for(const v of r.rows.filter(v=>v.ibl&&v.base===1)){
   if(v.linear.some((x,i)=>i<3&&(x>1.05||x<0)))report.failures.push({backend:r.backend,kind:'white-upper',row:v});
  }
  // Colored non-uniform cube must produce an actual changed RGB cloth
  // contribution, not a white-normalization fix or a bypass of IBL.
  for(const coatEnabled of [false,true]){
   const before=r.controls.find(x=>x.ibl&&x.coatEnabled===coatEnabled&&x.env==='colored'&&x.sheen===0);
   const after=r.controls.find(x=>x.ibl&&x.coatEnabled===coatEnabled&&x.env==='colored'&&x.sheen===1);
   const diff=after.linear.slice(0,3).map((x,i)=>x-before.linear[i]);
   if(Math.max(...diff.map(Math.abs))<.005||Math.max(...after.linear.slice(0,3))-Math.min(...after.linear.slice(0,3))<.005)report.failures.push({backend:r.backend,kind:'colored-ibl-sheen',coatEnabled,before,after,diff});
  }
  for(const c of r.controls){
   if(c.env==='black'&&c.linear.slice(0,3).some(v=>Math.abs(v)>.002))report.failures.push({backend:r.backend,kind:'black',control:c});
   if(c.env==='direct-only'&&c.ibl){const old=r.controls.find(x=>!x.ibl&&x.coatEnabled===c.coatEnabled&&x.env===c.env&&x.sheen===c.sheen);if(!eq(old.linear,c.linear))report.failures.push({backend:r.backend,kind:'direct-only',control:c,reference:old});}
  }
 }
 if(process.env.AIR_LAYER_REFERENCE_RED){
  const before=JSON.parse(fs.readFileSync(process.env.AIR_LAYER_REFERENCE_RED));
  for(const r of report.runs)if(r.rows){
   const old=before.runs.find(x=>x.backend===r.backend);
   for(const row of r.rows.filter(x=>!x.ibl)){const b=old.rows.find(x=>!x.ibl&&x.coatEnabled===row.coatEnabled&&x.base===row.base&&x.nv===row.nv&&x.rough===row.rough&&x.sheen===row.sheen);if(!b||!eq(b.linear,row.linear)||!eq(b.stored,row.stored))report.failures.push({backend:r.backend,kind:'default-regression',before:b,after:row});}
  }
 }
 report.acceptance=report.completed&&!report.failures.length;
 fs.writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({completed:report.completed,acceptance:report.acceptance,failures:report.failures.length,preview:report.failures.slice(0,8),runs:report.runs.map(r=>({backend:r.backend,rows:r.rows?.length,errors:r.errors,failure:r.failure}))},null,2));process.exitCode=report.acceptance?0:2;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
