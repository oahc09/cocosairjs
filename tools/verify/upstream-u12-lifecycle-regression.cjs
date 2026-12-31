// Run the unchanged merged #114 native probe against a source-bound candidate SDK.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build'));
async function main(){
 const bundle=path.join(sdk,'cocosair.module.js'),sourceBinding=verifySourceBinding(root,bundle);assert(sourceBinding.matches,JSON.stringify(sourceBinding));
 const prefix='/tools/debug/probes/transmission-material-lifecycle/',assets='/examples/material-inspection-showroom/assets/',custom=process.env.AIR_U12_CUSTOM==='1';
 const customFiles=new Set(['/vendor/builtin-source/generated/custom-effects.json','/vendor/builtin-source/generated/custom-layout.bin']);
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;const base=p.startsWith('/build/')?sdk:p.startsWith(prefix)||p.startsWith(assets)||(custom&&customFiles.has(p))?root:null;
  if(!base)return res.writeHead(404).end();const rel=p.startsWith('/build/')?p.slice(7):p.slice(1)+(p.endsWith('/')?'index.html':'');const f=path.resolve(base,rel);
  if(!f.startsWith(base+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return res.writeHead(404).end();
  if(custom&&p===prefix+'main.js'){
   const original=fs.readFileSync(f,'utf8'),entry="const app = await cc.createAirApp({ canvas: '#GameCanvas' });";assert(original.includes(entry));
   const setup=`const effects=await(await fetch('/vendor/builtin-source/generated/custom-effects.json')).json();
   cc.settings.overrideSettings('rendering','customPipeline',true);cc.settings.overrideSettings('rendering','effectSettingsPath','/vendor/builtin-source/generated/custom-layout.bin');cc.macro.CUSTOM_PIPELINE_NAME='Custom';
   const register=()=>{for(const data of effects)Object.assign(new cc.EffectAsset(),data).onLoaded();};cc.game.onPreProjectInitDelegate.add(register);let app;
   try{app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgl2'});}finally{cc.game.onPreProjectInitDelegate.remove(register);}
   if(!cc.director.root.usesCustomPipeline)throw Error('Custom pipeline not activated');`;
   return res.writeHead(200,{'Content-Type':'text/javascript'}).end(original.replace(entry,setup));
  }
  const ext=path.extname(f);res.writeHead(200,{'Content-Type':({'.html':'text/html','.json':'application/json','.gltf':'application/json','.bin':'application/octet-stream','.png':'image/png','.wasm':'application/wasm'})[ext]||'text/javascript'});fs.createReadStream(f).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const uri='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const page=await browser.newPage({viewport:{width:384,height:256}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/*',r=>r.request().url().startsWith(uri+'/')||r.request().url().startsWith('data:')?r.continue():r.abort());
  await page.addInitScript(()=>{window.u12Images={};window.onTransmissionReadback=(name,off,main,w,h)=>{const png=(raw,width,height)=>{const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d'),img=ctx.createImageData(width,height);for(let y=0;y<height;y++)img.data.set(raw.subarray((height-1-y)*width*4,(height-y)*width*4),y*width*4);ctx.putImageData(img,0,0);return c.toDataURL('image/png');};window.u12Images[name+'-off']=png(off,w,h);window.u12Images[name+'-main']=png(main,96,96);};});
  await page.goto(uri+prefix);await page.waitForFunction(()=>window.transmissionLifecycle?.done,undefined,{timeout:90000});
  const {result,images}=await page.evaluate(()=>({result:window.transmissionLifecycle,images:window.u12Images}));
  const shots={};for(const [name,url] of Object.entries(images)){const bytes=Buffer.from(url.split(',')[1],'base64');shots[name]=crypto.createHash('sha256').update(bytes).digest('hex');if(process.env.AIR_ARTIFACT_DIR){fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,name+'.png'),bytes);}}
  console.log(JSON.stringify({chromium:browser.version(),sdkSha256:crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),sourceBinding,custom,result,errors,shots},null,2));
  assert.deepEqual(errors,[]);assert(result.ok,JSON.stringify(result));assert.equal(Object.keys(result.checks).length,11);assert(Object.values(result.checks).every(Boolean));await page.close();
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
