import * as m from '/build/cocosair.module.js';
const args=new URL(location.href).searchParams,mode=args.get('mode')||'stock',scale=Number(args.get('scale')||1);
const effects=await(await fetch('/vendor/custom-effects.json')).json();
m.settings.overrideSettings('rendering','customPipeline',true);
m.settings.overrideSettings('rendering','effectSettingsPath','/vendor/custom-layout.bin');
m.macro.CUSTOM_PIPELINE_NAME='Custom';
const register=()=>{for(const data of effects)Object.assign(new m.EffectAsset(),data).onLoaded();};
m.game.onPreProjectInitDelegate.add(register);
let app;try{app=await m.createAirApp({canvas:'#GameCanvas',renderer:'webgpu',pixelRatioCap:1});}finally{m.game.onPreProjectInitDelegate.remove(register);}
if(!m.director.root.usesCustomPipeline)throw Error('Custom pipeline not initialized');
// Record actual browser shader translation errors separately from the public fallback reason.
const shaderDiagnostics=[];
const device=m.director.root.device;
if(args.get('diagnostics')==='1'){
 const glslang=device.glslang, original=glslang.compileGLSL;
 glslang.compileGLSL=function(source,...rest){try{return original.call(this,source,...rest);}catch(error){shaderDiagnostics.push({stage:rest[0],source,error:String(error)});throw error;}};
 const twgsl=device.twgsl, convert=twgsl.convertSpirV2WGSL;
 twgsl.convertSpirV2WGSL=function(...rest){try{return convert.apply(this,rest);}catch(error){shaderDiagnostics.push({stage:'WGSL translation',error:String(error)});throw error;}};
}

