const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),fixture=path.join(root,'test/fixtures/u11-clearcoat-furnace'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),bundle=path.join(sdk,'cocosair.module.js');
const binding=require('../build/source-binding.cjs').verifySourceBinding(root,bundle);assert(binding.matches,JSON.stringify(binding));
const report={completed:false,acceptance:false,binding,bundleSha256:sha(fs.readFileSync(bundle)),scope:'Ordinary uniform white cube clearcoat layer, native stored RGBA16F plus output-only bypass witness. Opt-in IBL compensation only; default and nonuniform environment/direct controls. Software GPU, wall includes step/readback, not hardware timing.',runs:[],fixtureHashes:Object.fromEntries(['probe.mjs','plane.gltf'].map(n=>[n,sha(fs.readFileSync(path.join(fixture,n)))]))};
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
const witnessOnly=process.env.AIR_LAYER_WITNESS_ONLY==='1';
const out=process.argv[2]||'u11-clearcoat-furnace-receipt.json';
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
    await page.goto(origin+'/?backend='+backend+(witnessOnly?'&coatWitness=1':''));await page.waitForFunction(()=>window.furnaceReady||window.furnaceFailure,undefined,{timeout:120000});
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
 if(witnessOnly){
  const { integral }=require('../../test/fixtures/u11-white-furnace/oracle.cjs'),cache=new Map();
  report.scope='Actual native coat A/B and directional energy shader witness, independent deterministic GGX quadrature.';
  report.completed=report.runs.every(r=>!r.failure&&!r.errors.length&&!r.external.length&&r.witnesses?.length===6);
  report.failures=[];
  for(const r of report.runs)for(const w of r.witnesses||[]){
   const key=[w.nv,w.rough].join('/');if(!cache.has(key))cache.set(key,integral(w.rough,0,0,w.nv,0));const q=cache.get(key);
   const B=(q.singleSpec-.04*q.ess)/.96,A=q.ess-B,favg=.04+.96/21,ms=q.singleSpec*favg*(1-q.ess)/(1-favg*(1-q.ess));
   w.reference=[A,B,q.singleSpec+ms,w.nv];w.samples=q.samples;
   w.errors=w.rgba.map((v,i)=>Math.abs(v-w.reference[i]));
   if(w.errors.slice(0,3).some(e=>e>.02)||w.errors[3]>.003)report.failures.push({backend:r.backend,witness:w});
  }
  report.acceptance=report.completed&&!report.failures.length;
  fs.writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({complete:report.completed,acceptance:report.acceptance,runs:report.runs,failures:report.failures},null,2));process.exitCode=report.acceptance?0:2;return;
 }
 report.completed=report.runs.every(r=>!r.failure&&r.rows?.length===84&&r.comparisons?.length===12);
 report.failures=[];
 for(const r of report.runs){
  if(r.failure||r.errors.length||r.external.length){report.failures.push({backend:r.backend,kind:'runtime',error:r.failure,errors:r.errors,external:r.external});continue;}
  if(r.rows.length!==84||r.comparisons.length!==12){report.failures.push({backend:r.backend,kind:'scope',actual:r.rows.length});continue;}
  for(const row of r.rows){
   if(row.ibl&&row.linear.slice(0,3).some(v=>Math.abs(v-1)>.05))report.failures.push({backend:r.backend,kind:'layer-energy',metal:row.metal,nv:row.nv,strength:row.strength,rough:row.rough,value:row.linear});
   if(row.strength===0){const no=r.comparisons.find(x=>x.ibl===row.ibl&&x.metal===row.metal&&x.nv===row.nv);if(!no||!eq(no.linear,row.linear))report.failures.push({backend:r.backend,kind:'factor-zero',row,reference:no});}
  }
  for(const c of r.controls){
   if(c.env==='black'&&c.linear.slice(0,3).some(v=>Math.abs(v)>.002))report.failures.push({backend:r.backend,kind:'black',row:c});
   if(c.env==='direct-only'&&c.ibl){const old=r.controls.find(v=>!v.ibl&&v.env===c.env&&v.strength===c.strength);if(!eq(old.linear,c.linear))report.failures.push({backend:r.backend,kind:'direct-only',row:c,reference:old});}
  }
  for(const ibl of [false,true]){
   const no=r.controls.find(c=>c.env==='colored'&&c.ibl===ibl&&c.strength===0),yes=r.controls.find(c=>c.env==='colored'&&c.ibl===ibl&&c.strength===1);
   if(eq(no.linear,yes.linear)||Math.max(...yes.linear.slice(0,3))-Math.min(...yes.linear.slice(0,3))<.01) report.failures.push({backend:r.backend,kind:'nonuniform-energy',reference:no,row:yes});
  }
 }
 if(process.env.AIR_LAYER_REFERENCE_RED){
  const before=JSON.parse(fs.readFileSync(process.env.AIR_LAYER_REFERENCE_RED));
  for(const r of report.runs){
   const old=before.runs.find(x=>x.backend===r.backend);
   for(const row of r.rows.filter(x=>!x.ibl)){const b=old.rows.find(x=>!x.ibl&&x.metal===row.metal&&x.nv===row.nv&&x.strength===row.strength&&x.rough===row.rough);if(!b||!eq(b.linear,row.linear)||!eq(b.native,row.native))report.failures.push({backend:r.backend,kind:'default-regression',before:b,after:row});}
   for(const c of r.controls.filter(x=>!x.ibl)){const b=old.controls.find(x=>!x.ibl&&x.env===c.env&&x.strength===c.strength);if(!b||!eq(b.linear,c.linear))report.failures.push({backend:r.backend,kind:'default-control-regression',before:b,after:c});}
  }
 }
 report.acceptance=report.completed&&report.failures.length===0;
 fs.writeFileSync(out,JSON.stringify(report,null,2));
 console.log(JSON.stringify({completed:report.completed,acceptance:report.acceptance,failures:report.failures.length,preview:report.failures.slice(0,8),runs:report.runs.map(r=>({backend:r.backend,rows:r.rows?.length,errors:r.errors,failure:r.failure}))},null,2));
 process.exitCode=report.acceptance?0:2;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
