import * as cc from '/build/cocosair.module.js';
const args=new URL(location.href).searchParams,custom=args.get('pipeline')==='custom',withBlend=args.get('transparent')==='1',withLight=args.get('light')==='1',withLifecycle=args.get('lifecycle')==='1';
const count=Number(args.get('count')||1);if(![1,10,100].includes(count))throw Error('unsupported fixture count');
let register;
if(custom){
 const effects=await(await fetch('/vendor/custom-effects.json')).json();cc.settings.overrideSettings('rendering','customPipeline',true);
 cc.settings.overrideSettings('rendering','effectSettingsPath','/vendor/custom-layout.bin');cc.macro.CUSTOM_PIPELINE_NAME='Custom';
 register=()=>{for(const data of effects)Object.assign(new cc.EffectAsset(),data).onLoaded();};cc.game.onPreProjectInitDelegate.add(register);
}
let app;try{app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgl2',pixelRatioCap:1});}finally{if(register)cc.game.onPreProjectInitDelegate.remove(register);}
if(cc.director.root.usesCustomPipeline!==custom)throw Error('wrong pipeline');
const scene=new cc.Scene('Simultaneous independent transmission views');
const A_LAYER=1<<11,B_LAYER=1<<12,MASK=cc.Layers.Enum.DEFAULT;
function makeCamera(name,x,layer,w,h,priority){
 const n=new cc.Node(name);scene.addChild(n);n.setPosition(x,0,5);n.lookAt(new cc.Vec3(x,0,0));
 const c=n.addComponent(cc.Camera);c.projection=cc.Camera.ProjectionType.PERSPECTIVE;c.fov=55;c.near=.1;c.far=30;
 c.visibility=MASK|layer;c.priority=priority;c.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;c.clearColor=new cc.Color(0,0,0,255);
 const rt=new cc.RenderTexture();rt.reset({width:w,height:h});c.targetTexture=rt;return {n,c,rt,visibility:MASK|layer};
}
const a=makeCamera('view A',0,A_LAYER,96,96,0),b=makeCamera('view B',.35,B_LAYER,128,80,4);
function bg(name,layer,color){
 const n=new cc.Node(name);scene.addChild(n);n.layer=layer;n.setPosition(0,0,-1);n.setScale(20,20,.1);
 const r=n.addComponent(cc.MeshRenderer);r.mesh=cc.utils.createMesh(cc.primitives.box());const mat=new cc.Material();mat.initialize({effectName:'builtin-unlit'});mat.setProperty('mainColor',color);r.setMaterial(mat,0);
}
bg('A green',A_LAYER,new cc.Color(9,219,29,255));bg('B blue',B_LAYER,new cc.Color(12,44,224,255));
function makeCapture(name,view,enabled){const n=new cc.Node(name);n.active=false;scene.addChild(n);const cap=n.addComponent(cc.AirTransmissionCapture);cap.mainCamera=view.c;cap.enabled=enabled;n.active=true;return cap;}
const ca=makeCapture('capture A',a,true),cb=makeCapture('capture B',b,false);
const buffer=[],views=[],accessors=[];
function add(values,kind,type,count,min,max){const bin=new Uint8Array(kind==='f'?new Float32Array(values).buffer:new Uint16Array(values).buffer);while(buffer.length%4)buffer.push(0);const offset=buffer.length;buffer.push(...bin);const view=views.push({buffer:0,byteOffset:offset,byteLength:bin.length})-1;const row={bufferView:view,componentType:kind==='f'?5126:5123,count,type};if(min)row.min=min;if(max)row.max=max;return accessors.push(row)-1;}
function quad(x,material){const z=0,l=x-.8,r=x+.8,b=-.8,t=.8;const pos=add([l,b,z,r,b,z,l,t,z,r,t,z],'f','VEC3',4,[l,b,z],[r,t,z]);const nor=add([0,0,1,0,0,1,0,0,1,0,0,1],'f','VEC3',4);const uv=add([0,0,1,0,0,1,1,1],'f','VEC2',4);const idx=add([0,1,2,2,1,3],'u','SCALAR',6,[0],[3]);return {attributes:{POSITION:pos,NORMAL:nor,TEXCOORD_0:uv},indices:idx,material};}

const primitive=quad(0,0);
const documentGLTF={asset:{version:'2.0'},extensionsUsed:['KHR_materials_transmission'],extensionsRequired:['KHR_materials_transmission'],buffers:[{byteLength:buffer.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...buffer))}],bufferViews:views,accessors,materials:[{name:'one shared optical glass surface',alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:0},extensions:{KHR_materials_transmission:{transmissionFactor:1}}}],meshes:[{primitives:[primitive]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
let asset,instance,external,live;const rows=[],extras=[],originalExtras=[],measurements=[]; const opticalOriginal=[0,.8,1.2,1.4];let limitation=null,duplicate=null;
app.run(scene);const clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();
const step=async()=>{await clock.step();await clock.step();await clock.step();};
async function measure(name,views){
 if(count===1)return;
 for(let i=0;i<5;i++)await clock.step();
 const samples=[],drawCalls=[];
 for(let i=0;i<8;i++){const start=performance.now();await clock.step();drawCalls.push(cc.director.root.device.numDrawCalls);for(const v of views)v.rt.readPixels();samples.push(performance.now()-start);}
 measurements.push({name,samples,drawCalls,scope:'software GPU frame+readback wall time; 5 warmup / 8 measured, not physical production timing'});
}

const digest=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
function pixel(raw,w,h){const i=(Math.floor(h/2)*w+Math.floor(w/2))*4;return Array.from(raw.subarray(i,i+4));}
function png(raw,w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),img=ctx.createImageData(w,h);for(let y=0;y<h;y++)img.data.set(raw.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);ctx.putImageData(img,0,0);return c.toDataURL('image/png');}
async function grab(name,v,cap){const w=v.rt.width,h=v.rt.height,raw=v.rt.readPixels(),captured=cap.sceneColor?.readPixels();
 if(!raw)throw Error('main RT missing '+name);
 const info=live.getProperty('airSceneColorInfo');
 const optics=live.getProperty('airTransmissionOptics');let changed=0;if(captured&&captured.length===raw.length)for(let i=0;i<raw.length;i+=4)if(Math.abs(raw[i]-captured[i])+Math.abs(raw[i+1]-captured[i+1])+Math.abs(raw[i+2]-captured[i+2])>20)changed++;
 const row={name,extent:[w,h],glassPixelsDifferentFromCapture:changed,optics:optics&&[optics.x,optics.y,optics.z,optics.w],main:pixel(raw,w,h),mainHash:await digest(raw),captured:captured?pixel(captured,cap.sceneColor.width,cap.sceneColor.height):null,captureHash:captured?await digest(captured):null,captureSize:cap.sceneColor?[cap.sceneColor.width,cap.sceneColor.height]:null,visibility:v.c.visibility,glassLayer:instance.root.getComponentsInChildren(cc.MeshRenderer)[0].node.layer,materialA:live.getProperty('cc_sceneColorTex')===ca.sampledSceneColor,materialB:live.getProperty('cc_sceneColorTex')===cb.sampledSceneColor,external:live.getProperty('cc_sceneColorTex')===external,info:[info.x,info.y,info.z,info.w]};
 (window.shots??={})[name+'-main']=png(raw,w,h);if(captured)window.shots[name+'-capture']=png(captured,cap.sceneColor.width,cap.sceneColor.height);rows.push(row);return row;
}
try{
 asset=await new cc.GLTFLoader().parseAsync(JSON.stringify(documentGLTF),location.href);instance=asset.instantiate();scene.addChild(instance.root);
 const r=instance.root.getComponentsInChildren(cc.MeshRenderer)[0];r.visibility=0;live=r.getMaterialInstance(0);
 external=new cc.Texture2D();external.reset({width:1,height:1,format:cc.Texture2D.PixelFormat.RGBA8888});external.uploadData(new Uint8Array([181,17,73,255]));live.setProperty('cc_sceneColorTex',external);live.setProperty('airSceneColorInfo',new cc.Vec4(1,1,1,1));live.setProperty('airTransmissionOptics',new cc.Vec4(...opticalOriginal));
 // More real, independently owned glTF renderer instances using the same asset.
 // Arrange authored glass tiles in front of the original plane; no fake draw counts.
 const cols=Math.ceil(Math.sqrt(count));
 for(let i=1;i<count;i++){
  const extra=asset.instantiate(),x=((i-1)%cols/(cols-1)-.5)*4.4,y=(Math.floor((i-1)/cols)/(cols-1)-.5)*4.0;
  extra.root.setPosition(x,y,.05);const scale=Math.min(.35,1.9/cols);extra.root.setScale(scale,scale,scale);scene.addChild(extra.root);extras.push(extra);
  const er=extra.root.getComponentsInChildren(cc.MeshRenderer)[0];er.visibility=0;const mat=er.getMaterialInstance(0);originalExtras.push({mat,texture:mat.getProperty('cc_sceneColorTex'),info:mat.getProperty('airSceneColorInfo')});
 }
 await step();await grab('single-A',a,ca);await measure('single-A',[a]);
 ca.enabled=false;cb.enabled=true;await step();await grab('single-B',b,cb);
 cb.enabled=false;ca.enabled=true;await step();
 try{cb.enabled=true;}catch(e){limitation=String(e);}
 if(!limitation){await step();if(!cb.sceneColor)limitation='second view did not allocate a scene-color target';}
 if(!limitation){
  await grab('dual-A',a,ca);await grab('dual-B',b,cb);await measure('dual-A-B',[a,b]);
  // Duplicating the same main camera must be rejected atomically.
  try{cb.mainCamera=a.c;}catch(e){duplicate=String(e);}
  if(!duplicate)throw Error('duplicate main-camera binding accepted');
  await step();await grab('duplicate-preserved-B',b,cb);
  ca.enabled=false;await step();await grab('B-survives-A-disable',b,cb);
  ca.enabled=true;await step();await grab('restored-dual-A',a,ca);await grab('restored-dual-B',b,cb);
  b.rt.resize(144,88);await step();await grab('resized-dual-A',a,ca);await grab('resized-dual-B',b,cb);
  cb.enabled=false;await step();await grab('resized-A-alone',a,ca);
  ca.enabled=false;await step();const info=live.getProperty('airSceneColorInfo'),optics=live.getProperty('airTransmissionOptics');rows.push({name:'all-disabled',extraRestored:originalExtras.every(v=>(v.mat.getProperty('cc_sceneColorTex')===v.texture||v.texture==null)&&[1,1,1,1].every((n,j)=>n===[v.mat.getProperty('airSceneColorInfo').x,v.mat.getProperty('airSceneColorInfo').y,v.mat.getProperty('airSceneColorInfo').z,v.mat.getProperty('airSceneColorInfo').w][j])),optics:[optics.x,optics.y,optics.z,optics.w],external:live.getProperty('cc_sceneColorTex')===external,info:[info.x,info.y,info.z,info.w],glassLayer:r.node.layer,visibilityA:a.c.visibility,visibilityB:b.c.visibility});
 }
 window.taauReceipt={rows,limitation,duplicate,custom,count,rendererCount:1+extras.length,measurements,opticalOriginal,webgl:!!app.canvas.getContext('webgl2'),visibilityA:a.visibility,visibilityB:b.visibility};
}catch(e){window.taauError=e.stack||String(e);window.taauReceipt={rows,limitation,duplicate,custom,count,rendererCount:1+extras.length,measurements,opticalOriginal,webgl:!!app.canvas.getContext('webgl2')};}finally{clock.end();for(const extra of extras)extra.dispose();instance?.dispose();asset?.destroy();external?.destroy();await app.close();}
