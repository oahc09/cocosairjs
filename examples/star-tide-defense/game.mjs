import {createAirApp,Scene,Node,createUICanvas,labelNode,Label,Button,UITransform,Graphics,Color} from './node_modules/cocosair/build/npm/cocosair.module.js';
import {StarTideDefense,fixedTickElapsed,fixedTickReady} from './rules/star-tide-defense.js';
import {STAR_TIDE_HZ,STAR_TIDE_DURATION,TIDE_WEAPONS,TIDE_PASSIVES,TIDE_ROLES,TIDE_MAPS,TIDE_ENEMIES,TIDE_BOSSES} from './rules/star-tide-content.js';
import {createTideSound} from './sound.mjs';
import {drawTideWorld} from './world-render.mjs';
import {choiceDescription} from './descriptions.mjs';
import {createTideActions} from './input-actions.mjs';
const PERF=new URL(location.href).searchParams.get('diagnostic')==='1';
let perfSamples=[],perfEvents=[];
const remember=(a,v,max=2400)=>{a.push(v);if(a.length>max)a.shift()};
function eventPerf(kind,ms){if(PERF)remember(perfEvents,{kind,ms,tick:state?.tick??null,at:performance.now()},1000)}
if(PERF)window.__tidePerf={readReset:()=>{const s=perfSamples,e=perfEvents;perfSamples=[];perfEvents=[];const play=s.filter(v=>v.foreground),sum=(a,k)=>a.reduce((n,v)=>n+v[k],0);const stat=(a,k)=>{const b=a.map(v=>v[k]).sort((x,y)=>x-y);return {n:b.length,mean:b.reduce((x,y)=>x+y,0)/Math.max(1,b.length),p95:b[Math.floor(b.length*.95)]||0,max:b.at(-1)||0}};return {samples:s.length,foregroundFrames:play.length,foregroundWallMs:sum(play,'raw'),nonPlayingWallMs:sum(s.filter(v=>!v.foreground),'raw'),acceptedMs:sum(play,'elapsed'),discardedMs:sum(play,'discarded'),ticks:sum(play,'ticks'),capFrames:play.filter(v=>v.cap).length,maxDebtMs:Math.max(0,...play.map(v=>v.debt)),simMs:stat(play,'sim'),snapshotMs:stat(play,'snapshot'),drawMs:stat(play,'draw'),frameMs:stat(play,'raw'),events:e}}};
const W=1280,H=720,DT=1000/STAR_TIDE_HZ,prefsKey='air.star-tide-defense.prefs.v1',saveKey='air.star-tide-defense.save.v1';
const canvas=document.getElementById('GameCanvas');
const app=await createAirApp({canvas,renderer:'webgl2',pixelRatioCap:1,designResolution:{width:W,height:H,policy:2},diagnostics:'warnings'});
const scene=new Scene('Star Tide Defense'),ui=createUICanvas(scene,'UI',{designWidth:W,designHeight:H});
const sound=createTideSound(scene),actionInput=createTideActions();
const C={bg:'#080f23',panel:'#12243b',edge:'#2b5571',text:'#edf9ff',muted:'#90abc5',cyan:'#45e1ee',gold:'#ffca75',pink:'#ee74b3',red:'#ff6f89',green:'#a0eac0'};
const palette=['#f594a9','#d9a3f9','#fbc17c','#ff8c6d','#94afd9','#a0e0b2','#bad7f4','#fa98b2','#b0b5fa','#eaaa96'];
let locale='en',quality='high';try{const p=JSON.parse(localStorage.getItem(prefsKey)||'null');if(p?.locale==='zh')locale='zh';if(p?.quality==='low')quality='low'}catch{}
const t=(en,zh)=>locale==='zh'?zh:en,name=o=>t(o.en,o.zh);
const colors=new Map(),color=h=>{if(!colors.has(h))colors.set(h,new Color(...[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),255));return colors.get(h)};
const xy=(x,y)=>[x-W/2,H/2-y,0];
let layer,worldG,hudG,hud={},screen='title',role=TIDE_ROLES[0].id,map=TIDE_MAPS[0].id,seed=20261223,model=null,state=null,epoch=0,lastClick=0,controls={},notice='',focusId=null,keyboard=false,frame=0,steps=0,renderCounts={enemies:0,shots:0,sparks:0,drops:0};
let focusRing=null;
let accum=0,lastTime=null,activeSince=performance.now(),raf=0,lastHUD=-1,lastKills=0,lastHP=0,settingsReturn='title',pauseReason='',pointers=new Map(),drag=null,runStarts=0,lastSaved=-1,lastSaveAttempt=-1,saveError='',savedRead=false;
const mk=(parent,id)=>{const n=new Node(id);n.layer=ui.layer;parent.addChild(n);return n};
function graphic(parent,id){const n=mk(parent,id);n.addComponent(UITransform).setContentSize(W,H);return n.addComponent(Graphics)}
function panel(x,y,w,h,fill=C.panel,edge=C.edge,r=12,parent=layer){const n=mk(parent,'panel');n.setPosition(...xy(x+w/2,y+h/2));n.addComponent(UITransform).setContentSize(w,h);const g=n.addComponent(Graphics);g.fillColor=color(fill);g.roundRect(-w/2,-h/2,w,h,r);g.fill();if(edge){g.strokeColor=color(edge);g.lineWidth=1.5;g.roundRect(-w/2,-h/2,w,h,r);g.stroke()}return n}
function label(parent,x,y,w,h,value,size=20,ink=C.text){const n=labelNode(parent,String(value),'text',{fontSize:size,boxSize:[w,h],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:color(ink)});n.setPosition(...xy(x+w/2,y+h/2));const l=n.getComponent(Label);l.fontFamily=locale==='zh'?'Noto Sans CJK SC':'Liberation Sans';l.useSystemFont=true;return l}
function button(id,x,y,w,h,title,action,desc='',active=true){if(x<0||y<0||x+w>W||y+h>H||controls[id])throw Error('bad control '+id);const n=panel(x,y,w,h,active?'#18354c':'#101e32',active?C.cyan:C.edge,12);
 const a=labelNode(n,String(title),'caption',{fontSize:desc?23:21,boxSize:[w-16,desc?38:h-12],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:color(active?C.text:C.muted)});a.setPosition(0,desc?17:0,0);a.getComponent(Label).fontFamily=locale==='zh'?'Noto Sans CJK SC':'Liberation Sans';
 if(desc){const d=labelNode(n,desc,'desc',{fontSize:15,boxSize:[w-20,h-44],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:color(C.muted)});d.setPosition(0,-22,0);d.getComponent(Label).fontFamily=locale==='zh'?'Noto Sans CJK SC':'Liberation Sans';}
 if(!active)return;
 const b=n.addComponent(Button);b.transition=Button.Transition.NONE;const tag=epoch;
 const invoke=()=>{if(epoch!==tag||performance.now()-lastClick<160)return;lastClick=performance.now();sound.gesture();sound.cue('choose','ui');try{action()}catch(e){notice=String(e.message||e);build()}};
 controls[id]={x:x+w/2,y:y+h/2,w,h,invoke};n.on(Button.EventType.CLICK,()=>{keyboard=false;drawFocus();invoke()});
}
function resetInput(){actionInput.setContext(screen==='game'?'game':'menu');pointers.clear();drag=null;accum=0;activeSince=performance.now()}
function persist(){if(!model)return true;const started=PERF?performance.now():0;lastSaveAttempt=state.tick;try{localStorage.setItem(saveKey,JSON.stringify(model.save()));lastSaved=state.tick;if(saveError&&notice===t('Save failed: ','保存失败：')+saveError)notice='';saveError='';return true}catch(e){saveError=String(e.message||e);notice=t('Save failed: ','保存失败：')+saveError;return false}finally{if(PERF)eventPerf('autosave',performance.now()-started)}}
function stored(){try{const raw=localStorage.getItem(saveKey);savedRead=!!raw;if(!raw)return null;return StarTideDefense.restore(JSON.parse(raw))}catch(e){saveError=String(e.message||e);notice=t('Save unreadable: ','存档不可读：')+saveError;return null}}
function resumeSaved(){const next=stored();if(!next){build();return}model=next;state=model.snapshot();role=state.role;map=state.map;seed=state.seed;lastSaved=state.tick;lastSaveAttempt=state.tick;lastHP=state.player.hp;lastKills=state.kills;notice='';setScreen(state.phase==='upgrade'?'upgrade':state.phase==='playing'?'game':'result')}
function setScreen(next){const started=PERF?performance.now():0;const before=screen;if(model&&['pause','upgrade','result'].includes(next))persist();screen=next;resetInput();build();if(PERF)eventPerf('screen:'+before+'>'+next,performance.now()-started)}
function start(){model=new StarTideDefense(seed,role,map);state=model.snapshot();steps=0;lastKills=0;lastHP=state.player.hp;runStarts++;lastSaved=-1;lastSaveAttempt=-1;notice='';persist();setScreen('game');}
function settings(from){settingsReturn=from;setScreen('settings')}
function setLocale(v){localStorage.setItem(prefsKey,JSON.stringify({locale:v,quality}));locale=v;build()}
function setQuality(v){localStorage.setItem(prefsKey,JSON.stringify({locale,quality:v}));quality=v;build()}
function background(g){g.fillColor=color(C.bg);g.rect(-W/2,-H/2,W,H);g.fill();for(let k=0;k<3;k++){g.fillColor=color(['#132544','#1b3752','#32546a'][k]);for(let i=0;i<55;i++){const x=((i*313+k*53)%1273)-W/2,y=((i*197+k*37)%710)-H/2;g.circle(x,y,k===2?1.6:1);}g.fill()}}
function logo(g){const x=0,y=155;for(let j=0;j<4;j++){g.strokeColor=color([C.edge,'#34758b',C.cyan,'#24677e'][j]);g.lineWidth=j===2?3:1.3;g.circle(x,y,100-j*20);g.stroke()}g.fillColor=color(C.cyan);g.moveTo(x,y+45);g.lineTo(x-31,y-31);g.lineTo(x,y-15);g.lineTo(x+31,y-31);g.close();g.fill();g.fillColor=color(C.gold);g.circle(x,y-26,7);g.fill();g.strokeColor=color(C.gold);g.lineWidth=2;g.moveTo(x-110,y);g.lineTo(x+110,y);g.stroke()}
function section(title,sub){label(layer,40,24,1200,54,title,34,C.cyan);label(layer,40,79,1200,26,sub,17,C.muted)}
function build(){
 epoch++;controls={};focusId=null;focusRing=null;worldG=null;hudG=null;hud={};lastHUD=-1;
 if(layer){layer.removeFromParent();layer.destroy()}layer=mk(ui,'screen-'+epoch);
 const bg=graphic(layer,'backdrop');background(bg);
 if(screen==='title'){
 logo(bg);label(layer,100,274,1080,72,t('STAR TIDE DEFENSE','星潮防线'),54,C.cyan);
 label(layer,120,350,1040,40,t('Twenty minutes. Three guardians. One final signal.','二十分钟 · 三座守护星 · 最后一束信号'),21,C.muted);
 const existing=stored();button('new',450,421,380,56,t('LAUNCH MISSION','开始任务'),()=>setScreen('roles'));
 button('continue',450,491,380,56,t('CONTINUE','继续存档'),resumeSaved,'',!!existing);
 button('settings',450,561,180,56,t('SETTINGS','设置'),()=>settings('title'));button('exit',650,561,180,56,t('EXIT','退出'),()=>{if(model&&!persist()){build();return}model=null;state=null;notice='';sound.suspend();setScreen('exit')});
 label(layer,100,654,1080,38,t('WASD / arrows · drag to steer · Space to dash','WASD / 方向键 · 拖动移动 · 空格冲刺'),17,C.muted);
 }else if(screen==='exit'){section(t('SESSION ENDED','会话已结束'),t('You can close this tab. Your mission save is retained.','你可以关闭当前标签页，任务存档仍保留。'));button('exit-back',450,390,380,60,t('RETURN TO TITLE','返回标题'),()=>{sound.resume();setScreen('title')});
 }else if(screen==='roles'){
 section(t('SELECT PILOT','选择飞行员'),t('Your first weapon determines your combat style.','初始武器决定战斗风格。'));
 for(let i=0;i<TIDE_ROLES.length;i++){const r=TIDE_ROLES[i],x=90+i*370;panel(x,146,350,380,'#11273c',r.id===role?C.cyan:C.edge);
 const g=graphic(layer,'ship-'+r.id);g.fillColor=color([C.cyan,C.green,C.gold][i]);const a=x+175-W/2,b=H/2-244;g.moveTo(a,b+52);g.lineTo(a-45,b-38);g.lineTo(a,b-14);g.lineTo(a+45,b-38);g.close();g.fill();g.strokeColor=color(C.text);g.lineWidth=1.5;g.circle(a,b,72);g.stroke();
 label(layer,x+16,336,318,40,name(r),28);label(layer,x+14,381,322,46,t('Hull '+r.hp+'   ·   speed '+r.speed,'护甲 '+r.hp+'   ·   速度 '+r.speed),18,C.muted);
 label(layer,x+24,428,302,30,name(TIDE_WEAPONS.find(w=>w.id===r.weapon)),17,C.gold);
 button('role-'+r.id,x+35,473,280,46,t('SELECT','选择'),()=>{role=r.id;setScreen('maps')});}
 button('back',48,605,190,52,t('BACK','返 回'),()=>setScreen('title'));
 }else if(screen==='maps'){
 section(t('SELECT SECTOR','选择星区'),t('Two arenas, distinct scale and wave tempo.','两种战场，尺寸与波次节奏不同。'));
 for(let i=0;i<TIDE_MAPS.length;i++){const m=TIDE_MAPS[i],x=180+i*480;panel(x,161,440,360,'#14273e',C.edge);const g=graphic(layer,'sector-'+m.id);const a=x+220-W/2,b=H/2-260;g.fillColor=color(i?'#71639d':'#3c6b89');g.circle(a,b,77);g.fill();g.strokeColor=color(C.cyan);g.lineWidth=2;g.ellipse(a,b,118,37);g.stroke();label(layer,x+20,356,400,42,name(m),28);label(layer,x+20,406,400,32,t('Wave tempo ×'+m.pace,'波次节奏 ×'+m.pace),17,C.muted);button('map-'+m.id,x+40,457,360,52,t('LAUNCH','出发'),()=>{map=m.id;start()});}
 button('back',48,605,190,52,t('BACK','返 回'),()=>setScreen('roles'));
 }else if(screen==='settings'){
 section(t('SYSTEMS','系统设置'),t('Audio and language are kept separately.','语言及声音设置独立保存。'));
 button('locale-en',350,160,270,62,'ENGLISH',()=>setLocale('en'));button('locale-zh',660,160,270,62,'简体中文',()=>setLocale('zh'));
 const a=sound.inspect(),m=a.mixer.buses.master;
 label(layer,350,258,580,40,t('MASTER VOLUME ','主音量 ')+Math.round(m.volume*100)+'%',24,C.gold);
 button('audio-minus',350,311,170,62,'−',()=>{sound.change('master',Math.max(0,Math.round((m.volume-.1)*10)/10));build()});button('audio-plus',555,311,170,62,'+',()=>{sound.change('master',Math.min(1,Math.round((m.volume+.1)*10)/10));build()});button('audio-mute',760,311,170,62,m.muted?t('UNMUTE','取消静音'):t('MUTE','静音'),()=>{sound.change('master',undefined,!m.muted);build()});
 label(layer,300,393,680,30,t('Sound: ','音频：')+a.status,17,C.muted);if(a.status==='error')button('audio-retry',990,382,230,46,t('RETRY AUDIO','重试音频'),()=>{const pending=sound.retry();build();pending.then(()=>{if(screen==='settings')build()})});button('quality-high',350,441,270,55,t('HIGH DETAIL','高画质')+(quality==='high'?' ✓':''),()=>setQuality('high'));button('quality-low',660,441,270,55,t('LOW DETAIL','低画质')+(quality==='low'?' ✓':''),()=>setQuality('low'));button('controls',460,505,360,42,t('CONTROLS','操作设置'),()=>setScreen('controls'));button('back',460,562,360,56,t('RETURN','返回'),()=>setScreen(settingsReturn));
 }else if(screen==='controls'){
 section(t('CONTROLS','操作设置'),t('Keyboard and standard gamepad bindings are saved locally.','键盘和标准手柄映射保存在本地。'));
 const cfg=actionInput.inspect();label(layer,260,165,760,38,t('MOVE: WASD / arrow keys or left stick','移动：WASD / 方向键或左摇杆'),22,C.text);
 button('dash-key',350,245,580,70,t('DASH KEY: ','冲刺键：')+cfg.keyboard.dash[0],()=>{actionInput.setKeyboard('dash',cfg.keyboard.dash[0]==='Space'?['ShiftLeft']:['Space']);build()});
 button('dash-pad',350,340,580,70,t('DASH BUTTON: ','冲刺按钮：')+(cfg.dashButton===0?'A':'X'),()=>{actionInput.setDashButton(cfg.dashButton===0?2:0);build()});
 label(layer,260,438,760,34,t('Menu: D-pad up/down · A confirm · B back','菜单：方向键上下 · A确认 · B返回'),18,C.muted);
 label(layer,260,479,760,34,t('Dual rumble: ','双马达震动：')+(cfg.rumble?t('available','支持'):t('not detected','未检测到')),18,C.muted);
 button('back',460,562,360,56,t('RETURN','返回'),()=>setScreen('settings'));
 }else if(screen==='game'){
  worldG=graphic(layer,'native-world');hudG=graphic(layer,'hud-graphics');
  hud.time=label(layer,42,14,240,45,'',25,C.cyan);hud.hp=label(layer,290,14,310,45,'',20,C.green);hud.kills=label(layer,610,14,245,45,'',20,C.gold);hud.level=label(layer,865,14,180,45,'',20,C.text);
  button('pause',1110,14,140,48,t('PAUSE','暂停'),()=>{pauseReason='manual';setScreen('pause')});
  hud.weapon=label(layer,50,646,1170,40,'',18,C.text);hud.hint=label(layer,50,684,1170,26,t('MOVE  ·  WASD / arrows / drag    BOOST  ·  Space','移动  ·  WASD / 方向键 / 拖动    冲刺  ·  空格'),15,C.muted);
  drawGame();
 }else if(screen==='upgrade'){
 section(t('SIGNAL AMPLIFIED','信号强化'),t('Choose one. Simulation is paused.','三选一，模拟时间已暂停。'));
 state.choices.forEach((c,i)=>{const o=c.kind==='weapon'?TIDE_WEAPONS.find(w=>w.id===c.id):TIDE_PASSIVES.find(w=>w.id===c.id);const x=86+i*370;panel(x,188,350,310,'#193145',C.gold);
 label(layer,x+15,215,320,60,name(o),29,C.gold);label(layer,x+15,277,320,40,t('Level ','等级 ')+c.level,23);
 label(layer,x+20,335,310,65,choiceDescription(c,o,locale),17,C.muted);
 button('upgrade-'+i,x+27,426,296,52,t('INSTALL','安装'),()=>{model.choose(i);state=model.snapshot();persist();sound.cue('reward');setScreen(state.phase==='upgrade'?'upgrade':'game')});});
 }else if(screen==='pause'){
 section(t('MISSION PAUSED','任务暂停'),t('The simulation clock is frozen.','模拟时钟已冻结。'));
 button('resume',460,185,360,64,t('RESUME','继续'),()=>setScreen('game'));button('settings',460,270,360,64,t('SETTINGS','设置'),()=>settings('pause'));button('restart',460,355,360,64,t('RESTART','重新开始'),()=>start());button('menu',460,440,360,64,t('RETURN TO TITLE','返回标题'),()=>{if(!persist()){build();return}model=null;state=null;setScreen('title')});
 }else if(screen==='result'){
 section(state.phase==='victory'?t('SIGNAL RESTORED','信号已恢复'):t('MISSION LOST','任务失败'),t('The final transmission is recorded.','最后一束信号已记录。'));
 label(layer,120,196,1040,58,clock(state.tick)+'  ·  '+state.kills+' '+t('hostiles','击败'),34,C.gold);
 label(layer,120,280,1040,44,t('GUARDIANS ','守护星 ')+state.defeatedBosses.length+'/3',26,C.cyan);
 button('restart',460,390,360,65,t('REPLAY','再来一局'),()=>start());button('menu',460,480,360,65,t('TITLE','返回标题'),()=>{if(!persist()){build();return}model=null;state=null;setScreen('title')});
 }
 if(notice)label(layer,60,690,1160,26,notice,15,C.red);if(keyboard&&screen!=='game')drawFocus();
}
function drawFocus(){if(focusRing){focusRing.node.removeFromParent();focusRing.node.destroy();focusRing=null}if(!keyboard||screen==='game'||!layer)return;const ids=Object.keys(controls);if(!ids.includes(focusId))focusId=ids[0]??null;if(!focusId)return;const p=controls[focusId];focusRing=graphic(layer,'input-focus');focusRing.strokeColor=color(C.gold);focusRing.lineWidth=3;focusRing.roundRect(p.x-W/2-p.w/2-4,H/2-p.y-p.h/2-4,p.w+8,p.h+8,14);focusRing.stroke()}
function moveFocus(step){const ids=Object.keys(controls);if(!ids.length)return;keyboard=true;const i=ids.indexOf(focusId);focusId=i<0?ids[step>0?0:ids.length-1]:ids[(i+step+ids.length)%ids.length];drawFocus()}
function confirmFocus(){keyboard=true;if(!focusId)drawFocus();controls[focusId]?.invoke()}
function backAction(){if(screen==='game'){pauseReason='input';setScreen('pause')}else if(screen==='pause')setScreen('game');else if(screen==='controls')setScreen('settings');else if(screen==='settings')setScreen(settingsReturn);else if(screen==='roles'||screen==='maps'||screen==='exit')controls[screen==='exit'?'exit-back':'back']?.invoke();else if(screen==='result')controls.menu?.invoke()}
function pollActions(){for(const action of actionInput.poll()){if(action==='pause'||action==='back'){backAction();return}if(screen==='game')continue;if(action==='previous')moveFocus(-1);else if(action==='next')moveFocus(1);else if(action==='confirm'){confirmFocus();return}}}

