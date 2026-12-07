import { createAirApp, director, Director, Scene, gfx } from '../../../build/cocosair.module.js';
import { createCurtain, dimensions, fixedSphere, grid } from './curtain.mjs';
const canvas=document.querySelector('#GameCanvas');
const status=document.querySelector('#status');
const wind=document.querySelector('#wind');
const pause=document.querySelector('#pause');
const reset=document.querySelector('#reset');
const manual=new URLSearchParams(location.search).has('manual');
const ctl=new AbortController();
let app,field,owner;
let lastStep=0, paused=false,pointer=null,tick=0,off=false,rebuilding=false;
const fail=e=>{release();status.textContent=e?.message??String(e);status.dataset.error='true';};
function release(){
  if(off)return;
  off=true;director.off(Director.EVENT_AFTER_DRAW,render);
  ctl.abort();field?.dispose();app?.close();field=null;pointer=null;
}
const sphereAt=t=>[fixedSphere[0]+0.29*Math.sin(t*0.027),fixedSphere[1],fixedSphere[2]+0.20*Math.sin(t*0.019),fixedSphere[3]];
function render(){
  if(manual||!field||off||rebuilding)return;
  try{
    const target=canvas.getContext('webgpu').getCurrentTexture();
    const now=performance.now();
    const step=!paused && (!lastStep || now-lastStep>=1000/60-0.7);
    if(step)lastStep=(!lastStep || now-lastStep>50)?now:Math.min(now,lastStep+1000/60);
    if(step)tick++;
    field.frame(target,{step,wind:Number(wind.value),sphere:sphereAt(tick),pull:pointer});
  }catch(e){fail(e);}
}
function xy(e){
  const r=canvas.getBoundingClientRect(),a=r.width/r.height;
  return [(e.clientX-r.x-r.width/2)*2.18*Math.max(a,1)/r.width,
    0.985-(e.clientY-r.y-r.height/2)*2.18*Math.max(1/a,1)/r.height];
}
canvas.addEventListener('pointerdown',e=>{
  if(pointer||off)return;
  const [x,y]=xy(e);
  if(x < -dimensions.width/2 || x > dimensions.width/2 || y < dimensions.top-dimensions.height || y >= dimensions.top)return;
  const col=Math.min(grid-1,Math.max(0,Math.round((x/dimensions.width+0.5)*(grid-1))));
  const row=Math.min(grid-1,Math.max(1,Math.round((dimensions.top-y)/dimensions.height*(grid-1))));
  canvas.setPointerCapture(e.pointerId);
  pointer={id:e.pointerId,index:row*grid+col,target:[x,y,0.48]};
});
canvas.addEventListener('pointermove',e=>{if(pointer?.id===e.pointerId)pointer.target=[...xy(e),0.48];});
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{if(pointer?.id===e.pointerId)pointer=null;});
pause.addEventListener('click',()=>{
  paused=!paused;pause.textContent=paused?'继续':'暂停';pause.setAttribute('aria-pressed',String(paused));
});
reset.addEventListener('click',async()=>{
  if(!field||rebuilding||off)return;
  rebuilding=true;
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
  if(manual)window.__curtainProbe={owner,get field(){return field;},get pull(){return pointer&&{index:pointer.index,target:[...pointer.target]};},createCurtain,release};
}catch(e){fail(e);}
