import * as cc from '/build/cocosair.module.js';
const args=new URL(location.href).searchParams,custom=true,old=args.get('old')==='1',disjoint=args.get('disjoint')==='1';
const count=Number(args.get('count')||1);if(![1,10,100].includes(count))throw Error('unsupported fixture count');
let register;
if(custom){
 const effects=await(await fetch('/vendor/custom-effects.json')).json();cc.settings.overrideSettings('rendering','customPipeline',true);
 cc.settings.overrideSettings('rendering','effectSettingsPath','/vendor/custom-layout.bin');cc.macro.CUSTOM_PIPELINE_NAME='Custom';
 register=()=>{for(const data of effects)Object.assign(new cc.EffectAsset(),data).onLoaded();};cc.game.onPreProjectInitDelegate.add(register);
}
let app;try{app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgpu',pixelRatioCap:1});}finally{if(register)cc.game.onPreProjectInitDelegate.remove(register);}
if(cc.director.root.usesCustomPipeline!==custom)throw Error('wrong pipeline');
const scene=new cc.Scene('Independent native WebGPU transmission views');
const gpu=cc.director.root.device.nativeDevice;if(!gpu)throw Error('native gpu absent');

// Observe only actual native API identities; forward every call verbatim.

const nativeIDs=new WeakMap(),viewOwners=new WeakMap(),groupEntries=new WeakMap();
let nextID=1,drawBindings=[],projectedBindings=[],nativeDrawGroups=new Set(),destroyedBuffers=new Set(),seenPrivateBuffers=new Set(),nativeSetCalls=0;
const id=o=>{if(!o)return null;if(!nativeIDs.has(o))nativeIDs.set(o,nextID++);return nativeIDs.get(o);};
const nativeCreateView=GPUTexture.prototype.createView;
GPUTexture.prototype.createView=function(...a){const v=nativeCreateView.apply(this,a);viewOwners.set(v,id(this));return v;};
const nativeGroup=GPUDevice.prototype.createBindGroup;
GPUDevice.prototype.createBindGroup=function(info){const entries=Array.from(info.entries),group=nativeGroup.call(this,{...info,entries});groupEntries.set(group,entries.map(e=>({binding:e.binding,texture:viewOwners.get(e.resource)||null,buffer:e.resource?.buffer?id(e.resource.buffer):null})));return group;};
// Observe render-pass instances returned by the actual native begin, including
// the exact bind group subsequently used on an indexed or non-indexed draw.
const nativeBegin=GPUCommandEncoder.prototype.beginRenderPass;
GPUCommandEncoder.prototype.beginRenderPass=function(...args){
 const enc=nativeBegin.apply(this,args),set=enc.setBindGroup,draw=enc.draw,idx=enc.drawIndexed;
 let materialGroup=null;
 enc.setBindGroup=function(i,g,...a){if(i===1){materialGroup=g;nativeSetCalls++;}return set.call(this,i,g,...a);};
 function record(){if(materialGroup){const group=id(materialGroup);nativeDrawGroups.add(group);drawBindings.push({group,entries:groupEntries.get(materialGroup)||[]});}}
 enc.draw=function(...a){record();return draw.apply(this,a);};
 enc.drawIndexed=function(...a){record();return idx.apply(this,a);};
 return enc;
};
// The actual engine command buffer exposes the projected descriptors selected
// for this draw after binding; corroborate the native group ID even where a
// native view object's ownership metadata was assembled before observation.
const gfxCommand=cc.director.root.device.commandBuffer,gfxDraw=gfxCommand.draw;
gfxCommand.draw=function(...a){
 const result=gfxDraw.apply(this,a);
 const projected=this._preparedDescriptorSets?.[1];
 if(projected?.gpuDescriptorSet?.bindGroup){
  const group=id(projected.gpuDescriptorSet.bindGroup);
  const entries=projected.layout.bindings.map(b=>({binding:b.binding,
   texture:id(projected.getTexture(b.binding)?.gpuTexture?.gpuTexture),
   buffer:id(projected.getBuffer(b.binding)?.gpuBuffer?.gpuBuffer)}));
  projectedBindings.push({group,entries});
 }
 return result;
};
const nativeDestroy=GPUBuffer.prototype.destroy;
GPUBuffer.prototype.destroy=function(...a){destroyedBuffers.add(id(this));return nativeDestroy.apply(this,a);};
function restoreObservation(){
 GPUTexture.prototype.createView=nativeCreateView;GPUDevice.prototype.createBindGroup=nativeGroup;
 GPUCommandEncoder.prototype.beginRenderPass=nativeBegin;gfxCommand.draw=gfxDraw;
 GPUBuffer.prototype.destroy=nativeDestroy;
}

const A_LAYER=1<<11,B_LAYER=1<<12,MASK=cc.Layers.Enum.DEFAULT;
function makeCamera(name,x,layer,w,h,priority){
 const n=new cc.Node(name);scene.addChild(n);n.setPosition(x,0,5);n.lookAt(new cc.Vec3(x,0,0));
 const c=n.addComponent(cc.Camera);c.projection=cc.Camera.ProjectionType.PERSPECTIVE;c.fov=55;c.near=.1;c.far=30;
 c.visibility=disjoint?layer:(MASK|layer);c.priority=priority;c.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;c.clearColor=new cc.Color(0,0,0,255);
 const rt=new cc.RenderTexture();rt.reset({width:w,height:h});c.targetTexture=rt;return {n,c,rt,visibility:disjoint?layer:(MASK|layer)};
}
const a=makeCamera('view A',0,A_LAYER,96,96,0),b=makeCamera('view B',.35,B_LAYER,128,80,4);
function bg(name,layer,color){
 const n=new cc.Node(name);scene.addChild(n);n.layer=layer;n.setPosition(0,0,-1);n.setScale(20,20,.1);
 const r=n.addComponent(cc.MeshRenderer);r.mesh=cc.utils.createMesh(cc.primitives.box());const mat=new cc.Material();mat.initialize({effectName:'builtin-unlit'});mat.setProperty('mainColor',color);r.setMaterial(mat,0);
}
b.c.enabled=false;
bg('A green',A_LAYER,new cc.Color(9,219,29,255));bg('B blue',B_LAYER,new cc.Color(12,44,224,255));
function makeCapture(name,view,enabled){const n=new cc.Node(name);n.active=false;scene.addChild(n);const cap=n.addComponent(cc.AirTransmissionCapture);cap.configureOptics(old?{experimentalWebGPUSingleView:true}:{experimentalWebGPUMultiView:true});cap.mainCamera=view.c;cap.enabled=enabled;n.active=true;return cap;}
const ca=makeCapture('capture A',a,true),cb=makeCapture('capture B',b,false);
const buffer=[],views=[],accessors=[];
function add(values,kind,type,count,min,max){const bin=new Uint8Array(kind==='f'?new Float32Array(values).buffer:new Uint16Array(values).buffer);while(buffer.length%4)buffer.push(0);const offset=buffer.length;buffer.push(...bin);const view=views.push({buffer:0,byteOffset:offset,byteLength:bin.length})-1;const row={bufferView:view,componentType:kind==='f'?5126:5123,count,type};if(min)row.min=min;if(max)row.max=max;return accessors.push(row)-1;}
function quad(x,material){const z=0,l=x-.8,r=x+.8,b=-.8,t=.8;const pos=add([l,b,z,r,b,z,l,t,z,r,t,z],'f','VEC3',4,[l,b,z],[r,t,z]);const nor=add([0,0,1,0,0,1,0,0,1,0,0,1],'f','VEC3',4);const uv=add([0,0,1,0,0,1,1,1],'f','VEC2',4);const idx=add([0,1,2,2,1,3],'u','SCALAR',6,[0],[3]);return {attributes:{POSITION:pos,NORMAL:nor,TEXCOORD_0:uv},indices:idx,material};}

const primitive=quad(0,0);
const documentGLTF={asset:{version:'2.0'},extensionsUsed:['KHR_materials_transmission'],extensionsRequired:['KHR_materials_transmission'],buffers:[{byteLength:buffer.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...buffer))}],bufferViews:views,accessors,materials:[{name:'one shared optical glass surface',alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:0},extensions:{KHR_materials_transmission:{transmissionFactor:1}}}],meshes:[{primitives:[primitive]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};

const clock=cc.createStepClock({stepTimeoutMs:10000});app.run(scene);clock.begin();
const rows=[],instances=[],materials=[],external=[];let asset;
const step=async()=>{await clock.step();await clock.step();await gpu.queue.onSubmittedWorkDone();};
async function read(t){
 const w=t.width,h=t.height,bpr=Math.ceil(w*4/256)*256,b=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:t.getGFXTexture().gpuTexture.gpuTexture},{buffer:b,bytesPerRow:bpr,rowsPerImage:h},{width:w,height:h,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);const data=new Uint8Array(b.getMappedRange()),out=new Uint8Array(w*h*4);for(let y=0;y<h;y++)out.set(data.subarray((h-1-y)*bpr,(h-1-y)*bpr+w*4),y*w*4);return out;}finally{b.destroy();}
}
const digest=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
function center(raw,w,h){return Array.from(raw.subarray((Math.floor(h/2)*w+Math.floor(w/2))*4,(Math.floor(h/2)*w+Math.floor(w/2))*4+4));}
function png(raw,w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);for(let y=0;y<h;y++)im.data.set(raw.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);ctx.putImageData(im,0,0);return c.toDataURL('image/png');}
const receipt={old,disjoint,count,rows,validation:null,limitation:null,restored:null,measurements:[]};
const builder=cc.rendering.getCustomPipeline('Custom'),originalRenderCamera=builder.renderCamera;
let graphObservations=[];
if(count>1)builder.renderCamera=function(c,pipeline,...rest){
 let passes=0;const add=pipeline.addRenderPass;
 pipeline.addRenderPass=function(...args){passes++;return add.apply(this,args);};
 try{return originalRenderCamera.call(this,c,pipeline,...rest);}finally{pipeline.addRenderPass=add;graphObservations.push({label:c.name,passes});}
};
async function measure(name,views){
 if(count<=1)return;
 for(let i=0;i<5;i++)await clock.step();
 const samples=[];
 for(let i=0;i<8;i++){
  graphObservations=[];const start=performance.now();await clock.step();
  const drawCalls=cc.director.root.device.numDrawCalls;
  // Freeze this one observed frame before subsequent scene operations append
  // to the observer's live array. The first raw run is retained separately.
  const frameGraph=graphObservations.slice();
  for(const [v,c] of views){await read(v.rt);await read(c.sceneColor);}
  samples.push({elapsedMs:performance.now()-start,drawCalls,graph:frameGraph});
 }
 receipt.measurements.push({name,samples,scope:'5 warmup / 8 observed software frame+both targets readback; not hardware GPU timing'});
 receipt.timestampQueryAvailable=gpu.features.has('timestamp-query');
}

