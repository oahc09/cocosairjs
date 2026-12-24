import {createAirApp,Scene,Node,createUICanvas,Graphics,UITransform,Color} from './node_modules/cocosair/build/npm/cocosair.module.js';
import {drawTideWorld} from './world-render.mjs';
const W=1280,H=720,canvas=document.getElementById('GameCanvas'),app=await createAirApp({canvas,renderer:'webgl2',pixelRatioCap:1,designResolution:{width:W,height:H,policy:2},diagnostics:'warnings'}),scene=new Scene('Explicit pressure fixture'),ui=createUICanvas(scene,'UI',{designWidth:W,designHeight:H});
const back=new Node('pressure-background');back.layer=ui.layer;ui.addChild(back);back.addComponent(UITransform).setContentSize(W,H);const bg=back.addComponent(Graphics);bg.fillColor=new Color(8,15,35,255);bg.rect(-W/2,-H/2,W,H);bg.fill();
const node=new Node('pressure-world');node.layer=ui.layer;ui.addChild(node);node.addComponent(UITransform).setContentSize(W,H);const g=node.addComponent(Graphics);
const make=(n,scale)=>Array.from({length:n},(_,i)=>({active:true,x:((i*97)%1160)-580,y:((i*137)%480)-240,baseX:((i*97)%1160)-580,baseY:((i*137)%480)-240,kind:i%scale,phase:i*.618,ttl:18,mode:'bolt',vx:4,vy:2}));
const s={map:'lunar-basin',player:{x:0,y:0,dashTicks:0,invulnerable:0},enemies:make(500,10),shots:make(300,1),sparks:make(1000,5),drops:[]};let quality='high',frame=0,counters={},samples=[],cpu=[],last=0,raf=0,reset=true;
const records={};
function loop(now){if(reset){samples=[];cpu=[];last=now;reset=false}const delta=now-last;last=now;const t=performance.now();frame++;
 for(const arr of [s.enemies,s.shots,s.sparks])for(const a of arr){a.x=a.baseX+Math.sin(frame*.05+a.phase)*12;a.y=a.baseY+Math.cos(frame*.07+a.phase)*12}
 counters=drawTideWorld(g,s,{x:1,y:0},frame,null,quality);if(delta>0){samples.push(delta);cpu.push(performance.now()-t);if(samples.length>24000){samples.shift();cpu.shift()}}raf=requestAnimationFrame(loop)}
const stats=a=>{const b=[...a].sort((x,y)=>x-y);return {n:b.length,mean:b.reduce((x,y)=>x+y,0)/Math.max(1,b.length),p50:b[Math.floor(b.length*.5)]||0,p95:b[Math.floor(b.length*.95)]||0,max:b.at(-1)||0}};
window.__stress={inspect:()=>({quality,frame,counters,frameMs:stats(samples.slice(-180)),drawCpuMs:stats(cpu.slice(-180)),framebuffer:[canvas.width,canvas.height]}),all:()=>({quality,frame,counters,frameMs:stats(samples),drawCpuMs:stats(cpu),framebuffer:[canvas.width,canvas.height]}),mark:()=>{frame=0;reset=true},quality:q=>{if(!['high','low'].includes(q))throw Error('quality');quality=q;reset=true}};
app.run(scene);raf=requestAnimationFrame(loop);window.__ready=true;window.addEventListener('pagehide',()=>cancelAnimationFrame(raf),{once:true});
