import * as cc from '/build/cocosair.module.js';
const args = new URL(location.href).searchParams;
const effects = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => { for (const effect of effects) Object.assign(new cc.EffectAsset(), effect).onLoaded(); };
cc.game.onPreProjectInitDelegate.add(register);
let app;
try { app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: args.get('gpu') === '1' ? 'webgpu' : 'webgl2', pixelRatioCap: 1 }); }
finally { cc.game.onPreProjectInitDelegate.remove(register); }
const gpu = cc.director.root.device.nativeDevice;
const scene = new cc.Scene('single native optical view');
const cameraNode = new cc.Node('main optical camera'); scene.addChild(cameraNode);
cameraNode.setPosition(0,0,5); cameraNode.lookAt(cc.Vec3.ZERO);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.PERSPECTIVE; camera.fov = 55; camera.near = .1; camera.far = 40;
camera.clearColor = new cc.Color(0,0,0,255); camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
const target = new cc.RenderTexture(); target.reset({ width: 96, height: 96 }); camera.targetTexture = target;
const source = new cc.Node('source background'); scene.addChild(source);source.setPosition(0,0,-1);source.setScale(20,20,.1);
const background = source.addComponent(cc.MeshRenderer); background.mesh = cc.utils.createMesh(cc.primitives.box());
const colorMaterial = new cc.Material();colorMaterial.initialize({effectName:'builtin-unlit'});colorMaterial.setProperty('mainColor',new cc.Color(9,219,29,255));background.setMaterial(colorMaterial,0);
const captureNode = new cc.Node('capture owner'); captureNode.active = false; scene.addChild(captureNode);
const capture = captureNode.addComponent(cc.AirTransmissionCapture);
let configError = null;
if (args.get('opt') === '1') { try { capture.configureOptics({ experimentalWebGPUSingleView:true }); } catch (e) { configError=String(e); } }
capture.mainCamera = camera;captureNode.active=true;
const raw=[], views=[], accessors=[];
function add(values,kind,type,count,min,max){const bytes=new Uint8Array(kind==='f'?new Float32Array(values).buffer:new Uint16Array(values).buffer);while(raw.length%4)raw.push(0);const offset=raw.length;raw.push(...bytes);const bufferView=views.push({buffer:0,byteOffset:offset,byteLength:bytes.length})-1;const row={bufferView,componentType:kind==='f'?5126:5123,count,type};if(min)row.min=min;if(max)row.max=max;return accessors.push(row)-1;}
const pos=add([-.8,-.8,0,.8,-.8,0,-.8,.8,0,.8,.8,0],'f','VEC3',4,[-.8,-.8,0],[.8,.8,0]),nor=add([0,0,1,0,0,1,0,0,1,0,0,1],'f','VEC3',4),uv=add([0,0,1,0,0,1,1,1],'f','VEC2',4),idx=add([0,1,2,2,1,3],'u','SCALAR',6,[0],[3]);
const doc={asset:{version:'2.0'},extensionsUsed:['KHR_materials_transmission'],extensionsRequired:['KHR_materials_transmission'],buffers:[{byteLength:raw.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...raw))}],bufferViews:views,accessors,materials:[{name:'authored physical glass',alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:0},extensions:{KHR_materials_transmission:{transmissionFactor:1}}}],meshes:[{primitives:[{attributes:{POSITION:pos,NORMAL:nor,TEXCOORD_0:uv},indices:idx,material:0}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
const clock=cc.createStepClock({stepTimeoutMs:10000});app.run(scene);clock.begin();
const step=async()=>{ await clock.step();await clock.step();await clock.step(); };
async function read(t){
 if(!gpu)return t.readPixels();
 const w=t.width,h=t.height,bpr=Math.ceil(w*4/256)*256,b=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 try {const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:t.getGFXTexture().gpuTexture.gpuTexture},{buffer:b,bytesPerRow:bpr,rowsPerImage:h},{width:w,height:h,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);const data=new Uint8Array(b.getMappedRange()),out=new Uint8Array(w*h*4);for(let y=0;y<h;y++)out.set(data.subarray((h-1-y)*bpr,(h-1-y)*bpr+w*4),y*w*4);return out;}finally{b.destroy();}
}
function png(raw,w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);for(let y=0;y<h;y++)im.data.set(raw.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);ctx.putImageData(im,0,0);return c.toDataURL('image/png');}
const hash=async r=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',r)),b=>b.toString(16).padStart(2,'0')).join('');
const center=(raw,w,h)=>Array.from(raw.subarray((Math.floor(h/2)*w+Math.floor(w/2))*4,(Math.floor(h/2)*w+Math.floor(w/2))*4+4));
let asset,instance,live,external;
const rows=[],receipt={gpu:!!gpu,configError,custom:cc.director.root.usesCustomPipeline,rows,parseError:null,validation:null};
async function grab(name){
 const m=await read(target),t=capture.sceneColor,c=t?await read(t):null;
 const entry={name,size:[target.width,target.height],main:center(m,target.width,target.height),mainHash:await hash(m),capture:c?center(c,t.width,t.height):null,captureHash:c?await hash(c):null,bound:live?.getProperty('cc_sceneColorTex')===capture.sampledSceneColor,external:live?.getProperty('cc_sceneColorTex')===external,format:t?.getGFXTexture().format};
 (window.shots??={})[name+'-main']=png(m,target.width,target.height);
 if(c)window.shots[name+'-capture']=png(c,t.width,t.height);
 rows.push(entry);
}
try{
 if(gpu)gpu.pushErrorScope('validation');
 await step();await grab('opaque-control-green');
 try{asset=await new cc.GLTFLoader().parseAsync(JSON.stringify(doc),location.href);}catch(e){receipt.parseError={message:String(e),code:e.code??null};}
 if(asset){
  instance=asset.instantiate();scene.addChild(instance.root);const r=instance.root.getComponentsInChildren(cc.MeshRenderer)[0];r.visibility=0;live=r.getMaterialInstance(0);
  external=new cc.Texture2D();external.reset({width:1,height:1,format:cc.Texture2D.PixelFormat.RGBA8888});external.uploadData(new Uint8Array([181,17,73,255]));live.setProperty('cc_sceneColorTex',external);live.setProperty('airSceneColorInfo',new cc.Vec4(1,1,1,1));
  await step();await grab('glass-green');
  colorMaterial.setProperty('mainColor',new cc.Color(12,44,224,255));await step();await grab('glass-blue');
  target.resize(112,80);await step();await grab('glass-blue-resized');
  live.recompileShaders({ USE_AIR_TRANSMISSION:false });await step();await grab('same-material-now-opaque');
  receipt.opaqueTransmitting=live.passes.some(p=>p.defines.USE_AIR_TRANSMISSION);
  receipt.opaqueExternalRestored=live.getProperty('cc_sceneColorTex')===external;
  live.recompileShaders({ USE_AIR_TRANSMISSION:true });await step();await grab('same-material-glass-again');
  capture.enabled=false;await step();receipt.externalRestored=live.getProperty('cc_sceneColorTex')===external;capture.enabled=true;await step();await grab('green-restored-blue');
  if(gpu&&args.get('opt')==='1'){
   const n=new cc.Node('candidate overlapping deferred camera');scene.addChild(n);
   n.setPosition(0,0,5);n.lookAt(cc.Vec3.ZERO);const c=n.addComponent(cc.Camera);
   c.projection=cc.Camera.ProjectionType.PERSPECTIVE;c.visibility=camera.visibility;
   const before=capture.sceneColor;
   try{capture.mainCamera=c;}catch(e){receipt.overlapRejected=String(e);}
   c.enabled=false;
   const n2=new cc.Node('second capture attempt');scene.addChild(n2);
   const second=n2.addComponent(cc.AirTransmissionCapture);
   try{second.mainCamera=c;}catch(e){receipt.secondCaptureRejected=String(e);}
   receipt.originalPreserved=capture.mainCamera===camera&&capture.sceneColor===before&&before.isValid;
   n2.destroy();n.destroy();await step();await grab('single-view-preserved');
  }
  capture.enabled=false;receipt.terminalRestored=live.getProperty('cc_sceneColorTex')===external;
 }
 if(gpu)receipt.validation=(await gpu.popErrorScope())?.message??null;
 window.taauReceipt=receipt;
}catch(e){window.taauError=e.stack||String(e);}finally{clock.end();instance?.dispose();asset?.destroy();external?.destroy();await app.close();}