async function grab(name,v,cap){
 const w=v.rt.width,h=v.rt.height,m=await read(v.rt),t=cap.sceneColor,c=t?await read(t):null;
 if(!t||!c)throw Error('missing actual capture '+name);
 const data={name,extent:[w,h],main:center(m,w,h),mainHash:await digest(m),capture:center(c,t.width,t.height),captureHash:await digest(c),captureExtent:[t.width,t.height],visibility:v.c.visibility};
 let difference=0;if(m.length===c.length)for(let i=0;i<m.length;i+=4)if(Math.abs(m[i]-c[i])+Math.abs(m[i+1]-c[i+1])+Math.abs(m[i+2]-c[i+2])>20)difference++;
 data.glassPixelsDifferentFromCapture=difference;
 // Confirm the capture's real native texture is sampled from an actual
 // material bind group and record that group's actual native uniform buffer.
 const captureID=id(t.getGFXTexture().gpuTexture.gpuTexture);
 if(materials.length){
  const binding=materials[0].passes[0].getBinding('airSceneColorInfo');
  const used=projectedBindings.filter(d=>nativeDrawGroups.has(d.group)&&d.entries.some(e=>e.texture===captureID));
  data.nativeObserver={nativeSetCalls,nativeDraws:drawBindings.length,projectedDraws:projectedBindings.length,
   rawViewMatches:drawBindings.filter(d=>d.entries.some(e=>e.texture===captureID)).length,
   projectedMatches:used.length};
  data.nativeCapture=captureID;
  data.nativeMaterialGroups=[...new Set(used.map(d=>d.group))];
  data.nativeUniformBuffers=[...new Set(used.flatMap(d=>d.entries.filter(e=>e.binding===binding&&e.buffer).map(e=>e.buffer)))];
  for(const value of data.nativeUniformBuffers)seenPrivateBuffers.add(value);
 }
 rows.push(data);(window.shots??={})[name+'-main']=png(m,w,h);window.shots[name+'-capture']=png(c,t.width,t.height);
}
const actualBindings=()=>materials.map((m,i)=>{const p=m.getProperty('cc_sceneColorTex'),v=m.getProperty('airSceneColorInfo'),o=m.getProperty('airTransmissionOptics');return {external:p===external[i],a:p===ca.sampledSceneColor,b:p===cb.sampledSceneColor,info:[v.x,v.y,v.z,v.w],optics:[o.x,o.y,o.z,o.w],layer:instances[i].root.getComponentsInChildren(cc.MeshRenderer)[0].node.layer};});
function addGlass(layer,x=0,y=0,scale=1){
 const i=asset.instantiate();scene.addChild(i.root);i.root.setPosition(x,y,0);i.root.setScale(scale,scale,scale);
 const r=i.root.getComponentsInChildren(cc.MeshRenderer)[0];r.node.layer=layer;r.visibility=0;
 const m=r.getMaterialInstance(0),e=new cc.Texture2D();e.reset({width:1,height:1,format:cc.Texture2D.PixelFormat.RGBA8888});e.uploadData(new Uint8Array([181,17,73,255]));
 m.setProperty('cc_sceneColorTex',e);m.setProperty('airSceneColorInfo',new cc.Vec4(1,1,1,1));m.setProperty('airTransmissionOptics',new cc.Vec4(0,.8,1.2,1.4));
 instances.push(i);materials.push(m);external.push(e);
}
try{
 gpu.pushErrorScope('validation');
 // Native no-glass captures establish independent controls.
 await step();await grab('opaque-A',a,ca);
 a.c.enabled=false;ca.enabled=false;cb.enabled=true;b.c.enabled=true;await step();await grab('opaque-B',b,cb);
 b.c.enabled=false;cb.enabled=false;ca.enabled=true;a.c.enabled=true;
 asset=await new cc.GLTFLoader().parseAsync(JSON.stringify(documentGLTF),location.href);
 if(disjoint){addGlass(A_LAYER);addGlass(B_LAYER,.15);}else addGlass(MASK);
 const cols=Math.ceil(Math.sqrt(count));
 for(let i=1;i<count;i++){
  const x=((i-1)%cols/(cols-1)-.5)*4.2,y=(Math.floor((i-1)/cols)/(cols-1)-.5)*3.7;
  addGlass(disjoint?((i%2)?A_LAYER:B_LAYER):MASK,x,y,Math.min(.35,1.65/cols));
 }
 await step();await grab('A-alone',a,ca);await measure('single-A',[[a,ca]]);
 a.c.enabled=false;ca.enabled=false;cb.enabled=true;b.c.enabled=true;await step();await grab('B-alone',b,cb);
 b.c.enabled=false;cb.enabled=false;ca.enabled=true;a.c.enabled=true;await step();
 const before=ca.sceneColor;
 try{cb.enabled=true;b.c.enabled=true;}catch(e){receipt.limitation=String(e);cb.enabled=false;b.c.enabled=false;}
 receipt.originalPreserved=ca.sceneColor===before&&before.isValid;
 if(!receipt.limitation){
  drawBindings=[];projectedBindings=[];nativeDrawGroups.clear();await step();await grab('dual-A',a,ca);await grab('dual-B',b,cb);await measure('dual-A-B',[[a,ca],[b,cb]]);receipt.activeBindings=actualBindings();
  // Same registered camera cannot be assigned twice.
  try{cb.mainCamera=a.c;}catch(e){receipt.duplicate=String(e);}
  await step();await grab('duplicate-A',a,ca);await grab('duplicate-B',b,cb);
  b.rt.resize(144,88);await step();await grab('resize-B-keep-A',a,ca);await grab('resize-B',b,cb);
  a.c.enabled=false;ca.enabled=false;await step();await grab('B-survives-A',b,cb);
  ca.enabled=true;a.c.enabled=true;await step();await grab('A-restored',a,ca);await grab('B-restored',b,cb);
  // A new ordinary registered-neither camera overlapping a live capture
  // cannot be allowed to see a borrowed unrelated view. Test actual lifecycle
  // entry, before another draw, so an expected rejection is not a page crash.
  const n=new cc.Node('ordinary overlapping camera');scene.addChild(n);const peer=n.addComponent(cc.Camera);
  peer.projection=cc.Camera.ProjectionType.PERSPECTIVE;peer.visibility=a.c.visibility;
  try{ca.lateUpdate();}catch(e){receipt.unregisteredOverlap=String(e);}
  receipt.failClosed=!ca.enabled;
  peer.enabled=false;n.destroy();
  if(!ca.enabled){ca.enabled=true;}
  await step();await grab('A-after-peer',a,ca);await grab('B-after-peer',b,cb);
  a.c.enabled=false;b.c.enabled=false;ca.enabled=false;cb.enabled=false;await step();
  receipt.restored=actualBindings();
  await gpu.queue.onSubmittedWorkDone();
  receipt.privateBufferRetirement={observed:[...seenPrivateBuffers],destroyed:[...seenPrivateBuffers].filter(id=>destroyedBuffers.has(id))};

  receipt.materialCount=materials.length;
 }
 receipt.validation=(await gpu.popErrorScope())?.message??null;
 window.taauReceipt=receipt;
}catch(e){receipt.error=e.stack||String(e);window.taauReceipt=receipt;window.taauError=receipt.error;}
finally{clock.end();ca.enabled=false;cb.enabled=false;for(const i of instances)i.dispose();asset?.destroy();for(const e of external)e.destroy();a.c.targetTexture=null;b.c.targetTexture=null;a.rt.destroy();b.rt.destroy();await app.close();builder.renderCamera=originalRenderCamera;restoreObservation();}
