import * as cc from '/build/cocosair.module.js';
const useProjected=new URL(location.href).searchParams.get('optics')==='1';
const app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgl2',pixelRatioCap:1});
const device=cc.director.root.device,scene=new cc.Scene('U12 DirectLoader clone and capture owner lifecycle'),w=128,h=96;
cc.director.root.pipeline.pipelineSceneData.isHDR=false;
const cameraNode=new cc.Node('view');scene.addChild(cameraNode);cameraNode.setPosition(0,0,4);cameraNode.lookAt(cc.Vec3.ZERO);
const cam=cameraNode.addComponent(cc.Camera);cam.projection=cc.Camera.ProjectionType.PERSPECTIVE;cam.fov=55;cam.near=.1;cam.far=20;cam.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;cam.clearColor=new cc.Color(12,12,12,255);cam.visibility=cc.Layers.Enum.DEFAULT;
const main=new cc.RenderTexture();main.initialize({width:w,height:h});cam.targetTexture=main;
const captureNode=new cc.Node('capture');captureNode.active=false;scene.addChild(captureNode);const cap=captureNode.addComponent(cc.AirTransmissionCapture);if(useProjected)cap.configureOptics({projected:true,roughnessMipmaps:true});cap.mainCamera=cam;captureNode.active=true;
const resources=[],own=x=>(resources.push(x),x),rows=[],checks=[],captures={};
function check(x,label){checks.push({label,pass:!!x});}
function renderer(name,x,mat,mesh){const n=new cc.Node(name);scene.addChild(n);n.layer=cc.Layers.Enum.DEFAULT;n.setPosition(x,0,0);const r=n.addComponent(cc.MeshRenderer);r.mesh=mesh;r.setSharedMaterial(mat,0);return {n,r};}
const bgMat=own(new cc.Material());bgMat.initialize({effectName:'builtin-unlit'});bgMat.setProperty('mainColor',new cc.Color(15,218,39,255));const bgMesh=own(cc.utils.createMesh(cc.primitives.box()));const bg=renderer('opaque green scene',0,bgMat,bgMesh);bg.n.setPosition(0,0,-1);bg.n.setScale(12,12,.02);
const mesh=own(cc.utils.createMesh({positions:[-.36,-.36,0,.36,-.36,0,-.36,.36,0,.36,.36,0],normals:[0,0,1,0,0,1,0,0,1,0,0,1],uvs:[0,0,1,0,0,1,1,1],indices:[0,1,2,1,3,2]},undefined,{calculateBounds:true}));
const external=own(new cc.Texture2D());external.reset({width:1,height:1,format:cc.Texture2D.PixelFormat.RGBA8888});external.uploadData(new Uint8Array([210,24,180,255]));external.addRef();
const originalInfo=new cc.Vec4(1,1,1,1),originalOptics=new cc.Vec4(0,.8,1.2,1.4);
function authored(mat){mat.setProperty('cc_sceneColorTex',external);mat.setProperty('airSceneColorInfo',originalInfo);mat.setProperty('airTransmissionOptics',originalOptics);}
const ids=new WeakMap();let next=0;function identity(x){if(!x)return null;if(!ids.has(x))ids.set(x,++next);return ids.get(x);}
function bindInfo(m){const t=m?.getProperty('cc_sceneColorTex'),info=m?.getProperty('airSceneColorInfo'),optics=m?.getProperty('airTransmissionOptics');return{tex:identity(t),external:t===external,capture:t===cap.sampledSceneColor,valid:t?.isValid??null,info:info&&[info.x,info.y,info.z,info.w],optics:optics&&[optics.x,optics.y,optics.z,optics.w]};}
function png(raw){const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d'),im=x.createImageData(w,h);for(let y=0;y<h;y++)im.data.set(raw.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);x.putImageData(im,0,0);return c.toDataURL('image/png').split(',')[1];}
function pixel(raw,x,y){const i=(y*w+x)*4;return Array.from(raw.subarray(i,i+4));}
const clock=cc.createStepClock({stepTimeoutMs:10000});app.run(scene);clock.begin();
let asset,instance,templateB,liveB,templateC,liveC,B,C,A,old,preclone,loadProgress=[];
async function step(){await clock.step();await clock.step();}
async function snap(name){await step();const raw=main.readPixels();captures[name]=png(raw);
 const row={name,frameSize:[main.width,main.height],capture:cap.sceneColor&&identity(cap.sceneColor),sampled:identity(cap.sampledSceneColor),oldValid:old?.isValid??null,externalValid:external.isValid,externalRef:external.refCount,B:bindInfo(liveB),C:bindInfo(liveC),templateB:bindInfo(templateB),templateC:bindInfo(templateC),Bpixel:pixel(raw,64,48),Cpixel:pixel(raw,90,48),Apixel:pixel(raw,38,48),background:pixel(raw,64,15),glError:device.gl.getError()};rows.push(row);return row;}
try{
 const loader=new cc.GLTFLoader({signal:new AbortController().signal,onProgress:e=>loadProgress.push(e.phase)});
 asset=await loader.loadAsync(new URL('/authored.glb',location.href).href);
 check(asset.materials.length===1&&asset.meshes.length===1,'direct loaded ordinary GLB optical geometry via actual HTTP');
 instance=asset.instantiate();scene.addChild(instance.root);instance.root.setPosition(-1.1,0,0);A=instance.root.getComponentsInChildren(cc.MeshRenderer)[0];authored(A.getMaterialInstance(0));
 templateB=own(new cc.Material());templateB.copy(asset.materials[0]);authored(templateB);
 B=renderer('independent self-built B',0,templateB,mesh);liveB=B.r.getMaterialInstance(0);
 const start=await snap('A-imported-and-B-self-built');old=cap.sampledSceneColor;
 check(start.B.capture&&start.templateB.external&&start.Bpixel[1]>start.Bpixel[0],'self-built B samples capture while shared template stays authored external');
 // Clone the live rendered material, not the unbound template. A per-frame
 // borrowed camera target must not become an independently owned authored texture.
 preclone=bindInfo(liveB);templateC=own(new cc.Material());templateC.copy(liveB);
 const copied=bindInfo(templateC);rows.push({name:'clone-before-admission',copied,source:preclone});
 check(copied.external&&copied.info.join(',')==='1,1,1,1','copy immediately gets authored scene texture/info, before admission');
 check(copied.optics.join(',')==='0,0.8,1.2,1.4','copy preserves authored optic parameters, not transient projected scale');
 C=renderer('independent cloned live material C',1.1,templateC,mesh);liveC=C.r.getMaterialInstance(0);
 const joined=await snap('A-B-C-active');check(joined.B.capture&&joined.C.capture&&joined.Bpixel.join(',')===joined.Cpixel.join(','),'same camera source captured for two independently owned materials with same optical parameters');
 instance.dispose();instance=null;asset.destroy();asset=null;
 const afterUnload=await snap('A-unloaded-B-C-survive');check(afterUnload.B.capture&&afterUnload.C.capture&&afterUnload.Bpixel.join(',')===joined.Bpixel.join(',')&&afterUnload.Cpixel.join(',')===joined.Cpixel.join(','),'GLB asset unloading does not break surviving native independent B/C optics');
 cap.enabled=false;const off=await snap('capture-disabled');
 check(off.B.external,'normal B restores authored external source');
 check(off.C.external&&off.templateC.external,'clone restores authored external source and never retains borrowed capture target');
 check(off.Bpixel.join(',')===off.Cpixel.join(','),'identical independent materials sample authored external source uniformly after disable');
 const afterDisabled={B:off.B,C:off.C,templateC:off.templateC};
 cap.mainCamera=null;let closedFrame=null;
 try{closedFrame=await snap('capture-destroyed');}catch(e){rows.push({name:'capture-destroyed-render-error',error:String(e.stack||e)});}
 check(!old.isValid,'original capture native resource retired');
 const teardown={B:bindInfo(liveB),C:bindInfo(liveC),templateC:bindInfo(templateC),externalValid:external.isValid,externalRef:external.refCount};
 check(teardown.B.external&&teardown.C.external&&teardown.templateC.external&&teardown.externalValid,'no stale capture references after actual teardown; external owner remains valid');
 if(closedFrame)check(closedFrame.Bpixel.join(',')===closedFrame.Cpixel.join(',')&&closedFrame.glError===0,'after teardown self-built and live clone visible without invalid resource');
 window.cameraReceipt={useProjected,rows,checks,loadProgress,afterDisabled,teardown,captures,pass:checks.every(x=>x.pass),expectedSource:identity(external),captureSource:identity(old)};
}catch(e){window.cameraError=e.stack||String(e);window.cameraReceipt={rows,checks,captures,loadProgress};}
finally{try{clock.end();cap.enabled=false;cap.mainCamera=null;instance?.dispose();asset?.destroy();cam.targetTexture=null;main.destroy();external.decRef();for(const x of resources.reverse())if(x.isValid)x.destroy();const close=await app.close();window.cameraReceipt&&(window.cameraReceipt.closed=close.status);}catch(e){window.cameraError??=e.stack||String(e);}window.cameraDone=true;}
