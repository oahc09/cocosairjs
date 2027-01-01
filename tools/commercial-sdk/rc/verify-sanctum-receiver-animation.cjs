const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require(path.resolve(__dirname,'../../../examples/refraction-sanctum/serve.cjs'));
const [mode,resourceArg,outputArg,source,sdk] = process.argv.slice(2);
if (!['old','new'].includes(mode) || !resourceArg || !outputArg || !/^[0-9a-f]{40}$/.test(source) || !/^[0-9a-f]{40}$/.test(sdk))
  throw Error('Usage: verify-sanctum-receiver-animation.cjs old|new <packed-resource-dir> <output-dir> <source-sha> <sdk-source-sha>');
const resource=path.resolve(resourceArg), output=path.resolve(outputArg);
fs.mkdirSync(output,{recursive:true});
const report={mode,source,sdk,samples:[],transitions:[],errors:[],complete:false};
const persist=()=>fs.writeFileSync(path.join(output,mode+'.json'),JSON.stringify(report,null,2));
(async()=>{const server=createServer(resource);await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{browser=await chromium.launch({executablePath:process.env.CHROME,chromiumSandbox:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});const p=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});p.on('pageerror',e=>{report.errors.push(String(e));persist()});p.on('response',r=>{if(r.status()>=400){report.errors.push(r.status()+' '+r.url());persist()}});
await p.goto('http://127.0.0.1:'+server.address().port+'/');await p.waitForFunction(()=>window.__ready);const state=()=>p.evaluate(()=>__sanctum.inspect());
await p.evaluate(async()=>{const {director,Animation}=await import('./node_modules/cocosair/build/npm/cocosair.module.js');const core=()=>director.getScene().children.find(n=>n.name.startsWith('board-'))?.children.find(n=>n.name==='receiver-core');window.__receiverTest={read:()=>{const n=core(),a=n?.getComponent(Animation),s=a?.getState('receiver-pulse');return {exists:!!n,scale:n?.scale.x??null,playing:s?.isPlaying??false,time:s?.time??null,native:!!a,feedback:__sanctum.inspect().receiverFeedback??null}},hold:()=>{window.__priorReceiver=core();window.__priorState=window.__priorReceiver?.getComponent(Animation)?.getState('receiver-pulse')},retired:()=>({valid:window.__priorReceiver?.isValid,playing:window.__priorState?.isPlaying??false})}});
async function click(id){const s=await state(),c=s.controls[id];if(!c)throw Error('missing '+id);await p.waitForTimeout(150);await p.mouse.click(c.x,c.y);await p.waitForFunction(e=>__sanctum.inspect().epoch!==e,s.epoch,{timeout:10000});}
const read=()=>p.evaluate(()=>__receiverTest.read());const snapshot=async(label)=>{const d={label,state:await read(),rule:(await state()).state};report.transitions.push(d);persist();return d};
await click('new');await click('level-0');await p.waitForFunction(()=>__sanctum.inspect().screen==='puzzle');assert.equal((await read()).exists,false);await snapshot('initial');await click('piece-a');await click('rotate');await p.waitForFunction(()=>__sanctum.inspect().state.solved);const solved=(await state()).state;const saveBytes=await p.evaluate(()=>localStorage.getItem('air.refraction-sanctum.save.v1'));assert.ok(saveBytes);await snapshot('solved');await p.evaluate(()=>__receiverTest.hold());
for(let i=0;i<12;i++){await p.waitForTimeout(180);const v=await read();assert.deepEqual((await state()).state,solved);assert.equal(await p.evaluate(()=>localStorage.getItem('air.refraction-sanctum.save.v1')),saveBytes,'visual loop may not write or change the saved puzzle');report.samples.push(v);persist();if(i===0||i===4||i===8)await p.screenshot({path:path.join(output,mode+'-'+i+'.png')});}
report.savedBytesUnchangedDuringLoop=true;const scales=report.samples.map(s=>s.scale);assert.ok(scales.every(Number.isFinite));const spread=Math.max(...scales)-Math.min(...scales);report.scaleSpread=spread;
if(mode==='old'){assert.equal(spread,0);assert.ok(report.samples.every(s=>!s.native));report.newCapabilityPresent=false;}
else{assert.ok(spread>.08,'receiver native loop must change actual scale');assert.ok(report.samples.every(s=>s.native&&s.playing));assert.ok(report.samples.at(-1).feedback.loops>=1,'actual native loop event');report.newCapabilityPresent=true;assert.ok(report.samples.every(v=>v.scale>=.42-1e-6&&v.scale<=.56+1e-6),'native visual bounds');}
await click('reset');await p.waitForFunction(()=>!__sanctum.inspect().state.solved);await p.waitForTimeout(300);assert.equal((await read()).exists,false);const old=await p.evaluate(()=>__receiverTest.retired());report.retired=old;assert.equal(old.playing,false);assert.equal(old.valid,false);await snapshot('reset-old-retired');
if(mode==='new'){assert.equal((await read()).feedback.active,0);const loops=(await read()).feedback.loops;await p.waitForTimeout(900);assert.equal((await read()).feedback.loops,loops,'retired clip cannot fire loop event');}
await click('piece-a');await click('rotate');await p.waitForFunction(()=>__sanctum.inspect().state.solved);await p.waitForTimeout(320);await snapshot('reactivated');assert.deepEqual((await state()).state,solved);
if(mode==='new'){assert.equal((await read()).feedback.active,1);assert.equal((await read()).playing,true);}
await click('levels');await p.waitForTimeout(300);await snapshot('exit-level');assert.equal((await read()).exists,false);if(mode==='new'){const f=(await read()).feedback;assert.equal(f.active,0);assert.equal(f.starts,f.retired);}
assert.deepEqual(report.errors,[]);report.complete=true;persist();
}catch(e){report.error=String(e.stack??e);persist();throw e}finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
