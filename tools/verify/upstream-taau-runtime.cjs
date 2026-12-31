const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{verifySourceBinding}=require('../build/source-binding.cjs');
const root=path.resolve(__dirname,'../..'),sdk=path.resolve(process.env.AIR_SDK_DIR||path.join(root,'build')),dir=path.join(root,'test/fixtures/taau-runtime');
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
 const cases=process.env.AIR_EXPECT_RED==='1'?[['off-full','mode=off&scale=1'],['stock-full','mode=stock&scale=1'],['stock-half','mode=stock&scale=.5']]:[
 ['off-full','mode=off&scale=1'],['stock-full','mode=stock&scale=1'],['candidate-full','mode=candidate&scale=1'],['candidate-half','mode=candidate&scale=.5'],['candidate-two-thirds','mode=candidate&scale=.67'],['candidate-sequence','mode=candidate&scale=.5&jitter=1&motion=1&sequence=1'],['motion-none','mode=candidate&scale=1&motion=1&authored=none'],['motion-valid','mode=candidate&scale=1&motion=1&authored=valid'],['motion-wrong-depth','mode=candidate&scale=1&motion=1&authored=wrong-depth']];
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
  console.log(JSON.stringify({chromium:browser.version(),sdkSha256:crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),sourceBinding,rows},null,2));
  for(const [name,r] of Object.entries(rows)){assert(!r.error,name+': '+r.error);assert.deepEqual(r.errors,[]);assert(r.receipt.webgl);}
  const frame=(n,i=1)=>rows[n].receipt.records[i],at=(n,x)=>frame(n).scan[x-69];
  assert(at('off-full',74)===0&&at('off-full',75)>200,'actual newly revealed far surface / adjacent same-depth bright control');
  if(process.env.AIR_EXPECT_RED==='1'){
    assert(at('stock-full',74)>100,'previous depth missing, history bright trails despite current depth clamp');
    assert.notEqual(frame('stock-half').uiHash,frame('stock-full').uiHash,'global PP scale must not reduce actual native UI');
  }else{
    assert(at('candidate-full',74)<5,'previous-depth reject actual trail');
    for(const k of ['candidate-full','candidate-half','candidate-two-thirds'])assert.equal(frame(k).uiHash,frame('off-full').uiHash,'same native UI pixels '+k);
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
