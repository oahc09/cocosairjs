// Independent optional training scenario; the campaign, progression and save path are untouched.
import {createAirApp,Scene,Node,createUICanvas,labelNode,Label,Button,UITransform,Graphics,Color} from './node_modules/cocosair/build/npm/cocosair.module.js';
import {CrowdNavigation} from './rules/grid-navigation.js';
const W=1280,H=720,FX=64,FY=98,DT=1000/30,MAX_STEP=4.5;
const config={width:1152,height:480,cellSize:24,radius:7},goal={x:1068,y:252},sealedGoal={x:580,y:80};
const wallTop={id:'upper',x:552,y:0,width:48,height:180},wallBottom={id:'lower',x:552,y:300,width:48,height:180},gate={id:'gate',x:552,y:180,width:48,height:120},walls=[wallTop,wallBottom];
const armed=new URL(location.href).searchParams.get('evidence')==='1';
const canvas=document.getElementById('GameCanvas'),app=await createAirApp({canvas,renderer:'webgl2',pixelRatioCap:1,designResolution:{width:W,height:H,policy:2},diagnostics:'warnings'});
const scene=new Scene('Star Tide Navigation Drill'),ui=createUICanvas(scene,'UI',{designWidth:W,designHeight:H});
const C={bg:'#080f23',field:'#0d1c31',line:'#19334b',edge:'#2b5571',cyan:'#45e1ee',gold:'#ffca75',green:'#a0eac0',red:'#ff6f89',text:'#edf9ff',muted:'#90abc5',panel:'#18354c'};
const colors=new Map(),col=h=>{if(!colors.has(h))colors.set(h,new Color(...[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),255));return colors.get(h)};
const mk=(name,parent=ui)=>{const n=new Node(name);n.layer=ui.layer;parent.addChild(n);return n};
const xy=(x,y)=>[x-W/2,H/2-y,0];
function label(x,y,w,h,text,size=20,ink=C.text,parent=ui){const n=labelNode(parent,text,'label',{fontSize:size,boxSize:[w,h],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:col(ink)});if(parent===ui)n.setPosition(...xy(x+w/2,y+h/2));const l=n.getComponent(Label);l.fontFamily='Liberation Sans';l.useSystemFont=true;return l}
const bg=mk('background');bg.addComponent(UITransform).setContentSize(W,H);const bgg=bg.addComponent(Graphics);
bgg.fillColor=col(C.bg);bgg.rect(-W/2,-H/2,W,H);bgg.fill();
label(62,12,1156,43,'STAR TIDE DEFENSE   /   NAVIGATION DRILL',33,C.cyan);
const status=label(62,54,1156,35,'',19,C.text);
const world=mk('native-navigation-world');world.addComponent(UITransform).setContentSize(W,H);const g=world.addComponent(Graphics);
const note=label(62,580,1156,26,'',16,C.muted);
let nav, population=48,gateClosed=true,targetBlocked=false,running=false,closed=false,busy=false,raf=0,dtDebt=0,lastTime=0,frame=0,revisionTrace=[],lastBatch=[],lastResult=null,closeReceipt=null,notification='',drawn=0,route=[],simTimes=[],liveFrames=[];
const buttons={};
function button(id,x,y,w,h,title,invoke){
 const n=mk('nav-'+id);n.setPosition(...xy(x+w/2,y+h/2));n.addComponent(UITransform).setContentSize(w,h);
 const box=n.addComponent(Graphics);box.fillColor=col(C.panel);box.roundRect(-w/2,-h/2,w,h,11);box.fill();box.strokeColor=col(C.edge);box.lineWidth=2;box.roundRect(-w/2,-h/2,w,h,11);box.stroke();
 const child=labelNode(n,title,'caption',{fontSize:17,boxSize:[w-10,h-8],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:col(C.text)});child.setPosition(0,0,0);const l=child.getComponent(Label);l.fontFamily='Liberation Sans';l.useSystemFont=true;
 const input=n.addComponent(Button);input.transition=Button.Transition.NONE;buttons[id]={x:x+w/2,y:y+h/2,w,h,label:l,input};
 n.on(Button.EventType.CLICK,()=>{if(busy||closed)return;busy=true;try{invoke();render()}catch(e){document.getElementById('fatal').textContent=String(e.stack||e);throw e}finally{busy=false}});
}
function initial(n){
 if(n===500)return Array.from({length:n},(_,i)=>({id:i+1,x:12+(i%20)*18,y:12+Math.floor(i/20)*18}));
 return Array.from({length:n},(_,i)=>({id:i+1,x:108+(i%8)*24,y:180+Math.floor(i/8)*24}));
}
function reset(n=population){
 population=n;gateClosed=true;targetBlocked=false;running=false;dtDebt=0;nav=new CrowdNavigation(config,initial(n),[...walls,gate],goal);
 lastResult=null;lastBatch=[];route=[];simTimes=[];liveFrames=[];revisionTrace=[];notification='Sealed gate: no reachable route. Open it to begin pursuit.';
}
function advance(n){
 const trace=[];let elapsed=0;
 for(let i=0;i<n;i++){const t=performance.now(),r=nav.step(MAX_STEP),ms=performance.now()-t;elapsed+=ms;lastResult=r;simTimes.push(ms);if(simTimes.length>900)simTimes.shift();if(armed)trace.push(r);}
 lastBatch=trace;notification=running?'Live fixed-tick pursuit':'Advanced '+n+' deterministic physics-independent navigation ticks';
 return elapsed;
}
function toggleGate(){
 const next=!gateClosed,obstacles=next?[...walls,gate]:walls;
 const ok=nav.setObstacles(obstacles);
 if(ok){gateClosed=next;route=nav.route(1);notification=next?'Gate sealed: inaccessible targets must stop':'Gate open: shared field rebuilt';}
 else notification='Gate close rejected: a moving actor occupies the doorway';
 revisionTrace.push({action:'gate',ok,tick:nav.snapshot().tick,revision:nav.snapshot().revision});
}
function toggleTarget(){
 targetBlocked=!targetBlocked;nav.setGoal(targetBlocked?sealedGoal:goal);route=nav.route(1);notification=targetBlocked?'Target is inside an obstacle: safely unreachable':'Target restored to extraction beacon';
 revisionTrace.push({action:'goal',ok:true,tick:nav.snapshot().tick,revision:nav.snapshot().revision});
}
function render(){
 if(closed)return;const s=nav.snapshot(),p=(x,y)=>[FX+x-W/2,H/2-FY-y];
 const rect=(x,y,w,h)=>{const [a,b]=p(x,y+h);g.rect(a,b,w,h)};
 g.clear();g.fillColor=col(C.field);rect(0,0,config.width,config.height);g.fill();
 g.strokeColor=col(C.line);g.lineWidth=1;for(let x=0;x<=config.width;x+=48){g.moveTo(...p(x,0));g.lineTo(...p(x,config.height))}for(let y=0;y<=config.height;y+=48){g.moveTo(...p(0,y));g.lineTo(...p(config.width,y))}g.stroke();
 g.strokeColor=col(C.edge);g.lineWidth=2;rect(0,0,config.width,config.height);g.stroke();
 if(!gateClosed){g.fillColor=col('#1b3a49');rect(gate.x,gate.y,gate.width,gate.height);g.fill();g.strokeColor=col(C.cyan);g.lineWidth=1;rect(gate.x,gate.y,gate.width,gate.height);g.stroke()}
 for(const o of s.obstacles){g.fillColor=col(o.id==='gate'?'#715331':'#274661');rect(o.x,o.y,o.width,o.height);g.fill();g.strokeColor=col(o.id==='gate'?C.gold:C.edge);g.lineWidth=2;rect(o.x,o.y,o.width,o.height);g.stroke()}
 if(route.length>1){g.strokeColor=col('#417e95');g.lineWidth=2;g.moveTo(...p(route[0].x,route[0].y));for(const v of route.slice(1))g.lineTo(...p(v.x,v.y));g.stroke()}
 const [gx,gy]=p(s.goal.x,s.goal.y);g.strokeColor=col(targetBlocked?C.red:C.green);g.lineWidth=3;g.circle(gx,gy,22);g.circle(gx,gy,13);g.stroke();g.fillColor=col(targetBlocked?C.red:C.green);g.circle(gx,gy,5);g.fill();
 drawn=0;
 for(const [kind,ink] of [['moving',C.cyan],['waiting',C.gold],['unreachable',C.muted],['arrived',C.green]]){
  let count=0;g.fillColor=col(ink);
  for(const a of s.agents)if(a.status===kind){const [x,y]=p(a.x,a.y),r=config.radius;g.moveTo(x,y+r);g.lineTo(x-r,y);g.lineTo(x,y-r);g.lineTo(x+r,y);g.close();count++;drawn++}
  if(count)g.fill();
 }
 const tally=lastResult??{moving:0,waiting:population,unreachable:0,arrived:0};
 status.string='Agents '+population+'   •   Tick '+s.tick+'   •   Gate '+(gateClosed?'SEALED':'OPEN')+'   •   Moving '+tally.moving+'   •   Waiting '+tally.waiting+'   •   Unreachable '+tally.unreachable+'   •   Arrived '+tally.arrived;
 note.string=notification+'   /   Revision '+s.revision+'   /   '+drawn+' drawn';
 buttons.gate.label.string=gateClosed?'OPEN GATE':'CLOSE GATE';
 buttons.target.label.string=targetBlocked?'RESTORE TARGET':'BLOCK TARGET';
 buttons.live.label.string=running?'PAUSE':'RUN';
}
button('gate',64,621,171,54,'OPEN GATE',toggleGate);
button('target',246,621,171,54,'BLOCK TARGET',toggleTarget);
button('live',428,621,125,54,'RUN',()=>{running=!running;dtDebt=0;notification=running?'Live 30 Hz fixed-tick pursuit':'Paused';});
button('step',564,621,143,54,'STEP 30',()=>{running=false;dtDebt=0;advance(30)});
button('pressure',718,621,155,54,'500 AGENTS',()=>reset(500));
button('reset',884,621,150,54,'RESET 48',()=>reset(48));
button('close',1045,621,171,54,'CLOSE DRILL',()=>{void close()});
async function close(){
 if(closed)return;closed=true;running=false;cancelAnimationFrame(raf);for(const b of Object.values(buttons))b.input.interactable=false;
 try{closeReceipt=await app.close()}catch(e){document.getElementById('fatal').textContent=String(e.stack||e);throw e}
}
function loop(time){
 if(closed)return;frame++;const raw=lastTime?time-lastTime:0,elapsed=Math.min(raw,250);lastTime=time;
 if(running&&!document.hidden){dtDebt+=elapsed;let n=0;while(dtDebt>=DT&&n<8){dtDebt-=DT;n++}
  let sim=0,draw=0;if(n){sim=advance(n);const t=performance.now();render();draw=performance.now()-t}
  liveFrames.push({frame,rawMs:raw,acceptedMs:elapsed,discardedMs:raw-elapsed,ticks:n,simMs:sim,drawCpuMs:draw,debtMs:dtDebt});if(liveFrames.length>900)liveFrames.shift();}
 else dtDebt=0;
 raf=requestAnimationFrame(loop)
}
reset();app.run(scene);render();raf=requestAnimationFrame(loop);
window.__navDrill={progress:()=>({tick:lastResult?.tick??0,frame,running,drawn,liveFrames:liveFrames.length}),inspect:()=>({snapshot:nav.snapshot(),lastResult:lastResult&&{...lastResult,moves:undefined},lastBatch:armed?lastBatch:undefined,gateClosed,targetBlocked,running,closed,closeReceipt,notification,drawn,frame,controls:Object.fromEntries(Object.entries(buttons).map(([id,v])=>[id,{x:v.x,y:v.y,w:v.w,h:v.h}])),revisionTrace:[...revisionTrace],simTimes:[...simTimes],liveFrames:[...liveFrames],framebuffer:[canvas.width,canvas.height]})};