const builder=m.rendering.getCustomPipeline('Custom'),scene=new m.Scene('TAAU prior depth and native UI regression'),W=160,H=96;
function camera(name,layer,priority=0){
 const n=new m.Node(name);scene.addChild(n);n.setPosition(0,0,5);n.lookAt(m.Vec3.ZERO);
 const c=n.addComponent(m.Camera);c.projection=m.Camera.ProjectionType.ORTHO;c.orthoHeight=H/2;c.near=.1;c.far=20;c.visibility=layer;c.priority=priority;
 c.clearFlags=m.Camera.ClearFlag.SOLID_COLOR;c.clearColor=new m.Color(0,0,0,255);
 const rt=new m.RenderTexture();rt.reset({width:W,height:H});c.targetTexture=rt;return {n,c,rt};
}
const main=camera('Main low-res scene',m.Layers.Enum.DEFAULT),ui=camera('Independent native UI',m.Layers.Enum.UI_2D,10);
if(args.get('perspective')==='1'){main.n.setPosition(0,0,100);main.n.lookAt(m.Vec3.ZERO);main.c.projection=m.Camera.ProjectionType.PERSPECTIVE;main.c.fov=50;main.c.far=200;}
main.c.usePostProcess=true;const pp=main.n.addComponent(m.postProcess.PostProcess);pp.global=true;pp.shadingScale=scale;main.c.postProcess=pp;
const taa=main.n.addComponent(m.postProcess.TAA);taa.enabled=mode!=='off';taa.sampleScale=Number(args.get('jitter')||0);taa.feedback=.9;
if(mode==='candidate'){taa.temporalUpscale=true;taa.reconstructionFilter=args.get('filter')||'lanczos2';}
if(args.get('fsr')==='1')main.n.addComponent(m.postProcess.FSR);
if(args.get('isolation')==='1')taa.isolateTransparentHistory=true;
let aux,auxTaa;
if(args.get('twoCamera')==='1'){
 aux=camera('Second independent temporal camera',m.Layers.Enum.DEFAULT,5);aux.n.setPosition(8,0,5);aux.n.lookAt(new m.Vec3(8,0,0));aux.c.usePostProcess=true;
 const auxPP=aux.n.addComponent(m.postProcess.PostProcess);auxPP.shadingScale=.67;aux.c.postProcess=auxPP;
 auxTaa=aux.n.addComponent(m.postProcess.TAA);auxTaa.temporalUpscale=true;auxTaa.feedback=.9;auxTaa.sampleScale=0;
 if(args.get('disableMain')==='1')taa.enabled=false;
}
const mesh=m.utils.createMesh(m.primitives.box());
function rect(name,x,y,z,w,h,tone){
 const n=new m.Node(name);scene.addChild(n);n.layer=m.Layers.Enum.DEFAULT;n.setPosition(x,y,z);n.setScale(w,h,.05);
 const r=n.addComponent(m.MeshRenderer);r.mesh=mesh;const mat=new m.Material();mat.initialize({effectName:'builtin-unlit',technique:0});
 mat.setProperty('mainColor',new m.Color(tone,tone,tone,255));r.setMaterial(mat,0);return {n,r,mat};
}
rect('Black far plane',0,0,-1,W,H,0);
// Same-neighbor current background depth cannot exclude old foreground history from clamp.
rect('Far bright fence',-4.5,0,-.995,1,24,236);
const mover=rect('Near moving opaque piece',-7,0,0,4,20,236);
const stable=rect('Same-depth stable temporal color',30,24,-.5,24,12,236);
rect('Stable-color contrast stripe',42.5,24,-.495,1,12,236);
if(args.get('motion')==='1'&&!taa.trackRigidMotion(mover.r))throw Error('track rigid failed');
const motionCase=args.get('authored');
let motionMap, motionStripe;
if(motionCase){
 motionStripe=rect('Moving same-depth contrast stripe',-5.5,0,.005,1,20,236);
 if(motionCase==='auto'){taa.autoRigidMotion=true;if(auxTaa)auxTaa.autoRigidMotion=true;}
 if(motionCase!=='none'&&motionCase!=='auto'){
  motionMap=new m.Texture2D();motionMap.reset({width:W,height:H,format:m.Texture2D.PixelFormat.RGBA32F});
  motionMap.setFilters(m.Texture2D.Filter.NEAREST,m.Texture2D.Filter.NEAREST);taa.motionVectorTexture=motionMap;
 }
}
const canvasNode=new m.Node('Native pixel UI canvas');scene.addChild(canvasNode);canvasNode.layer=m.Layers.Enum.UI_2D;
const uiTransform=canvasNode.addComponent(m.UITransform);uiTransform.setContentSize(W,H);
const canvas=canvasNode.addComponent(m.Canvas);canvas.alignCanvasWithScreen=false;canvas.cameraComponent=ui.c;
// Actual Graphics/UITransform, not a 3D placeholder or CSS overlay.
const pattern=new m.Node('Native one-pixel UI bars');canvasNode.addChild(pattern);pattern.layer=m.Layers.Enum.UI_2D;pattern.addComponent(m.UITransform).setContentSize(W,H);
const g=pattern.addComponent(m.Graphics);
g.fillColor=new m.Color(255,255,255,255);for(let i=0;i<16;i+=2)g.rect(-28+i,21,1,11);g.fill();
g.fillColor=new m.Color(30,220,255,255);g.rect(5,18,3,15);g.fill();
let active=[],captureCamera,autoMotionTexture,auxMotionTexture;
const orig=builder.renderCamera;
builder.renderCamera=function(c,pipeline){
 const name=c===main.c.camera?'main':c===ui.c.camera?'ui':c===aux?.c.camera?'aux':null;if(!name)return orig.call(this,c,pipeline);
 const add=pipeline.addRenderPass,restore=[];
 pipeline.addRenderPass=function(w,h,layout,...rest){const pass=add.call(this,w,h,layout,...rest);const row={camera:name,w,h,layout,passName:null,inputs:{},outputs:[]};active.push(row);
 const tx=pass.addTexture;restore.push(()=>pass.addTexture=tx);pass.addTexture=function(id,b,...more){row.inputs[b]=id;return tx.call(this,id,b,...more);};
 const rt=pass.addRenderTarget;restore.push(()=>pass.addRenderTarget=rt);pass.addRenderTarget=function(id,...more){row.outputs.push(id);return rt.call(this,id,...more);};
 const aq=pass.addQueue;restore.push(()=>pass.addQueue=aq);pass.addQueue=function(...more){const q=aq.call(this,...more),quad=q.addCameraQuad;restore.push(()=>q.addCameraQuad=quad);q.addCameraQuad=function(c,mat,...r){
  row.passName=pass.name;const options=mat.getProperty('airTemporalOptions');if(options)row.temporal=[options.x,options.y,options.z,options.w];if(options?.z===2&&pass.name.startsWith('CameraTAAUResolve')){if(name==='main')autoMotionTexture=mat.getProperty('airObjectMotionTex');else if(name==='aux')auxMotionTexture=mat.getProperty('airObjectMotionTex');}
  const v=mat.getProperty('taaParams1');if(v)row.params=[v.x,v.y,v.z,v.w]; const sz=mat.getProperty('taaTextureSize');if(sz)row.size=[sz.x,sz.y,sz.z,sz.w];
  return quad.call(this,c,mat,...r);
 };return q;};return pass;};
 try{return orig.call(this,c,pipeline);}finally{for(const undo of restore.reverse())undo();pipeline.addRenderPass=add;}
};
const clock=m.createStepClock({stepTimeoutMs:10000});app.run(scene);clock.begin();
const gpu=m.director.root.device.nativeDevice;
if(!gpu)throw Error('native WebGPU unavailable');
const read=async target=>{const w=target.width,h=target.height,bpr=Math.ceil(w*4/256)*256,buffer=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:target.getGFXTexture().gpuTexture.gpuTexture},{buffer,bytesPerRow:bpr,rowsPerImage:h},{width:w,height:h,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await buffer.mapAsync(GPUMapMode.READ);const raw=new Uint8Array(buffer.getMappedRange()),out=new Uint8Array(w*h*4);for(let y=0;y<h;y++)out.set(raw.subarray((h-1-y)*bpr,(h-1-y)*bpr+w*4),y*w*4);return Array.from(out);}finally{buffer.destroy();}};

