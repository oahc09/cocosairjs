import { createAirApp, director, Director, Scene, gfx } from '../../../build/cocosair.module.js';
import { createCurtain, fixedSphere } from './curtain.mjs';
const canvas=document.querySelector('#GameCanvas');
const status=document.querySelector('#status');
const wind=document.querySelector('#wind');
const pause=document.querySelector('#pause');
const reset=document.querySelector('#reset');
const mode=new URLSearchParams(location.search);
const manual=mode.has('manual');
const ctl=new AbortController();
let app,field,owner;
let gpuBusy=false, lastStep=0, paused=false,pointer=null,tick=0,off=false,rebuilding=false;
const fail=e=>{release();status.textContent=e?.message??String(e);status.dataset.error='true';};
function release(){
  if(off)return;
  off=true;director.off(Director.EVENT_AFTER_DRAW,render);
  ctl.abort();field?.dispose();app?.close();field=null;pointer=null;
}
const sphereAt=t=>[fixedSphere[0]+0.29*Math.sin(t*0.027),fixedSphere[1],fixedSphere[2]+0.20*Math.sin(t*0.019),fixedSphere[3]];
function render(){
  if(manual||!field||off||rebuilding||gpuBusy)return;
  try{
    const target=canvas.getContext('webgpu').getCurrentTexture();
    const now=performance.now();
    const step=!paused && (!lastStep || now-lastStep>=1000/60-0.7);
    if(step)lastStep=(!lastStep || now-lastStep>50)?now:Math.min(now,lastStep+1000/60);
    if(step)tick++;
    field.frame(target,{step,wind:Number(wind.value),sphere:sphereAt(tick),pull:pointer?.index==null?null:pointer});
    gpuBusy=true;
    void owner.nativeDevice.queue.onSubmittedWorkDone().then(
      ()=>{gpuBusy=false;},err=>{gpuBusy=false;if(!off)fail(err);});
  }catch(e){fail(e);}
}
function xy(e){
  const r=canvas.getBoundingClientRect(),a=r.width/r.height;
  return [(e.clientX-r.x-r.width/2)*2.18*Math.max(a,1)/r.width,
    0.985-(e.clientY-r.y-r.height/2)*2.18*Math.max(1/a,1)/r.height];
}
function aim(drag){
  if(!drag.anchor)return;
  drag.target=[drag.anchor[0]+drag.latest[0]-drag.origin[0],
    drag.anchor[1]+drag.latest[1]-drag.origin[1],Math.min(1.25,drag.anchor[2]+0.43)];
}
canvas.addEventListener('pointerdown',async e=>{
  if(pointer||off||rebuilding||!field||e.button!==0)return;
  const current=field, origin=xy(e);
  const drag={id:e.pointerId,origin,latest:origin,index:null};
  canvas.setPointerCapture(e.pointerId);pointer=drag;
  try{
    const hit=await current.pick(...origin);
    if(pointer!==drag||current!==field||off)return;
    if(!hit){pointer=null;return;}
    drag.index=hit.index;drag.anchor=hit.position;aim(drag);
  }catch(err){
    if(pointer===drag){pointer=null;if(!off&&!rebuilding&&current===field)fail(err);}
  }
});
canvas.addEventListener('pointermove',e=>{
  if(pointer?.id===e.pointerId){pointer.latest=xy(e);aim(pointer);}
});
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{if(pointer?.id===e.pointerId)pointer=null;});
pause.addEventListener('click',()=>{
  paused=!paused;pause.textContent=paused?'继续':'暂停';pause.setAttribute('aria-pressed',String(paused));
});
reset.addEventListener('click',async()=>{
  if(!field||rebuilding||off)return;
  rebuilding=true;pointer=null;
  try{
    const next=await createCurtain(owner,{format:navigator.gpu.getPreferredCanvasFormat(),signal:ctl.signal});
    field.dispose();field=next;tick=0;pointer=null;
  }catch(e){if(!off)fail(e);}
  finally{rebuilding=false;}
});
window.addEventListener('pagehide',release,{once:true});
window.addEventListener('pageshow',e=>{if(e.persisted&&off)location.reload();});
try{
  app=await createAirApp({canvas,renderer:'webgpu'});
  if(off){app.close();throw new DOMException('Page closed','AbortError');}
  owner=director.root.device;
  if(owner.gfxAPI!==gfx.API.WEBGPU||!owner.nativeDevice)throw new Error('未获得 Cocos AIR WebGPU 设备');
  field=await createCurtain(owner,{format:navigator.gpu.getPreferredCanvasFormat(),signal:ctl.signal});
  app.run(new Scene('tinyNeDO curtain'));
  director.on(Director.EVENT_AFTER_DRAW,render);
  app.session?.own(()=>{director.off(Director.EVENT_AFTER_DRAW,render);ctl.abort();field?.dispose();});
  status.textContent='WebGPU · FP32';
  if(manual||mode.has('probe'))window.__curtainProbe={owner,get field(){return field;},get picking(){return pointer!==null&&pointer.index===null;},get pull(){return pointer?.index==null?null:{index:pointer.index,target:[...pointer.target]};},createCurtain,release};
}catch(e){fail(e);}
