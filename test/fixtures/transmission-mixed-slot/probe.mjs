import * as cc from '/build/cocosair.module.js';
const args=new URL(location.href).searchParams,custom=args.get('pipeline')==='custom',withBlend=args.get('transparent')==='1',lightKind=args.get('light')||'',withLight=['1','sphere','spot','ranged','directional'].includes(lightKind),withLifecycle=args.get('lifecycle')==='1';
let register;
if(custom){
 const effects=await(await fetch('/vendor/custom-effects.json')).json();cc.settings.overrideSettings('rendering','customPipeline',true);
 cc.settings.overrideSettings('rendering','effectSettingsPath','/vendor/custom-layout.bin');cc.macro.CUSTOM_PIPELINE_NAME='Custom';
 register=()=>{for(const data of effects)Object.assign(new cc.EffectAsset(),data).onLoaded();};cc.game.onPreProjectInitDelegate.add(register);
}
let app;try{app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgl2',pixelRatioCap:1});}finally{if(register)cc.game.onPreProjectInitDelegate.remove(register);}
if(cc.director.root.usesCustomPipeline!==custom)throw Error('wrong pipeline');
const scene=new cc.Scene('Transmission mixed slot');
let point, extraPoint;
if(withLight){
 const lightNode=new cc.Node('actual punctual additive light');scene.addChild(lightNode);lightNode.setPosition(0,0,1.8);
 if(lightKind==='directional'){lightNode.lookAt(cc.Vec3.ZERO);point=lightNode.addComponent(cc.DirectionalLight);point.illuminance=10000;}
 else if(lightKind==='ranged'){lightNode.setScale(10,10,10);lightNode.lookAt(cc.Vec3.ZERO);point=lightNode.addComponent(cc.RangedDirectionalLight);point.illuminance=10000;}
 else if(lightKind==='spot'){lightNode.lookAt(cc.Vec3.ZERO);point=lightNode.addComponent(cc.SpotLight);point.range=8;point.spotAngle=90;point.luminousFlux=3000;}
 else {point=lightNode.addComponent(lightKind==='sphere'?cc.SphereLight:cc.PointLight);point.range=8;point.luminousFlux=3000;}
 if(args.get('multi')==='1'){
  const n=new cc.Node('second independent light');scene.addChild(n);n.setPosition(.3,.5,1.8);
  extraPoint=n.addComponent(cc.PointLight);extraPoint.range=8;extraPoint.luminousFlux=1500;
 }
 scene.globals.ambient.skyIllum=0;scene.globals.ambient.skyColor=new cc.Vec4(0,0,0,1);scene.globals.ambient.groundAlbedo=new cc.Vec4(0,0,0,1);
}
const camNode=new cc.Node('main');scene.addChild(camNode);camNode.setPosition(0,0,5);camNode.lookAt(cc.Vec3.ZERO);
const cam=camNode.addComponent(cc.Camera);cam.projection=cc.Camera.ProjectionType.PERSPECTIVE;cam.fov=55;cam.near=.1;cam.far=30;
cam.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;cam.clearColor=new cc.Color(0,0,0,255);
const rt=new cc.RenderTexture();rt.reset({width:96,height:96});cam.targetTexture=rt;
const peerNode=new cc.Node('ordinary peer, original layer only');scene.addChild(peerNode);peerNode.setPosition(0,0,5);peerNode.lookAt(cc.Vec3.ZERO);
const peer=peerNode.addComponent(cc.Camera);peer.projection=cam.projection;peer.fov=cam.fov;peer.near=cam.near;peer.far=cam.far;
peer.visibility=cc.Layers.Enum.DEFAULT;peer.priority=5;peer.clearFlags=cam.clearFlags;peer.clearColor=cam.clearColor;
const peerRT=new cc.RenderTexture();peerRT.reset({width:96,height:96});peer.targetTexture=peerRT;
const capNode=new cc.Node('capture');scene.addChild(capNode);const cap=capNode.addComponent(cc.AirTransmissionCapture);cap.mainCamera=cam;
const buffer=[],views=[],accessors=[];
function add(values,kind,type,count,min,max){const bin=new Uint8Array(kind==='f'?new Float32Array(values).buffer:new Uint16Array(values).buffer);while(buffer.length%4)buffer.push(0);const offset=buffer.length;buffer.push(...bin);const view=views.push({buffer:0,byteOffset:offset,byteLength:bin.length})-1;const row={bufferView:view,componentType:kind==='f'?5126:5123,count,type};if(min)row.min=min;if(max)row.max=max;return accessors.push(row)-1;}
function quad(x,material){const z=0,l=x-.8,r=x+.8,b=-.8,t=.8;const pos=add([l,b,z,r,b,z,l,t,z,r,t,z],'f','VEC3',4,[l,b,z],[r,t,z]);const nor=add([0,0,1,0,0,1,0,0,1,0,0,1],'f','VEC3',4);const uv=add([0,0,1,0,0,1,1,1],'f','VEC2',4);const idx=add([0,1,2,2,1,3],'u','SCALAR',6,[0],[3]);return {attributes:{POSITION:pos,NORMAL:nor,TEXCOORD_0:uv},indices:idx,material};}
const pair=[quad(-1.1,0),quad(1.1,1)];
if(withBlend)pair.push(quad(0,2));
function authoredDocument(mixed){return {asset:{version:'2.0'},extensionsUsed:['KHR_materials_unlit','KHR_materials_transmission'],extensionsRequired:['KHR_materials_transmission'],buffers:[{byteLength:buffer.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...buffer))}],bufferViews:views,accessors,materials:[{name:'green opaque',alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorFactor:[.01,.82,.025,1],metallicFactor:0,roughnessFactor:1},extensions:withLight?{}:{KHR_materials_unlit:{}}},{name:'glass',alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:0},extensions:{KHR_materials_transmission:{transmissionFactor:1}}},{name:'red alpha blend',alphaMode:'BLEND',pbrMetallicRoughness:{baseColorFactor:[1,.01,.01,.8],metallicFactor:0,roughnessFactor:1},extensions:{KHR_materials_unlit:{}}}],meshes:mixed?[{primitives:pair}]:pair.map(p=>({primitives:[p]})),nodes:mixed?[{mesh:0}]:pair.map((_,i)=>({mesh:i})),scenes:[{nodes:mixed?[0]:pair.map((_,i)=>i)}],scene:0};}
app.run(scene);const clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();
const rows=[],assets=[],lifecycle=[];let external;const origMainVisibility=cam.visibility;const step=async()=>{await clock.step();await clock.step();await clock.step();};
function png(raw){const w=96,h=96,c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),img=ctx.createImageData(w,h);for(let y=0;y<h;y++)img.data.set(raw.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);ctx.putImageData(img,0,0);return c.toDataURL('image/png');}
let old, offscreen;
try{
 for(const mixed of [false,true]){
  old?.dispose();offscreen?.dispose();offscreen=null;await step();
  const asset=await new cc.GLTFLoader().parseAsync(JSON.stringify(authoredDocument(mixed)),location.href);assets.push(asset);
  const instance=asset.instantiate();old=instance;scene.addChild(instance.root);
  const renderers=instance.root.getComponentsInChildren(cc.MeshRenderer);
  for(const renderer of renderers)renderer.visibility=0;
  if(point&&args.get('bounds')==='1'){
   offscreen=asset.instantiate();scene.addChild(offscreen.root);offscreen.root.setPosition(6,0,0);
   offscreen.root.getComponentsInChildren(cc.MeshRenderer).forEach((r,i)=>{r.visibility=0;r.node.name='outside-camera-'+i;});
  }
  let liveGlass;
  if(withLifecycle&&mixed){
   external=new cc.Texture2D();external.reset({width:1,height:1,format:cc.Texture2D.PixelFormat.RGBA8888});external.uploadData(new Uint8Array([13,91,212,255]));
   liveGlass=renderers[0].getMaterialInstance(1);liveGlass.setProperty('cc_sceneColorTex',external);liveGlass.setProperty('airSceneColorInfo',new cc.Vec4(1,1,1,1));
  }
  await step();
  const raw=cap.sceneColor.readPixels(),main=rt.readPixels();
  if(!raw||!main)throw Error('readback absent');
  const get=(p,x,y)=>Array.from(p.subarray((y*96+x)*4,(y*96+x)*4+4));
  const count=p=>{let n=0;for(let i=0;i<p.length;i+=4)if(p[i+1]>140&&p[i]<80&&p[i+2]<80)n++;return n;};
  const redCount=p=>{let n=0;for(let i=0;i<p.length;i+=4)if(p[i]>140&&p[i+1]<80&&p[i+2]<80)n++;return n;};
  let lightDiagnostics=null;
  if(custom&&point&&lightKind!=='directional'&&args.get('trace')==='1'){
   const context=cc.director.root.pipeline._executor?._context,lightResource=context?.lightResource,culling=context?.culling;
   const gl=app.canvas.getContext('webgl2'),light=({sphere:scene.renderScene.sphereLights,spot:scene.renderScene.spotLights,ranged:scene.renderScene.rangedDirLights}[lightKind]||scene.renderScene.pointLights)[0],buffer=lightResource?.lightBuffer?.getGpuBuffer();
   let nativeFloats=null, nativeRows=null;
   if(buffer?.glBuffer&&lightResource.elementSize>=80){
    const prior=gl.getParameter(gl.COPY_READ_BUFFER_BINDING),data=new Float32Array(20);
    try{gl.bindBuffer(gl.COPY_READ_BUFFER,buffer.glBuffer);gl.getBufferSubData(gl.COPY_READ_BUFFER,0,data);nativeFloats=Array.from(data);nativeRows=lightResource.lights.map((_,i)=>{
      const row=new Float32Array(20);gl.getBufferSubData(gl.COPY_READ_BUFFER,i*lightResource.elementSize,row);return Array.from(row);
    });}
    finally{gl.bindBuffer(gl.COPY_READ_BUFFER,prior);}
   }
   lightDiagnostics={
    hdr:cc.director.root.pipeline.pipelineSceneData.isHDR,
    deviceAlignment:cc.director.root.device.capabilities.uboOffsetAlignment,
    glAlignment:gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT),
    lightCount:lightResource?.lights.length||0, elementSize:lightResource?.elementSize,
    binding:lightResource?.binding, cpuFloats:lightResource?.cpuBuffer?Array.from(lightResource.cpuBuffer.slice(0,20)):null,
    nativeFloats, nativeRows, cpuRows:lightResource?.lights.map((_,i)=>Array.from(lightResource.cpuBuffer.slice(i*lightResource.elementSize/4,i*lightResource.elementSize/4+20))), pos:light?.position&&[light.position.x,light.position.y,light.position.z], luminance:light?.luminance, range:light?.range, visibility:light?.visibility,
    bounds:light?.aabb&&{center:[light.aabb.center.x,light.aabb.center.y,light.aabb.center.z],half:[light.aabb.halfExtents.x,light.aabb.halfExtents.y,light.aabb.halfExtents.z]},
    models:renderers.map(r=>({node:r.node.name,layer:r.node.layer,bounds:r.model.worldBounds&&{center:[r.model.worldBounds.center.x,r.model.worldBounds.center.y,r.model.worldBounds.center.z],half:[r.model.worldBounds.halfExtents.x,r.model.worldBounds.halfExtents.y,r.model.worldBounds.halfExtents.z]},overlap:light?.aabb&&r.model.worldBounds&&cc.geometry.intersect.aabbWithAABB(light.aabb,r.model.worldBounds)})),
    lightCullResults:culling?.lightBoundsCullingResults.map(r=>r.instances.map(m=>m.node.name)),
    frustumResults:culling?.frustumCullingResults.map(r=>r.map(m=>m.node.name)),
    queues:culling&&Array.from(culling.renderQueueIndex.entries(),([key,i])=>{const q=culling.renderQueues[i];return {key,flags:q.sceneFlags,camera:q.camera?.name,lightByteOffset:q.lightByteOffset,opaque:q.opaqueQueue.instances.length,blend:q.transparentQueue.instances.length};}),
    passes:renderers.map(r=>r.sharedMaterials.map(m=>m.passes.map(p=>({phaseID:p.phaseID, blend:p.blendState.targets[0].blend, add:p.defines.CC_FORWARD_ADD||false}))))
   };
  }
  let lightOffSample=null, lightOutsideSample=null, outsideCull=null;
  if(point&&lightKind!=='directional'&&args.get('bounds')==='1'){
   const range=point.range,scale=point.node.scale.clone();
   if(lightKind==='ranged')point.node.setScale(.1,.1,.1);else point.range=.2;
   if(extraPoint)extraPoint.range=.2;
   await step();lightOutsideSample=get(cap.sceneColor.readPixels(),28,48);
   if(custom){
    const c=cc.director.root.pipeline._executor?._context?.culling;
    outsideCull=c&&Array.from(c.renderQueueIndex.entries(),([key,i])=>{const q=c.renderQueues[i];return {key,phase:Number(key.split('-').at(-1)),draws:q.opaqueQueue.instances.length+q.transparentQueue.instances.length};});
   }
   if(lightKind==='ranged')point.node.setScale(scale);else point.range=range;
   if(extraPoint)extraPoint.range=8;
   await step();
  }
  if(point){point.enabled=false;if(extraPoint)extraPoint.enabled=false;await step();lightOffSample=get(cap.sceneColor.readPixels(),28,48);point.enabled=true;if(extraPoint)extraPoint.enabled=true;await step();}
  const peerOn=peerRT.readPixels(),activeLayers=renderers.map(r=>({slots:r.sharedMaterials.length,layer:r.node.layer,modelFlags:r.model.visFlags,transmission:r.sharedMaterials.map(m=>m.passes[0].defines.USE_AIR_TRANSMISSION??false)}));
  cap.enabled=false;await step();const peerOff=peerRT.readPixels();cap.enabled=true;await step();
  if(!peerOn||!peerOff)throw Error('peer readback absent');
  const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(data))),b=>b.toString(16).padStart(2,'0')).join('');
  const roi=p=>{const result=[];for(let y=32;y<64;y++)for(let x=12;x<32;x++)result.push(...get(p,x,y));return result;};
  rows.push({mixed,lightOffSample,lightOutsideSample,outsideCull,lightDiagnostics,renderers:activeLayers,peerVisibility:peer.visibility,peerOnGreen:count(peerOn),peerOffGreen:count(peerOff),peerOnOpaqueROI:await digest(roi(peerOn)),peerOffOpaqueROI:await digest(roi(peerOff)),captureHash:await digest(raw),captureGlassSample:get(raw,68,48),emptySample:get(raw,90,90),captureGreen:count(raw),mainGreen:count(main),captureRed:redCount(raw),mainRed:redCount(main),captureSample:get(raw,28,48),mainSample:get(main,28,48)});
  (window.shots??={})[mixed?'mixed-capture':'separate-capture']=png(raw);window.shots[mixed?'mixed-main':'separate-main']=png(main);window.shots[mixed?'mixed-peer-on':'separate-peer-on']=png(peerOn);window.shots[mixed?'mixed-peer-off':'separate-peer-off']=png(peerOff);
  if(withLifecycle&&mixed){
   const r=renderers[0],initialLayer=r.node.layer,originalCapture=cap.sceneColor;
   const snapshot=(name)=>{
    const captured=cap.sceneColor?.readPixels(),peerPixels=peerRT.readPixels();
    const offCamera=scene.getComponentsInChildren(cc.Camera).find(c=>c.targetTexture===cap.sceneColor&&c!==cam&&c!==peer);
    const info=liveGlass.getProperty('airSceneColorInfo');
    lifecycle.push({name,layer:r.node.layer,bound:liveGlass.getProperty('cc_sceneColorTex')===cap.sampledSceneColor,restored:liveGlass.getProperty('cc_sceneColorTex')===external,info:info&&[info.x,info.y,info.z,info.w],trans:liveGlass.passes[0].defines.USE_AIR_TRANSMISSION??false,captureGreen:captured?count(captured):-1,peerGreen:count(peerPixels),captureSize:cap.sceneColor?[cap.sceneColor.width,cap.sceneColor.height]:null,offProjection:offCamera?.projection??null,offPriority:offCamera?.priority??null,mainVisibility:cam.visibility,peerVisibility:peer.visibility,oldTargetValid:originalCapture.isValid,oldTargetSame:cap.sceneColor===originalCapture});
    if(captured?.length===96*96*4)window.shots['life-'+name+'-capture']=png(captured);
   };
   snapshot('mixed-initial');liveGlass.recompileShaders({USE_AIR_TRANSMISSION:false});await step();snapshot('live-opaque');
   liveGlass.recompileShaders({USE_AIR_TRANSMISSION:true});await step();snapshot('live-glass');
   r.setSharedMaterial(asset.materials[1],0);await step();snapshot('all-glass');
   r.setSharedMaterial(asset.materials[0],0);await step();snapshot('mixed-again');
   const outside=new cc.Node('detached parent');instance.root.setParent(outside);await step();snapshot('reparent-out');
   instance.root.setParent(scene);await step();snapshot('reparent-back');outside.destroy();
   r.setSharedMaterial(asset.materials[1],0);await step();snapshot('all-glass-before-camera');
   cap.mainCamera=null;await step();snapshot('camera-null');
   // Reassign to an actual different camera/extent and orthographic projection.
   peerRT.resize(128,80);peer.projection=cc.Camera.ProjectionType.ORTHO;peer.orthoHeight=1.5;
   peerNode.setPosition(.25,0,5);peerNode.lookAt(new cc.Vec3(.25,0,0));cap.mainCamera=peer;await step();snapshot('peer-camera');
   cap.mainCamera=cam;peerRT.resize(96,96);peer.projection=cam.projection;peerNode.setPosition(0,0,5);peerNode.lookAt(cc.Vec3.ZERO);
   await step();snapshot('main-camera-return');
  }
 }
 window.taauReceipt={rows,lifecycle,custom,withBlend,withLight,withLifecycle,origMainVisibility,peerOrthographic:cc.Camera.ProjectionType.ORTHO,webgl:!!app.canvas.getContext('webgl2')};
}catch(e){window.taauError=e.stack||String(e);}finally{clock.end();offscreen?.dispose();old?.dispose();for(const a of assets)a.destroy();external?.destroy();await app.close();}
