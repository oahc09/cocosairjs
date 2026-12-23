const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{chromium}=require('playwright');
const example=__dirname,chrome=process.env.CHROME,out=path.resolve(process.env.OUT||path.join(example,'evidence','navigation-'+Date.now()));if(!chrome)throw Error('Set CHROME to the pinned actual browser executable');
fs.mkdirSync(out,{recursive:true});const dump=(n,v)=>fs.writeFileSync(path.join(out,n+'.json'),JSON.stringify(v));const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const server=require(path.join(example,'serve.cjs')).createServer(example);
function inside(p,o,r){return p.x>=o.x-r&&p.x<=o.x+o.width+r&&p.y>=o.y-r&&p.y<=o.y+o.height+r}
function orient(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)}
function cross(a,b,c,d){const e=1e-9;if(Math.max(a.x,b.x)+e<Math.min(c.x,d.x)||Math.max(c.x,d.x)+e<Math.min(a.x,b.x)||Math.max(a.y,b.y)+e<Math.min(c.y,d.y)||Math.max(c.y,d.y)+e<Math.min(a.y,b.y))return false;return orient(a,b,c)*orient(a,b,d)<=e&&orient(c,d,a)*orient(c,d,b)<=e}
function obstacleCross(a,b,o,r){if(inside(a,o,r)||inside(b,o,r))return true;const p=[{x:o.x-r,y:o.y-r},{x:o.x+o.width+r,y:o.y-r},{x:o.x+o.width+r,y:o.y+o.height+r},{x:o.x-r,y:o.y+o.height+r}];return p.some((v,i)=>cross(a,b,v,p[(i+1)%4]));}
function sweptCircle(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,n=dx*dx+dy*dy,t=n?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/n)):0;return (p.x-a.x-t*dx)**2+(p.y-a.y-t*dy)**2}
function auditBatch(before,after){
 const current=new Map(before.agents.map(a=>[a.id,{id:a.id,x:a.x,y:a.y}])),r=before.config.radius;let count=0;
 assert.equal(after.lastBatch.length,30);for(let k=0;k<30;k++){const tick=after.lastBatch[k];assert.equal(tick.tick,before.tick+k+1);assert.equal(tick.moves.length,current.size);
  for(const m of tick.moves){const from=current.get(m.id);assert.deepEqual(m.from,{x:from.x,y:from.y});assert(Math.hypot(m.to.x-m.from.x,m.to.y-m.from.y)<=4.5+1e-8);
   assert(m.to.x>=r&&m.to.x<=before.config.width-r&&m.to.y>=r&&m.to.y<=before.config.height-r);
   for(const o of before.obstacles)assert(!obstacleCross(m.from,m.to,o,r),'swept wall clearance');
   for(const peer of current.values())if(peer.id!==m.id)assert(sweptCircle(peer,m.from,m.to)>=4*r*r-1e-6,'swept partner clearance');
   current.set(m.id,{...m.to,id:m.id});count++;
  }
 }
 assert.deepEqual(after.snapshot.agents.map(({status,...p})=>p),[...current.values()].sort((a,b)=>a.id-b.id));return count;
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1}); page.setDefaultTimeout(90000);const errors=[],httpFailures=[],rows=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});page.on('response',r=>{if(r.status()>=400)httpFailures.push([r.status(),r.url()])});
 const state=()=>page.evaluate(()=>window.__navDrill.inspect()),screen=async n=>page.screenshot({path:path.join(out,n+'.png')});
 const click=async id=>{const s=await state(),c=s.controls[id];assert(c);await page.mouse.click(c.x,c.y);};
 const wait=async (predicate,arg)=>page.waitForFunction(predicate,arg,{timeout:90000,polling:250});
 let audited=0,fail=null;
 const step=async(name)=>{const before=(await state()).snapshot;await click('step');await wait(t=>window.__navDrill.inspect().snapshot.tick===t+30,before.tick);const after=await state();assert.equal(after.drawn,after.snapshot.agents.length);audited+=auditBatch(before,after);dump(name,{before,after});return after;};
 const positions=s=>s.agents.map(({status,...a})=>a);
 try{
 await page.goto('http://127.0.0.1:'+server.address().port+'/navigation.html?evidence=1',{waitUntil:'domcontentloaded'});await wait(()=>!!window.__navDrill&&window.__navDrill.inspect().drawn===48);await screen('01-sealed');
 const initial=await state(),sealed=await step('sealed');assert.equal(sealed.lastResult.unreachable,48);assert.deepEqual(positions(sealed.snapshot),positions(initial.snapshot));rows.push({name:'sealed-no-path',tick:sealed.snapshot.tick,unreachable:48});
 await click('gate');await wait(()=>!window.__navDrill.inspect().gateClosed);const open=await step('open');assert(open.lastResult.moving>0);await screen('02-opening');rows.push({name:'open-reroute',moving:open.lastResult.moving});
 await click('gate');await wait(()=>window.__navDrill.inspect().gateClosed);const reclosed=await step('reclosed');assert.equal(reclosed.lastResult.unreachable,48);assert.deepEqual(positions(reclosed.snapshot),positions(open.snapshot));await screen('02b-reclosed');
 await click('gate');await wait(()=>!window.__navDrill.inspect().gateClosed);rows.push({name:'dynamic-close-reopen',unreachable:48});
 await click('target');await wait(()=>window.__navDrill.inspect().targetBlocked);const blocked=await step('blocked-target');assert.equal(blocked.lastResult.unreachable,48);assert.deepEqual(positions(blocked.snapshot),positions(open.snapshot));await screen('03-blocked-goal');rows.push({name:'blocked-target-freeze',unreachable:48});
 await click('target');await wait(()=>!window.__navDrill.inspect().targetBlocked);
 let routed;for(let i=0;i<5;i++)routed=await step('route-'+i);
 assert(routed.snapshot.agents.some(a=>a.x>600));await screen('04-crowd-crossing');rows.push({name:'pursuit-crossed',crossed:routed.snapshot.agents.filter(a=>a.x>600).length});
 // Normal live clock + explicit pause: check actual fixed-tick progression, not artificial state injection.
 const beforeLive=routed.snapshot.tick;await click('live');await wait(t=>window.__navDrill.inspect().snapshot.tick>=t+12,beforeLive);await click('live');await wait(()=>!window.__navDrill.inspect().running);const pause=await state();await page.waitForTimeout(800);assert.equal((await state()).snapshot.tick,pause.snapshot.tick);rows.push({name:'live-pause',from:beforeLive,to:pause.snapshot.tick});
 await click('pressure');await wait(()=>window.__navDrill.inspect().snapshot.agents.length===500);await screen('05-pressure-sealed');await click('gate');await wait(()=>!window.__navDrill.inspect().gateClosed);
 let stress,rejected=false;for(let i=0;i<5;i++){stress=await step('pressure-'+i);
 if(!rejected&&stress.snapshot.agents.some(a=>a.x>=545&&a.x<=607&&a.y>=173&&a.y<=307)){
  await click('gate');await wait(()=>window.__navDrill.inspect().notification.includes('rejected'));const refusal=await state();assert(!refusal.gateClosed);assert.equal(refusal.snapshot.revision,stress.snapshot.revision);assert.deepEqual(positions(refusal.snapshot),positions(stress.snapshot));dump('occupied-gate-rejection',refusal);rows.push({name:'occupied-doorway-close-rejected',tick:refusal.snapshot.tick});rejected=true;
 }}assert(rejected);assert.equal(stress.drawn,500);assert(stress.snapshot.agents.some(a=>a.x>600));const times=stress.simTimes.slice().sort((a,b)=>a-b);rows.push({name:'actual-rendered-pressure',agents:stress.drawn,ticks:stress.snapshot.tick,crossed:stress.snapshot.agents.filter(a=>a.x>600).length,meanMs:times.reduce((a,b)=>a+b,0)/times.length,p95Ms:times[Math.floor(times.length*.95)],scope:'browser rule time only, not FPS/hardware'});await screen('06-pressure-crossing');
 await click('live');await wait(()=>window.__navDrill.progress().liveFrames>=25);await click('live');await wait(()=>!window.__navDrill.progress().running);
 const live=await state();assert.equal(live.drawn,500);const sample=live.liveFrames.slice(5);function stat(k){const a=sample.map(v=>v[k]).sort((x,y)=>x-y);return{mean:a.reduce((x,y)=>x+y,0)/a.length,p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1)}}
 rows.push({name:'500-agent-live-raf',samples:sample.length,ticks:sample.reduce((n,v)=>n+v.ticks,0),frameMs:stat('rawMs'),simMs:stat('simMs'),drawCpuMs:stat('drawCpuMs'),discardedMs:sample.reduce((n,v)=>n+v.discardedMs,0),scope:'cloud software GPU, live frame timing includes scheduling; not physical hardware FPS'});dump('live-pressure',live);await screen('07-live-pressure-paused');
 // Actual close input and CocosAirJS release receipt, no campaign save side effects.
 const keys=await page.evaluate(()=>({save:localStorage.getItem('air.star-tide-defense.save.v1'),prefs:localStorage.getItem('air.star-tide-defense.prefs.v1')}));
 await click('close');await wait(()=>window.__navDrill.inspect().closeReceipt!==null);const closed=await state();assert.equal(closed.closeReceipt.status,'released');assert.deepEqual(keys,{save:null,prefs:null});assert.deepEqual(errors,[]);assert.deepEqual(httpFailures,[]);
 rows.push({name:'explicit-close',receipt:closed.closeReceipt.status,noCampaignSave:keys.save===null});
 }catch(e){fail=String(e.stack||e);console.error(fail);try{dump('failed-state',await state());await screen('failed')}catch{}}
 finally{const receipt={rows,auditedMoves:audited,errors,httpFailures,fail,sourceHashes:{runtime:sha(path.join(example,'node_modules/cocosair/build/npm/cocosair.module.js')),recipe:sha(path.join(example,'rules/grid-navigation.js')),drill:sha(path.join(example,'navigation.mjs')),campaign:sha(path.join(example,'game.mjs'))}};dump('receipt',receipt);console.log(JSON.stringify(receipt));await browser.close();server.close();if(fail)process.exitCode=1;}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
