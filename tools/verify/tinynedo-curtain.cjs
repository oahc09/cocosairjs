const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const demo='/test/fixtures/tinynedo-curtain/';
const software=process.env.AIR_TINYNEDO_SOFTWARE==='1';
function offscreenCanvas(){
  const original=HTMLCanvasElement.prototype.getContext, shims=new WeakMap();
  HTMLCanvasElement.prototype.getContext=function(type,...args){
    if(this.id!=='GameCanvas'||type!=='webgpu')return original.call(this,type,...args);
    if(shims.has(this))return shims.get(this);
    const canvas=this;let config,texture;
    const drop=()=>{texture?.destroy();texture=null;};
    const shim={configure(x){drop();config=x;},unconfigure(){drop();config=null;},getConfiguration(){return config;},
      getCurrentTexture(){
        const w=Math.max(canvas.width,1),h=Math.max(canvas.height,1);
        if(texture&&(texture.width!==w||texture.height!==h))drop();
        return texture??=config.device.createTexture({size:[w,h],format:config.format,
          usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
      }};
    shims.set(this,shim);return shim;
  };
}
async function main(){
 const server=http.createServer(async(req,res)=>{
   const p=new URL(req.url,'http://127.0.0.1').pathname;
   if(!/^\/(?:build\/(?:webgpu\/)?|test\/fixtures\/tinynedo-curtain\/(?:vendor\/(?:weights\/|shaders\/)?)?)[\w.-]+$/.test(p)){
     res.writeHead(404).end();return;
   }
   try{
     const data=await fs.readFile(path.join(root,p));
     const ext=path.extname(p);
     res.writeHead(200,{'Content-Type':({'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html; charset=utf-8','.wasm':'application/wasm','.json':'application/json'})[ext]??'text/plain'}).end(data);
   }catch{res.writeHead(404).end();}
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.AIR_EVIDENCE_BROWSER_EXECUTABLE,
    args:software?['--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--enable-unsafe-swiftshader']:[]});
  const page=await browser.newPage({viewport:{width:900,height:670}});
  if(software)await page.addInitScript(offscreenCanvas);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
  const url='http://127.0.0.1:'+server.address().port+demo;
  await page.goto(url+'index.html?manual');
  await page.waitForFunction(()=>window.__curtainProbe||document.querySelector('#status')?.dataset.error,{}, {timeout:60000});
  assert.equal(await page.locator('#status').textContent(),'WebGPU · FP32');
  const frame=await page.locator('#GameCanvas').boundingBox();
  assert.ok(frame);
  await page.mouse.move(frame.x+frame.width/2-100,frame.y+frame.height/2);
  await page.mouse.down();
  await page.waitForFunction(()=>window.__curtainProbe.pull!==null);
  const pick=await page.evaluate(()=>window.__curtainProbe.pull);
  assert.ok(pick?.index>=33);
  await page.mouse.move(frame.x+frame.width/2-66,frame.y+frame.height/2+20);
  const moved=await page.evaluate(()=>window.__curtainProbe.pull);
  assert.equal(moved.index,pick.index);
  assert.ok(moved.target[0]>pick.target[0]&&moved.target[1]<pick.target[1]);
  await page.mouse.up();
  assert.equal(await page.evaluate(()=>window.__curtainProbe.pull),null);
  await page.locator('#pause').click();
  assert.equal(await page.locator('#pause').getAttribute('aria-pressed'),'true');
  await page.locator('#pause').click();
  assert.equal(await page.locator('#pause').getAttribute('aria-pressed'),'false');
  const result=await page.evaluate(async()=>{
   const check=(v,msg)=>{if(!v)throw new Error(msg);};
   const p=window.__curtainProbe,a=p.field,gpu=p.owner.nativeDevice;
   const {fixedSphere,dimensions,physicsOptions}=await import('./curtain.mjs');
   const {TinyNedoWebGPUSolver}=await import('./vendor/engine.mjs');
   const {buildClothGrid}=await import('./vendor/mesh.mjs');
   const referenceMesh=buildClothGrid(33,33,dimensions.width,dimensions.height,{
    origin:[0,dimensions.top,0],pinMask:(_x,_y,_z,i)=>i<33,
   });
   const text=async file=>{const res=await fetch('./vendor/'+file);if(!res.ok)throw new Error(file);return res.text();};
   const encoding=atob((await text('weights/tiny_nedo_v3_w32.f32.bin.b64')).trim());
   const referenceBytes=Uint8Array.from(encoding,c=>c.charCodeAt(0)).buffer;
   const names={physics:'physics_grad',tet:'tet_grad',nedo:'tiny_nedo_v2',superV3:'tiny_nedo_v3_super',dat:'planar_dat'};
   const shaders=Object.fromEntries(await Promise.all(Object.entries(names).map(async([k,v])=>[k,await text('shaders/'+v+'.wgsl')])));
   const upstreamAllocations=[];
   const reference=new TinyNedoWebGPUSolver(gpu,referenceMesh,referenceBytes,shaders,{trackBuffer:b=>upstreamAllocations.push(b)});
   const format=navigator.gpu.getPreferredCanvasFormat();
   const b=await p.createCurtain(p.owner,{format});
   gpu.pushErrorScope('validation');
   const allocation=gpu.createBuffer.bind(gpu);
   const read=async(buf,size)=>{const staging=allocation({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    try{const c=gpu.createCommandEncoder();c.copyBufferToBuffer(buf,0,staging,0,size);gpu.queue.submit([c.finish()]);
      await staging.mapAsync(GPUMapMode.READ);return new Float32Array(staging.getMappedRange().slice(0));}
    finally{if(staging.mapState==='mapped')staging.unmap();staging.destroy();}};
   const map=(field,key='positions')=>read(field.probe()[key],field.info.vertices*16);
   const target=gpu.createTexture({size:[320,256],format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
   const color=async()=>{
      const buf=allocation({size:1280*256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      try{const c=gpu.createCommandEncoder();c.copyTextureToBuffer({texture:target},{buffer:buf,bytesPerRow:1280},[320,256]);gpu.queue.submit([c.finish()]);
        await buf.mapAsync(GPUMapMode.READ);return new Uint8Array(buf.getMappedRange().slice(0));}
      finally{if(buf.mapState==='mapped')buf.unmap();buf.destroy();}
   };
   const digest=arr=>{let h=2166136261;for(const x of arr)h=Math.imul(h^x,16777619);return h>>>0;};
   const maxDelta=(x,y,limit=x.length)=>{let delta=0;for(let i=0;i<limit;i++)if(i%4!==3)delta=Math.max(delta,Math.abs(x[i]-y[i]));return delta;};
   try{
    const rest=a.probe().rest;
    a.frame(target,{step:false});
    const art0=await color();
    let changed=0;for(let i=0;i<art0.length;i+=4)if(Math.max(...art0.subarray(i,i+3))>80)changed++;
    check(changed>5000,'render target missing cloth and sphere');
    const cleanB=await map(b);
    const noSphere=[0,-10,0,0];
    for(let i=0;i<5;i++){a.frame(target,{sphere:fixedSphere,wind:0});b.frame(target,{sphere:noSphere,wind:0});}
    const contact=await map(a), baseline=await map(b);
    for(let i=0;i<5;i++){
      const encoder=gpu.createCommandEncoder();
      reference.encodeStep(encoder,{...physicsOptions,spherePos:fixedSphere,wind:[0,0,0],pullStiffness:0,pinchRadius:0.055});
      gpu.queue.submit([encoder.finish()]);
    }
    const upstreamParity=maxDelta(contact,await read(reference.posCurrBuf,1089*16));
    check(upstreamParity<0.003,'position parity against standalone upstream core');
    check(maxDelta(contact,baseline)>0.06,'sphere produces no measurable contact');
    const bBefore=await map(b);
    const pull={index:27*33+13,target:[-0.65,0.62,0.57]};
    // Exercise the actual solver while intercepting any non-test mapAsync.
    const oldMap=GPUBuffer.prototype.mapAsync;let unexpected=0;
    GPUBuffer.prototype.mapAsync=function(...args){unexpected++;return oldMap.apply(this,args);};
    try{for(let i=0;i<10;i++)a.frame(target,{sphere:fixedSphere,wind:1,pull});}
    finally{GPUBuffer.prototype.mapAsync=oldMap;}
    check(unexpected===0,'simulation read back GPU data');
    const art1=await color(),pulled=await map(a),normals=await map(a,'normals');
    check(digest(art0)!==digest(art1),'deformation did not affect actual render pixels');
    check(maxDelta(contact,pulled)>0.08,'pull and wind produce no displacement');
    check(maxDelta(bBefore,await map(b))===0,'instance A changed B');
    const pinned=maxDelta(pulled,rest,33*4);
    check(pinned<1e-5,'pinned vertices drift');
    check(pulled.every(Number.isFinite)&&normals.every(Number.isFinite),'nonfinite GPU result');
    let normalMax=0;for(let i=0;i<normals.length;i+=4)normalMax=Math.max(normalMax,Math.abs(Math.hypot(normals[i],normals[i+1],normals[i+2])-1));
    check(normalMax<1e-4,'nonunit normals');
    const frames=a.info.frameCount;
    a.frame(target,{step:false});
    check(a.info.frameCount===frames&&maxDelta(pulled,await map(a))===0,'draw-only frame advanced physics');
    const radius=fixedSphere[3];let maxPenetration=0;
    for(let i=33*4;i<contact.length;i+=4)maxPenetration=Math.max(maxPenetration,radius-Math.hypot(contact[i]-fixedSphere[0],contact[i+1]-fixedSphere[1],contact[i+2]-fixedSphere[2]));
    const resources=a.info.liveResources;
    a.dispose();a.dispose();
    check(a.info.liveResources===0&&a.info.destroyed,'resources not released');
    b.frame(target,{sphere:noSphere,wind:0});
    check(b.info.frameCount===6&&maxDelta(cleanB,await map(b))>0,'other instance fails after release');
    const gpuError=await gpu.popErrorScope();check(!gpuError,gpuError?.message);
    return {vertices:1089,triangles:2048,simulationFrames:frames,visiblePixels:changed,pinnedMaxDelta:pinned,
      upstreamPositionMaxDelta:upstreamParity,collisionDelta:maxDelta(contact,baseline),maxPenetrationAfterFiveSteps:maxPenetration,pullAndWindDelta:maxDelta(contact,pulled),
      normalLengthMaxError:normalMax,aTrackedResourcesReleased:resources,steadyFrameMaps:unexpected};
   }finally{for(const buf of upstreamAllocations)buf.destroy();b.dispose();target.destroy();p.release();}
  });
  assert.deepEqual(errors,[]);
  const live=await browser.newPage({viewport:{width:900,height:670}});
  const liveErrors=[];
  live.on('pageerror',e=>liveErrors.push(e.message));
  live.on('console',e=>{if(e.type()==='error')liveErrors.push(e.text());});
  if(software)await live.addInitScript(offscreenCanvas);
  await live.goto(url+'index.html?probe');
  await live.waitForFunction(()=>window.__curtainProbe?.field?.info.frameCount>=3,{}, {timeout:60000});
  await live.locator('#wind').fill('0');
  await live.locator('#GameCanvas').scrollIntoViewIfNeeded();
  const box=await live.locator('#GameCanvas').boundingBox(), ar=box.width/box.height;
  const pixel=(x,y)=>[box.x+box.width/2+x*box.width/(2.18*Math.max(ar,1)),
     box.y+box.height/2-(y-.985)*box.height/(2.18*Math.max(1/ar,1))];
  const snapshot=async()=>live.evaluate(async()=>{
    const {field,owner}=window.__curtainProbe;
    const gpu=owner.nativeDevice,p=field.probe().positions;
    const b=gpu.createBuffer({size:1089*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    try{
      const e=gpu.createCommandEncoder();e.copyBufferToBuffer(p,0,b,0,1089*16);gpu.queue.submit([e.finish()]);
      await b.mapAsync(GPUMapMode.READ);return Array.from(new Float32Array(b.getMappedRange()));
    }finally{if(b.mapState==='mapped')b.unmap();b.destroy();}
  });
  const before=await snapshot();
  await live.mouse.move(...pixel(-0.58,0.66));await live.mouse.down();
  await live.waitForFunction(()=>window.__curtainProbe.pull!==null);
  const held=await live.evaluate(()=>({index:window.__curtainProbe.pull.index,frame:window.__curtainProbe.field.info.frameCount}));
  await live.mouse.move(...pixel(-1.47,0.72),{steps:5});
  await live.waitForFunction(frame=>window.__curtainProbe.field.info.frameCount>=frame+15,held.frame,{timeout:60000});
  await live.evaluate(()=>document.querySelector('#pause').click());
  await live.waitForTimeout(100);
  const bent=await snapshot();
  let pullDistance=0;
  for(let i=0;i<bent.length;i+=4)pullDistance=Math.max(pullDistance,Math.hypot(bent[i]-before[i],bent[i+1]-before[i+1],bent[i+2]-before[i+2]));
  assert.ok(pullDistance>.12,'trusted gesture did not visibly bend the live cloth');
  await live.mouse.up();
  assert.equal(await live.evaluate(()=>window.__curtainProbe.pull),null);
  const candidates=await live.evaluate(async()=>{
    const f=window.__curtainProbe.field;
    let edge=null,vacated=null;
    const offsets=[[0,0],[.009,.009],[-.009,.009],[.009,-.009],[-.009,-.009]];
    const stable=async(x,y,hit)=>{
      for(const [dx,dy] of offsets)if(Boolean(await f.pick(x+dx,y+dy))!==hit)return false;
      return true;
    };
    for(let y=.46;y<=1.40;y+=.045){
      for(const x of [-.87,-.83,-.93])if(!edge&&await stable(x,y,true))edge=[x,y];
      for(const x of [.74,.68,.62])if(!vacated&&await stable(x,y,false))vacated=[x,y];
      if(edge&&vacated)break;
    }
    return {edge,vacated};
  });
  assert.ok(candidates.edge,'no visible bent cloth outside rest rectangle');
  assert.ok(candidates.vacated,'no vacated sample inside rest rectangle');
  await live.mouse.move(...pixel(...candidates.edge));await live.mouse.down();
  await live.waitForFunction(()=>!window.__curtainProbe.picking);
  assert.ok(await live.evaluate(()=>window.__curtainProbe.pull),'real mouse did not re-grab bent edge');
  await live.mouse.up();
  await live.mouse.move(...pixel(...candidates.vacated));await live.mouse.down();await live.waitForFunction(()=>!window.__curtainProbe.picking);
  assert.equal(await live.evaluate(()=>window.__curtainProbe.pull),null,'empty area grabbed');
  await live.mouse.up();
  assert.deepEqual(liveErrors,[]);
  const unsupported=await browser.newPage();
  await unsupported.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
  await unsupported.goto(url+'index.html');
  await unsupported.waitForFunction(()=>document.querySelector('#status')?.dataset.error);
  assert.match(await unsupported.locator('#status').textContent(),/WebGPU/i);
  assert.equal(await unsupported.evaluate(()=>Boolean(window.__curtainProbe)),false);
  console.log(JSON.stringify({backend:software?'Chromium native WebGPU API / SwiftShader offscreen':'Chromium native WebGPU / canvas',gpuUnavailableRejected:true,trustedMouseDrag:true,livePointerDeformation:pullDistance,bentEdgeRegrab:candidates.edge,vacatedPointRejected:candidates.vacated,pauseControlToggled:true,...result},null,2));
 }finally{await browser?.close();await new Promise(ok=>{server.close(ok);server.closeAllConnections?.();});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
