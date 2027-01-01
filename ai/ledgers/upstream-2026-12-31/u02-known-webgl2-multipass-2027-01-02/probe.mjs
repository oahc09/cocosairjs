import * as cc from '/build/cocosair.module.js';

// Real ordinary WebGL2 scene: source camera has a two-program opaque/BLEND
// material, then a separate camera samples the first target into a different
// native render pass (RGBA16F). This application owns exact known packets;
// it is not automatic arbitrary-graph admission or asynchronous native GL compilation.
const canvas=document.querySelector('#GameCanvas');
const app=await cc.createAirApp({canvas,renderer:'webgl2',pixelRatioCap:1});
const device=cc.director.root.device,gl=device.gl,g=cc.gfx,pipeline=cc.director.root.pipeline;
pipeline.pipelineSceneData.isHDR=false;
const clock=cc.createStepClock({stepTimeoutMs:10000});
let phase='setup',currentProgram=null,nextId=0;
const ids=new WeakMap(),attached=new WeakMap(),programMarker=new WeakMap(),traces=[],restores=[],owned=[],checks=[],terminal=[];
const id=x=>{if(!x)return null;if(!ids.has(x))ids.set(x,++nextId);return ids.get(x);};
function check(ok,label){checks.push({label,pass:!!ok});if(!ok)throw Error(label);}
function trace(method,fields={}){traces.push({phase,method,...fields});}
function wrap(obj,key,observer){
 const original=obj[key];
 obj[key]=function(...a){return observer(original.bind(this),a);};
 restores.push(()=>{obj[key]=original;});
}
const marker=src=>['BASE','BLEND','COMPOSITE','FAULT'].find(q=>src?.includes('AIR_MULTI_'+q))||'other';
wrap(gl,'compileShader',(fn,[s])=>{const r=fn(s),source=gl.getShaderSource(s),kind=marker(source);if(kind!=='other'||phase.includes('preflight')||phase.endsWith('-frame'))trace('compile',{kind,success:!!gl.getShaderParameter(s,gl.COMPILE_STATUS),shaderType:gl.getShaderParameter(s,gl.SHADER_TYPE),source,log:gl.getShaderInfoLog(s)});return r;});
wrap(gl,'attachShader',(fn,[p,s])=>{const r=fn(p,s);const a=attached.get(p)||[];a.push(marker(gl.getShaderSource(s)));attached.set(p,a);return r;});
wrap(gl,'linkProgram',(fn,[p])=>{const r=fn(p),kind=(attached.get(p)||[]).find(v=>v!=='other')||'other';programMarker.set(p,kind);if(kind!=='other')trace('link',{kind,program:id(p),linked:!!gl.getProgramParameter(p,gl.LINK_STATUS),log:gl.getProgramInfoLog(p)});return r;});
wrap(gl,'useProgram',(fn,[p])=>{const r=fn(p);currentProgram=p;return r;});
for(const m of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced'])
 wrap(gl,m,(fn,a)=>{const r=fn(...a);trace('draw',{kind:programMarker.get(currentProgram)||'other',nativeProgram:id(currentProgram),framebuffer:id(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING))});return r;});