const clock=ticks=>{const s=Math.floor(ticks/STAR_TIDE_HZ);return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
const vis=(x,y,r=0)=>Math.abs(x)<W/2+r&&Math.abs(y)<H/2-75+r;
function drawGame(){
 if(!state||!worldG)return;const p=state.player;
 hud.hint.string=saveError?t('Save failed; retry pending: ','保存失败，等待重试：')+saveError:t('MOVE  ·  WASD / arrows / drag    BOOST  ·  Space','移动  ·  WASD / 方向键 / 拖动    冲刺  ·  空格');
 renderCounts=drawTideWorld(worldG,state,readInput(),frame,drag,quality);
 if(lastHUD!==Math.floor(state.tick/3)){lastHUD=Math.floor(state.tick/3);hud.time.string=clock(state.tick)+' / 20:00';hud.hp.string=t('HULL ','生命 ')+p.hp+'/'+p.maxHp;hud.kills.string=t('KILLS ','击败 ')+state.kills+' · '+state.defeatedBosses.length+'/3';hud.level.string=t('LV ','等级 ')+p.level;hud.weapon.string=state.weapons.map(w=>name(TIDE_WEAPONS.find(q=>q.id===w.id))+' '+w.level).join('   ·   ');
 const h=hudG;h.clear();h.fillColor=color('#0b1528');h.rect(-W/2,H/2-76,W,76);h.rect(-W/2,-H/2,W,80);h.fill();h.fillColor=color('#263d52');h.rect(-590,-275,1180,7);h.fill();h.fillColor=color(C.gold);h.rect(-590,-275,1180*Math.min(1,p.xp/p.nextXp),7);h.fill();}
}
function readInput(){let {x,y,dash}=actionInput.vector();if(drag){x=(drag.cx-drag.x)/45;y=(drag.cy-drag.y)/45;}const d=Math.max(1,Math.hypot(x,y));return {x:x/d,y:y/d,dash};}
function inputPoint(e){const rect=canvas.getBoundingClientRect();return {x:(e.clientX-rect.left)*W/rect.width,y:(e.clientY-rect.top)*H/rect.height}}
canvas.addEventListener('pointerdown',e=>{if(!e.isTrusted||screen!=='game')return;const p=inputPoint(e);if(p.y<78||p.y>H-74)return;if(!drag){drag={id:e.pointerId,x:p.x,y:p.y,cx:p.x,cy:p.y};canvas.setPointerCapture?.(e.pointerId)}});
canvas.addEventListener('pointermove',e=>{if(drag?.id===e.pointerId){const p=inputPoint(e);drag.cx=p.x;drag.cy=p.y}});
function endDrag(e){if(drag?.id===e.pointerId)drag=null}
canvas.addEventListener('pointerup',endDrag);canvas.addEventListener('pointercancel',endDrag);canvas.addEventListener('lostpointercapture',endDrag);
window.addEventListener('keydown',e=>{if(!e.isTrusted||e.repeat)return;if(e.code==='Escape'){e.preventDefault();backAction();return}if(screen==='game'&&actionInput.onKeyDown(e.code)){e.preventDefault();return}if(screen==='upgrade'&&/^Digit[123]$/.test(e.code)){e.preventDefault();controls['upgrade-'+(Number(e.code.at(-1))-1)]?.invoke();return}if(screen!=='game'&&['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Tab','Enter'].includes(e.code)){e.preventDefault();if(e.code==='Enter')confirmFocus();else moveFocus(e.shiftKey||e.code==='ArrowUp'||e.code==='ArrowLeft'?-1:1)}},{capture:true});
window.addEventListener('keyup',e=>{if(e.isTrusted)actionInput.onKeyUp(e.code)},{capture:true});
window.addEventListener('blur',()=>{if(screen==='game'){pauseReason='blur';setScreen('pause')}else resetInput()});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&screen==='game'){pauseReason='hidden';setScreen('pause')}});
function update(now){try{pollActions();const raw=lastTime===null?0:Math.max(0,now-lastTime),foreground=screen==='game'&&!!model&&!document.hidden,elapsed=fixedTickElapsed(now,lastTime,activeSince,foreground);lastTime=now;frame++;let sim=0,snapshot=0,draw=0,ticks=0,cap=false;if(foreground){accum+=elapsed;let n=0;while(fixedTickReady(accum,DT)&&n++<8){const input=readInput(),t0=PERF?performance.now():0;model.step(input);if(PERF)sim+=performance.now()-t0;steps++;ticks++;accum=Math.max(0,accum-DT);const t1=PERF?performance.now():0;state=model.snapshot();if(PERF)snapshot+=performance.now()-t1;
 if(state.tick-lastSaveAttempt>=150)persist();
 if(state.kills!==lastKills){sound.cue('card');lastKills=state.kills}if(state.player.hp<lastHP)sound.cue('turn');lastHP=state.player.hp;
 if(state.phase==='upgrade'){sound.cue('reward');setScreen('upgrade');break}
 if(state.phase==='victory'||state.phase==='defeat'){sound.cue(state.phase);setScreen('result');break}}
 cap=fixedTickReady(accum,DT);if(screen==='game'){const t2=PERF?performance.now():0;drawGame();if(PERF)draw=performance.now()-t2;}}if(PERF)remember(perfSamples,{raw,elapsed,discarded:raw-elapsed,foreground,ticks,cap,debt:accum,sim,snapshot,draw});raf=requestAnimationFrame(update)}catch(e){document.getElementById('fatal').textContent=String(e.stack||e);throw e}}
app.run(scene);build();raf=requestAnimationFrame(update);
const countTree=n=>1+n.children.reduce((a,c)=>a+countTree(c),0);
window.__tide={inspect:()=>({uiChildren:ui.children.length,screenNodes:countTree(layer),screen,epoch,focusId,inputBindings:actionInput.inspect(),controls:Object.fromEntries(Object.entries(controls).map(([id,c])=>[id,{x:c.x,y:c.y,w:c.w,h:c.h}])),state:state?structuredClone(state):null,input:readInput(),steps,frame,renderCounts,runStarts,locale,quality,pauseReason,lastSaved,saveError,savedRead,audio:sound.inspect(),framebuffer:[canvas.width,canvas.height]})};
window.__ready=true;window.addEventListener('pagehide',()=>{cancelAnimationFrame(raf);persist();actionInput.dispose();sound.dispose()},{once:true});