function fromHalf(v){const sign=v&0x8000?-1:1,e=v>>10&31,f=v&1023;return sign*(e===0?Math.pow(2,-14)*f/1024:e===31?(f?NaN:Infinity):Math.pow(2,e-15)*(1+f/1024));}
async function readAutoMotion(tex){const w=tex.width,h=tex.height,bpr=Math.ceil(w*8/256)*256,b=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:tex.gpuTexture.gpuTexture},{buffer:b,bytesPerRow:bpr,rowsPerImage:h},{width:w,height:h,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);const a=new Uint16Array(b.getMappedRange());return {width:w,height:h,at:[74,81].map(x=>Array.from(a.slice((Math.floor(h/2)*bpr/2+Math.floor(x*w/W)*4),(Math.floor(h/2)*bpr/2+Math.floor(x*w/W)*4)+4),fromHalf))};}finally{b.destroy();}}
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(data))),b=>b.toString(16).padStart(2,'0')).join('');
function png(raw,w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),img=ctx.createImageData(w,h);for(let y=0;y<h;y++)img.data.set(raw.slice((h-1-y)*w*4,(h-y)*w*4),y*w*4);ctx.putImageData(img,0,0);return c.toDataURL('image/png');}
const records=[];taa.resetHistory();auxTaa?.resetHistory();let priorPerspective;
function perspectiveOracle(prior){const c=main.c.camera,unproject=(x,y,z)=>{const q=new m.Vec4(x,y,z,1);m.Vec4.transformMat4(q,q,c.matViewProjInv);return new m.Vec3(q.x/q.w,q.y/q.w,q.z/q.w);};return [74,81].map(x=>{const uvx=(x+.5)/W,uvy=(Math.floor(H/2)+.5)/H,near=unproject(2*uvx-1,1-2*uvy,0),far=unproject(2*uvx-1,1-2*uvy,1),t=(-.975-near.z)/(far.z-near.z),point=new m.Vec3(near.x+(far.x-near.x)*t,near.y+(far.y-near.y)*t,-.975),clip=new m.Vec4(point.x,point.y,point.z,1),view=clip.clone();m.Vec4.transformMat4(clip,clip,prior.vp);m.Vec4.transformMat4(view,view,prior.view);return [clip.x/clip.w*.5+.5-uvx,-clip.y/clip.w*.5+.5-uvy,Math.abs(view.z/view.w),1];});}
try{
 gpu.pushErrorScope('validation');
 const frames=args.get('sequence')==='1'?8:auxTaa?4:2;
 for(let i=0;i<frames;i++){
  mover.n.setPosition(-7+(i%2)*8,0,0);
  if(motionStripe){
   motionStripe.n.setPosition(-5.5+(i%2)*8,0,.005);
   if(i===1)mover.r.getMaterialInstance(0).setProperty('mainColor',new m.Color(116,116,116,255));
   if(motionMap){
    const data=new Float32Array(W*H*4);
    if(i===1){for(let y=38;y<58;y++)for(let x=79;x<83;x++){
      const at=(y*W+x)*4;data[at]=motionCase==='wrong-vector'?8/W:-8/W;data[at+2]=motionCase==='wrong-depth'?99:4.975;data[at+3]=1;
    }}motionMap.uploadData(data);
   }
  }
  if(i===1)stable.r.getMaterialInstance(0).setProperty('mainColor',new m.Color(116,116,116,255));
  if(i===1&&args.get('unsupported')==='1')mover.r.getMaterialInstance(0).recompileShaders({USE_ALPHA_TEST:true});
  if(i===1&&args.get('newObject')==='1')rect('New nearer rigid occluder',1,0,.1,4,20,116);
  if(i===1&&args.get('blend')==='1')mover.r.getMaterialInstance(0).overridePipelineStates({blendState:{targets:[{blend:true}]}},0);
  if(i===1&&args.get('perspective')==='1')main.n.lookAt(new m.Vec3(35,0,0));
  if(args.get('sequence')==='1'){
   if(i===2){main.n.setPosition(2,0,5);main.n.lookAt(new m.Vec3(2,0,0));}
   if(i===3){main.n.setPosition(0,0,5);main.n.lookAt(m.Vec3.ZERO);taa.resetHistory();}
   if(i===4){pp.shadingScale=.67;}
   if(i===5){pp.shadingScale=1;}
   if(i===6){main.rt.resize(192,112);main.c.orthoHeight=56;}
  }
  if(auxTaa){
   if(i===1)taa.resetHistory();
   if(i===2)auxTaa.enabled=false;
   if(i===3)auxTaa.enabled=true;
  }
  active=[];autoMotionTexture=undefined;auxMotionTexture=undefined;await clock.step();const raw=await read(main.rt),u=await read(ui.rt),w=main.rt.width,h=main.rt.height;
  if(raw.length!==w*h*4||u.length!==W*H*4)throw Error('Native RT readback extent mismatch');
  const scan=Array.from({length:17},(_,n)=>raw[(h/2*w+(w-W)/2+69+n)*4]);
  const stableScan=Array.from({length:5},(_,n)=>raw[((h/2+24)*w+(w-W)/2+119+n)*4]);
  const uiScan=Array.from({length:22},(_,n)=>u[((H/2+25)*W+50+n)*4]);
  const auxRaw=aux?await read(aux.rt):null;const auxHash=auxRaw?await digest(auxRaw):null;
  const oracle=args.get('perspective')==='1'&&priorPerspective?perspectiveOracle(priorPerspective):null;if(args.get('perspective')==='1')priorPerspective={vp:main.c.camera.matViewProj.clone(),view:main.c.camera.matView.clone()};
  records.push({i,oracle,autoMotion:motionCase==='auto'&&autoMotionTexture?await readAutoMotion(autoMotionTexture):null,auxAutoMotion:auxMotionTexture?await readAutoMotion(auxMotionTexture):null,distinctMotionTextures:!!(autoMotionTexture&&auxMotionTexture&&autoMotionTexture!==auxMotionTexture),auxHash,extent:[w,h],scale:pp.shadingScale,draws:JSON.parse(JSON.stringify(active)),scan,stableScan,uiScan,mainHash:await digest(raw),uiHash:await digest(u),status:builder.getCameraPasses(main.c.camera).find(p=>p.name==='TAAPass')?.getTemporalUpscaleStatus?.(main.c.camera)});
  if(i===1||i===frames-1){(window.shots??={})['main-'+i]=png(raw,w,h);window.shots['ui-'+i]=png(u,W,H);if(auxRaw)window.shots['aux-'+i]=png(auxRaw,W,H);}
 }
 const validation=await gpu.popErrorScope();window.taauReceipt={records,mode,scale,webgpu:!!gpu,validation:validation?.message??null,shaderDiagnostics};
}catch(e){window.taauError=e.stack||String(e);window.taauReceipt={records,mode,scale};}finally{builder.renderCamera=orig;clock.end();await app.close();motionMap?.destroy();}