const manager=cc.PipelineStateManager;
wrap(manager,'getOrCreatePipelineState',(fn,a)=>{const r=fn(...a);trace('pso',{program:a[1].program,renderPass:a[3].hash,passHash:a[1].hash,shader:a[2].typedID,pso:id(r)});return r;});
const bank=new cc.AssetBank(),assetURL=new URL('/asset.png',location.href).href,ctrl=new AbortController();
const subscription=(name,p)=>p.then(value=>{terminal.push({name,state:'ready'});return{value,state:'ready'};},error=>{terminal.push({name,state:'rejected',code:error.code,message:String(error.message)});return{error,state:'rejected'};});
const own=x=>(owned.push(x),x);
function makeSeed(name,body){return own(cc.createAirScreenEffect({name,constants:['tint'],samplers:['pattern'],body}));}
function combine(name,fault){
 const first=makeSeed(name+'-seed-base',`void main(){vec4 AIR_MULTI_BASE=texture(pattern,v_uv);cc_FragColor=AIR_MULTI_BASE*tint;}`);
 const second=makeSeed(name+'-seed-overlay',fault?'void main(){cc_FragColor=AIR_MULTI_FAULT;}':`void main(){if(v_uv.x>=0.5)discard;vec4 AIR_MULTI_BLEND=texture(pattern,v_uv);cc_FragColor=vec4(0.0,0.0,AIR_MULTI_BLEND.b*tint.b,tint.a);}`);
 const shaderA=structuredClone(first.shaders[0]),shaderB=structuredClone(second.shaders[0]);
 const passA=structuredClone(first.techniques[0].passes[0]),passB=structuredClone(second.techniques[0].passes[0]);
 shaderA.name=name+'|base';shaderB.name=name+'|overlay';passA.program=shaderA.name;passB.program=shaderB.name;
 passA.priority=100;passB.priority=101;
 passA.depthStencilState={depthTest:true,depthWrite:true,depthFunc:g.ComparisonFunc.LESS_EQUAL};
 passB.depthStencilState={depthTest:true,depthWrite:false,depthFunc:g.ComparisonFunc.LESS_EQUAL};
 passB.blendState={targets:[{blend:true,blendSrc:g.BlendFactor.SRC_ALPHA,blendDst:g.BlendFactor.ONE_MINUS_SRC_ALPHA,blendSrcAlpha:g.BlendFactor.ONE,blendDstAlpha:g.BlendFactor.ONE_MINUS_SRC_ALPHA}]};
 const effect=own(Object.assign(new cc.EffectAsset(),{name,techniques:[{passes:[passA,passB]}],shaders:[shaderA,shaderB]}));effect.onLoaded();return effect;
}
const CAP=1<<18,OUT=1<<19,scene=new cc.Scene('U02 async multi-program and multi-renderpass image workflow');
const mesh=own(cc.utils.createMesh({positions:[-1,-1,0,1,-1,0,-1,1,0,1,1,0],uvs:[0,0,1,0,0,1,1,1],indices:[0,1,2,1,3,2]},undefined,{calculateBounds:true}));
function camera(name,layer,priority){
 const n=new cc.Node(name);scene.addChild(n);n.setPosition(0,0,3);
 const c=n.addComponent(cc.Camera);c.projection=cc.Camera.ProjectionType.ORTHO;c.orthoHeight=1;c.near=.1;c.far=10;c.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;c.clearColor=new cc.Color(0,0,0,255);c.visibility=layer;c.priority=priority;return c;
}
function quad(name,layer){const n=new cc.Node(name);scene.addChild(n);n.layer=layer;const r=n.addComponent(cc.MeshRenderer);r.mesh=mesh;return r;}
const cap=camera('source',CAP,-10),out=camera('dependent',OUT,0),sourceRenderer=quad('layered texture material',CAP),outputRenderer=quad('dependent texture sampler',OUT);
let a,b,detachA,detachB,unbind,texture,rawBad,rawGood,composite,activeSource,resourceResult,errorObserved,frame=0;
const receipt={},images={},rawCaptures={};
function rawBytes(bytes){const a=new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);let text='';for(let i=0;i<a.length;i+=16384)text+=String.fromCharCode(...a.subarray(i,i+16384));return btoa(text);}
function savePair(prefix,A,B){images[prefix+'A']=png(A.raw,A.w,A.h);images[prefix+'B']=png(B.raw,B.w,B.h);rawCaptures[prefix+'A']={type:A.raw.constructor.name,width:A.w,height:A.h,bytes:rawBytes(A.raw)};rawCaptures[prefix+'B']={type:B.raw.constructor.name,width:B.w,height:B.h,bytes:rawBytes(B.raw)};}
const hostMarker=()=>traces.filter(x=>x.method==='draw').length;
function constructMaterial(effect){const m=own(new cc.Material());m.initialize({effectAsset:effect});return m;}
function setSource(m){m.setProperty('tint',new cc.Vec4(1,0,0,1),0);m.setProperty('tint',new cc.Vec4(0,0,1,0.5),1);m.setProperty('pattern',texture,0);m.setProperty('pattern',texture,1);sourceRenderer.setSharedMaterial(m,0);activeSource=m;}
function prepareKnown(renderer,camera,target){
 const rpass=pipeline.getRenderPass(camera.camera.clearFlag,target.renderTexture.window.framebuffer);
 const rows=[];
 for(const sm of renderer.model.subModels){
  for(let k=0;k<sm.passes.length;k++){
   const p=sm.passes[k],sh=sm.shaders[k],pso=manager.getOrCreatePipelineState(device,p,sh,rpass,sm.inputAssembler);
   rows.push({program:p.program,passHash:p.hash,shader:sh.typedID,renderPass:rpass.hash,pso:id(pso)});
  }
 }
 return rows;
}
function png(bytes,width,height){const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d'),im=ctx.createImageData(width,height);for(let y=0;y<height;y++)for(let x=0;x<width*4;x++){const v=bytes[(height-1-y)*width*4+x];im.data[y*width*4+x]=bytes instanceof Float32Array?Math.round(Math.max(0,Math.min(1,v))*255):v;}ctx.putImageData(im,0,0);return c.toDataURL('image/png').split(',')[1];}
function pixels(t){const v=t.readColor(),w=t.info.width,h=t.info.height,values=(x,y)=>Array.from(v.subarray((y*w+x)*4,(y*w+x)*4+4));return {raw:v,w,h,left:values(Math.floor(w/4),Math.floor(h/2)),right:values(Math.floor(w*3/4),Math.floor(h/2)),info:t.info};}
function checkPixels(x,kind){
 const expected=kind==='a'?[[128,0,128,255],[255,0,0,255]]:[[0,128/255,128/255,1],[0,1,0,1]];
 let bad=0,max=0;
 for(let y=0;y<x.h;y++)for(let j=0;j<x.w;j++)for(let k=0;k<4;k++){
  const e=expected[j*2<x.w?0:1][k],delta=Math.abs(x.raw[(y*x.w+j)*4+k]-e);max=Math.max(max,delta);if(delta>(kind==='a'?1:.003))bad++;
 }
 return {bad,max};
}
try{
 // Do not start a target-scene frame until both actual asset and known pipelines are ready.
 app.run(scene);clock.begin();cc.director.on(cc.Director.EVENT_AFTER_DRAW,()=>frame++);
 phase='resource-pending';
 const pA=subscription('cancelled',bank.load(assetURL,{ext:'png',signal:ctrl.signal}));
 const pB=subscription('survivor',bank.load(assetURL,{ext:'png'}));
 await fetch('/control/entered');check(bank.inFlightCount===1&&terminal.length===0,'one shared native resource while both subscribers pending');
 ctrl.abort();const cancelled=await pA;check(cancelled.state==='rejected'&&bank.inFlightCount===1,'one subscriber cancels, peer remains in-flight');
 check(hostMarker()===0&&frame===0,'resource pending: no draw or completed frame');
 await fetch('/control/release');
 resourceResult=await pB;check(resourceResult.state==='ready'&&bank.refCount(assetURL,'png')===1&&bank.inFlightCount===0,'survivor owns actual decoded asset only');
 texture=own(new cc.Texture2D());texture.image=resourceResult.value;texture.setFilters(cc.Texture2D.Filter.NEAREST,cc.Texture2D.Filter.NEAREST);
 phase='allocate';
 a=cc.createAirRenderTarget({name:'first-rgba8',width:64,height:64,colorFormat:'rgba8',depthFormat:'depth24-stencil8',samples:1,filter:'nearest'});
 b=cc.createAirRenderTarget({name:'second-rgba16f',width:64,height:64,colorFormat:'rgba16f',depthFormat:'none',samples:1,filter:'nearest'});
 detachA=a.attachCamera(cap);detachB=b.attachCamera(out);
 const compositeEffect=makeSeed('u02-dependent-composite',`void main(){vec4 AIR_MULTI_COMPOSITE=texture(pattern,v_uv);cc_FragColor=vec4(AIR_MULTI_COMPOSITE.grb,1.0)*tint;}`);
 composite=constructMaterial(compositeEffect);composite.setProperty('tint',new cc.Vec4(1,1,1,1));outputRenderer.setSharedMaterial(composite,0);unbind=a.bindColor(composite,'pattern');
 rawBad=constructMaterial(combine('u02-first-fault',true));setSource(rawBad);
 check(rawBad.passes.length===2&&new Set(rawBad.passes.map(p=>p.program)).size===2,'real two-program material (base and blend)');
 phase='known-fault-preflight';
 try{prepareKnown(sourceRenderer,cap,a);}catch(e){errorObserved={message:String(e.message),code:e.code,stage:e.stage,shader:e.shader,source:e.source,numberedSource:e.numberedSource,driverLog:e.driverLog};}
 check(errorObserved?.code==='AIR_E_SHADER_COMPILE'&&errorObserved.stage==='fragment'&&errorObserved.source.includes('AIR_MULTI_FAULT')&&errorObserved.driverLog.includes('0:19'),'second material pass real native compile error with numbered source');
 errorObserved.sourceSHA256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(errorObserved.source))),x=>x.toString(16).padStart(2,'0')).join('');
 check(hostMarker()===0&&frame===0,'bad second pass: no partial frame in explicit known-packet prepare');
 sourceRenderer.setSharedMaterial(null,0);rawBad.destroy();
 phase='known-retry-preflight';
 rawGood=constructMaterial(combine('u02-first-retry',false));setSource(rawGood);
 check(rawGood.passes.length===2,'retry rebuilt two passes');
 const packets=[...prepareKnown(sourceRenderer,cap,a),...prepareKnown(outputRenderer,out,b)];
 receipt.packets=packets;check(packets.length===3&&new Set(packets.map(p=>p.renderPass)).size===2,'actual three known packets, two real render-pass identities');
 const prepLinks=traces.filter(x=>x.method==='link');
 const reusedBase=traces.find(x=>x.phase==='known-fault-preflight'&&x.method==='pso'&&x.program.endsWith('|base'));
 check(prepLinks.map(l=>l.kind).join(',')==='BASE,BLEND,COMPOSITE'&&prepLinks.every(x=>x.linked)&&packets[0].pso===reusedBase.pso&&packets[0].shader===reusedBase.shader,'three real programs linked before first complete frame; identical base reused from earlier attempt');
 check(hostMarker()===0&&frame===0,'no warmup frame or native draw before known preparation');
 phase='first-frame';
 await clock.step(1/60);
 const after=traces.filter(x=>x.phase==='first-frame'&&x.method==='pso'&&x.program.startsWith('u02-'));
 const nativeDraw=traces.filter(x=>x.phase==='first-frame'&&x.method==='draw'&&x.kind!=='other');
 check(after.length===3&&after.every(r=>packets.some(p=>p.pso===r.pso&&p.program===r.program&&p.renderPass===r.renderPass)),'first frame reused every known actual PSO');
 check(!traces.some(x=>x.phase==='first-frame'&&x.method==='compile'),'no native shader compilation in first actual frame');
 check(nativeDraw.map(x=>x.kind).join(',')==='BASE,BLEND,COMPOSITE'&&new Set(nativeDraw.map(x=>x.framebuffer)).size===2,'native render order two passes then dependent different framebuffer');
 check(frame===1,'one actual completed frame');
 const firstA=pixels(a),firstB=pixels(b);receipt.first={a:{left:firstA.left,right:firstA.right,check:checkPixels(firstA,'a'),info:firstA.info},b:{left:firstB.left,right:firstB.right,check:checkPixels(firstB,'b'),info:firstB.info}};
 savePair('first',firstA,firstB);
 check(receipt.first.a.check.bad===0&&receipt.first.b.check.bad===0,'whole-frame RGBA8 blend and dependent HDR readback agree with independent uniform texture math');
 phase='resize';
 const oldGeneration=a.info.generation,oldTexture=a.renderTexture;
 a.resize(96,64);
 check(a.info.generation>oldGeneration&&a.renderTexture!==oldTexture&&cap.targetTexture===a.renderTexture&&composite.getProperty('pattern')===a.texture,'native target replacement remains bound to current camera and dependent material');
 const packets2=[...prepareKnown(sourceRenderer,cap,a),...prepareKnown(outputRenderer,out,b)];receipt.resizePackets=packets2;
 phase='resized-frame';
 await clock.step(1/60);
 const nextA=pixels(a),nextB=pixels(b);receipt.resized={a:{left:nextA.left,right:nextA.right,check:checkPixels(nextA,'a'),info:nextA.info},b:{left:nextB.left,right:nextB.right,check:checkPixels(nextB,'b'),info:nextB.info}};
 savePair('resized',nextA,nextB);
 check(receipt.resized.a.check.bad===0&&receipt.resized.b.check.bad===0,'resized producer and dependent consumer remain mathematically correct');
 check(frame===2&&!traces.some(x=>x.phase==='resized-frame'&&x.method==='compile'),'second frame has no recompile after resource-only replacement');
 phase='restore';
 const middleGeneration=a.info.generation;
 a.resize(64,64);
 const packets3=[...prepareKnown(sourceRenderer,cap,a),...prepareKnown(outputRenderer,out,b)];receipt.restorePackets=packets3;
 check(a.info.generation>middleGeneration&&packets3.every((p,i)=>p.pso===packets[i].pso),'A-B-A target identities change without incompatible PSO recreation');
 phase='restored-frame';await clock.step(1/60);
 const restoreA=pixels(a),restoreB=pixels(b);receipt.restored={a:{left:restoreA.left,right:restoreA.right,check:checkPixels(restoreA,'a'),info:restoreA.info},b:{left:restoreB.left,right:restoreB.right,check:checkPixels(restoreB,'b'),info:restoreB.info}};
 savePair('restored',restoreA,restoreB);
 check(rawCaptures.firstA.bytes===rawCaptures.restoredA.bytes&&rawCaptures.firstB.bytes===rawCaptures.restoredB.bytes,'A-B-A actual original native RGBA8 and HDR binary exactly restored');
 const drawsFor=(p)=>traces.filter(t=>t.phase===p&&t.method==='draw'&&t.kind!=='other');
 const d1=drawsFor('first-frame'),d2=drawsFor('resized-frame'),d3=drawsFor('restored-frame');
 check(frame===3&&new Set([d1[0].framebuffer,d2[0].framebuffer,d3[0].framebuffer]).size===3&&d1[2].framebuffer===d2[2].framebuffer&&d1[2].framebuffer===d3[2].framebuffer,'actual three producer FBO generations, stable consumer framebuffer, three complete frames');
 check(!traces.some(x=>x.phase==='restored-frame'&&x.method==='compile'),'A-B-A restored frame requires no native shader compile');
 phase='cleanup';unbind();detachA();detachB();a.dispose();b.dispose();
 sourceRenderer.mesh=null;sourceRenderer.setSharedMaterial(null,0);outputRenderer.mesh=null;outputRenderer.setSharedMaterial(null,0);
 check(a.info.disposed&&b.info.disposed&&cap.targetTexture===null&&out.targetTexture===null&&composite.getProperty('pattern')!==a.texture,'detach/unbind/dispose exact owned target lifecycle');
 check(bank.release(assetURL,'png')&&bank.size===0&&bank.inFlightCount===0,'last shared asset owner retired');
 check(gl.getError()===gl.NO_ERROR,'no GL error after successful frames and cleanup');
 receipt.result='PASS_SCOPED_KNOWN_WEBGL2_MULTIPASS';
}catch(e){receipt.error={message:String(e.message),stack:e.stack,code:e.code};}finally{
 try{clock.end();bank.releaseAll();for(const item of owned.reverse())if(item.isValid)item.destroy();const r=await app.close();receipt.closed=r.status;}catch(e){receipt.cleanupError=String(e.stack||e);}
 restores.reverse().forEach(f=>{try{f();}catch{}});
 for(const t of traces)if(t.method==='compile'&&t.source)t.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t.source))),x=>x.toString(16).padStart(2,'0')).join('');
 receipt.rawCaptures=rawCaptures;receipt.traces=traces;receipt.terminal=terminal;receipt.checks=checks;receipt.errorObserved=errorObserved;receipt.frame=frame;receipt.captures=images;
 window.cameraReceipt=receipt;window.cameraDone=true;
}
