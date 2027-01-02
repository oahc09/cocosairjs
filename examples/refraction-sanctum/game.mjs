import {createAirApp,Scene,Node,Camera,DirectionalLight,SphereLight,MeshRenderer,Material,Layers,Vec3,Vec4,Color,utils,primitives,createUICanvas,labelNode,Label,Button,UITransform,Graphics,Animation,AnimationClip,animation} from './node_modules/cocosair/build/npm/cocosair.module.js';
import {REFRACTION_LEVELS,RefractionPuzzle} from './rules/refraction-sanctum.js';
import {createSanctumSound} from './sound.mjs';
import {createMenuActions} from './menu-actions.mjs';
import {createLevelLoader} from './level-loader.mjs';
import {chamferedBoardBox,chooseOpticalLights,buildTileBatches} from './board-finish.mjs';
const W=1280,H=720,canvas=document.getElementById('GameCanvas'),key='air.refraction-sanctum.save.v1',prefs='air.refraction-sanctum.prefs.v1';
const app=await createAirApp({canvas,renderer:'webgl2',pixelRatioCap:1,designResolution:{width:W,height:H,policy:2},diagnostics:'warnings'});
const scene=new Scene('Refraction Sanctum');
scene.globals.ambient.skyColor=new Vec4(.55,.60,.70,1);scene.globals.ambient.skyIllum=10500;
scene.globals.shadows.type=1;scene.globals.shadows.shadowMapSize=1024;scene.globals.shadows.enabled=true;
const cameraNode=new Node('Board Camera');scene.addChild(cameraNode);
const camera=cameraNode.addComponent(Camera);camera.projection=Camera.ProjectionType.ORTHO;camera.orthoHeight=7.5;camera.near=.1;camera.far=100;camera.clearFlags=Camera.ClearFlag.SOLID_COLOR;camera.visibility=Layers.Enum.DEFAULT;camera.priority=0;
const sunNode=new Node('Key Light');scene.addChild(sunNode);sunNode.setRotationFromEuler(-50,-40,0);const sun=sunNode.addComponent(DirectionalLight);sun.illuminance=42000;const direction=sunNode.forward;sunNode.setPosition(-direction.x*14,-direction.y*14,-direction.z*14);sun.shadowEnabled=true;sun.shadowFixedArea=true;sun.shadowOrthoSize=9;sun.shadowNear=.1;sun.shadowFar=32;sun.shadowPcf=2;sun.shadowBias=.0005;
// Legacy forward has exactly one ordinary directional main light. Ambient supplies fill; no second directional can replace Key.
const ui=createUICanvas(scene,'Controls',{designWidth:W,designHeight:H}),sound=createSanctumSound(scene);
const menuInput=createMenuActions({storageKey:'air.refraction-sanctum.input.v1'}),levelLoader=createLevelLoader();let pendingLevel=null;
const uiCamera=ui.getComponentInChildren(Camera);uiCamera.priority=10;uiCamera.clearFlags=Camera.ClearFlag.DEPTH_ONLY;
const themes={obsidian:{en:'Obsidian',zh:'黑曜',background:'#121426',tile:'#374052',tile2:'#2e3648',frame:'#6b617c',accent:'#d7a8f0'},garden:{en:'Garden',zh:'花园',background:'#17282b',tile:'#426754',tile2:'#355549',frame:'#9ba568',accent:'#bbdfa0'},aurora:{en:'Aurora',zh:'极光',background:'#101d37',tile:'#3e5c7d',tile2:'#304a72',frame:'#64a2c7',accent:'#7aedff'}};
const lightColor={1:'#ff567b',2:'#60ffac',3:'#f8dd66',4:'#75a5ff',5:'#ec76f7',6:'#6ef6ff',7:'#ffffff'};
const C={panel:'#111d31',edge:'#49617e',text:'#f0f7ff',muted:'#9fb7ca',gold:'#ffd79a',red:'#ff9a9b'};
const colors=new Map(),col=h=>{if(!colors.has(h))colors.set(h,new Color(...[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),255));return colors.get(h)};
let locale='en';try{locale=JSON.parse(localStorage.getItem(prefs)||'null')?.locale==='zh'?'zh':'en'}catch{}
const tr=(en,zh)=>locale==='zh'?zh:en,display=x=>tr(x.en,x.zh);
let levelIndex=0,level=REFRACTION_LEVELS[0],model=new RefractionPuzzle(level),state=model.snapshot(),screen='title',completed=[],selected=null,epoch=0,controls={},notice='',root=null,overlay=null,angle=.62,levelPage=0,settingsReturn='title',lastClick=0,pickList=[],meshCount=0,lightCount=0,saveError='';
let focusId=null,focusRing=null,focusMode=false,lastScreen=null,inputRAF=0;
const TILE_BATCH_SIZE=5;
const meshCache=new Map(),materialCache=new Map(),tileBatchCache=new Map();
let tileRendererCount=0,tileLogicalCount=0;
// A visual-only native animation for an active optical receiver. Rule state, hit
// geometry and saves are independent of this pulse. Retire the prior board's
// states before replacing its nodes so no old loop callback can survive redraw.
const receiverPulse=new AnimationClip('receiver-pulse');
receiverPulse.duration=.9;receiverPulse.wrapMode=AnimationClip.WrapMode.Loop;
const receiverScale=new animation.VectorTrack();
receiverScale.componentsCount=3;receiverScale.path=new animation.TrackPath().toProperty('scale');
for(const channel of receiverScale.channels().slice(0,3))channel.curve.assignSorted([0,.45,.9],[.42,.56,.42]);
receiverPulse.addTrack(receiverScale);
const receiverAnimations=new Set();let receiverLoops=0,receiverStarts=0,receiverRetired=0;
function animateReceiver(node){
 const component=node.addComponent(Animation);component.addClip(receiverPulse,receiverPulse.name);
 const entry={component,loop:null};
 entry.loop=()=>{if(receiverAnimations.has(entry))receiverLoops++};
 component.on(Animation.EventType.LASTFRAME,entry.loop);
 receiverAnimations.add(entry);receiverStarts++;component.play(receiverPulse.name);
}
function stopReceiverAnimations(){
 for(const entry of receiverAnimations){
  receiverAnimations.delete(entry);receiverRetired++;
  if(entry.component.isValid){entry.component.off(Animation.EventType.LASTFRAME,entry.loop);entry.component.stop()}
 }
}
app.session?.own(()=>{stopReceiverAnimations();receiverPulse.destroy()},'sanctum-receiver-feedback');
app.session?.own(()=>{for(const batch of tileBatchCache.values())for(const g of batch)g.mesh.destroy();tileBatchCache.clear()},'sanctum-static-tile-batches');
function drawTiles(theme){
 const key=level.width+'x'+level.height+'@'+TILE_BATCH_SIZE;let batch=tileBatchCache.get(key);
 if(!batch){batch=buildTileBatches(level.width,level.height,TILE_BATCH_SIZE).map(g=>({id:g.id,parity:g.parity,count:g.cells.length,mesh:utils.createMesh(g)}));tileBatchCache.set(key,batch)}
 for(const g of batch){const node=new Node('tile-batch-'+g.id);node.layer=Layers.Enum.DEFAULT;root.addChild(node);const renderer=node.addComponent(MeshRenderer);renderer.mesh=g.mesh;renderer.material=material(g.parity?theme.tile:theme.tile2,false,0,.82);renderer.receiveShadow=MeshRenderer.ShadowReceivingMode.ON;meshCount++;tileRendererCount++;tileLogicalCount+=g.count}
}
function mesh(shape){if(!meshCache.has(shape)){const factory={chamfer:chamferedBoardBox,box:()=>primitives.box({width:1,height:1,length:1}),sphere:()=>primitives.sphere(.5,{widthSegments:16,heightSegments:10}),cone:()=>primitives.cone(.5,1,{radialSegments:3}),cyl:()=>primitives.cylinder(.5,.5,1,{radialSegments:24}),torus:()=>primitives.torus(.39,.09,{radialSegments:20,tubularSegments:12})}[shape];meshCache.set(shape,utils.createMesh(factory()))}return meshCache.get(shape)}
function material(hex,unlit=false,metal=0,rough=metal?.22:.65){const k=hex+'/'+unlit+'/'+metal+'/'+rough;if(!materialCache.has(k)){const m=new Material();m.initialize({effectName:unlit?'builtin-unlit':'builtin-standard'});m.setProperty('mainColor',col(hex));if(!unlit){m.setProperty('metallic',Number(metal));m.setProperty('roughness',rough)}materialCache.set(k,m)}return materialCache.get(k)}
function object(id,shape,hex,x,y,z,sx,sy,sz,unlit=false,metal=0){const n=new Node(id);n.layer=Layers.Enum.DEFAULT;root.addChild(n);n.setPosition(x,y,z);n.setScale(sx,sy,sz);const r=n.addComponent(MeshRenderer);const boardPart=id==='base'||id.startsWith('tile-');r.mesh=mesh(id.startsWith('tile-')?'chamfer':shape);r.material=material(hex,unlit,metal,boardPart?.82:id==='mirror'?.18:metal?.30:.65);if(!boardPart&&id!=='beam'&&id!=='rail'&&id!=='sensor'&&id!=='receiver-core')r.shadowCastingMode=MeshRenderer.ShadowCastingMode.ON;r.receiveShadow=MeshRenderer.ShadowReceivingMode.ON;meshCount++;return n}
const pos=p=>[p.x-(level.width-1)/2,p.y-(level.height-1)/2];
function cameraPose(){const focus=new Vec3(Math.cos(angle)*3.2,.15,-Math.sin(angle)*3.2),radius=15;cameraNode.setPosition(focus.x+Math.sin(angle)*radius,13,Math.cos(angle)*radius);cameraNode.lookAt(focus);camera.clearColor=col(themes[level.theme].background)}
function drawBoard(){
 stopReceiverAnimations();
 if(root){root.removeFromParent();root.destroy()}root=new Node('board-'+epoch);scene.addChild(root);meshCount=0;lightCount=0;tileRendererCount=0;tileLogicalCount=0;pickList=[];cameraPose();if(screen==='title'||screen==='levels'||screen==='settings'||screen==='ending'||screen==='exit'||screen==='controls'||screen==='loading'||screen==='load-error')return;
 const theme=themes[level.theme];
 object('base','box',theme.frame,0,-.45,0,level.width+.45,.55,level.height+.45,false,.25);
 drawTiles(theme);
 for(const w of level.walls){const [x,z]=pos(w);object('wall','box',theme.frame,x,.5,z,.8,1,.8,false,.2)}
 for(const a of level.sources){const [x,z]=pos(a);object('emitter-base','cyl',theme.frame,x,.18,z,.82,.5,.82,false,.25);const n=object('emitter','cone',lightColor[a.color],x,.73,z,.62,.75,.62,true);n.setRotationFromEuler(90,a.direction*90,0)}
 for(const r of level.receivers){const [x,z]=pos(r),active=((state.received[r.id]||0)&r.mask)===r.mask;object('receiver-base','cyl',theme.frame,x,.16,z,.86,.48,.86,false,.3);const n=object('receiver','torus',active?lightColor[r.mask]:'#697387',x,.64,z,.95,.95,.95,active,false);n.setRotationFromEuler(0,0,0);if(active)animateReceiver(object('receiver-core','sphere',lightColor[r.mask],x,.65,z,.42,.42,.42,true))}
 for(const r of level.sensors){const [x,z]=pos(r),active=((state.sensed[r.id]||0)&r.mask)===r.mask;object('sensor','cyl',active?lightColor[r.mask]:'#535f74',x,.08,z,.52,.18,.52,true)}
 for(const p of state.pieces){const [x,z]=pos(p);if(p.kind==='gate'){const open=state.openGates.includes(p.id);object('gate','box',open?'#55d39b':'#df6778',x,open?.09:.58,z,.74,open?.16:1.1,.38,false,.2);continue}
 pickList.push({id:p.id,x,z});object('piece-base','cyl',selected===p.id?theme.accent:theme.frame,x,.14,z,.83,.26,.83,selected===p.id,.2);
 if(p.kind==='prism'){const n=object('prism','cone',p.orientation===0?'#93ebff':'#db91ff',x,.68,z,.7,1.2,.7,false,.35);n.setRotationFromEuler(0,p.orientation*180,0)}
 else{const frame=object('mirror-frame','box',theme.accent,x,.56,z,.90,.93,.13,true);frame.setRotationFromEuler(0,p.orientation===0?45:-45,0);const n=object('mirror','box','#b7d6ed',x,.56,z,.72,.75,.17,false,.45);n.setRotationFromEuler(0,p.orientation===0?45:-45,0);
 if(p.kind==='slider'){const a=object('rail','box',theme.accent,p.axis==='x'?(p.min+p.max)/2-(level.width-1)/2:x,.02,p.axis==='y'?(p.min+p.max)/2-(level.height-1)/2:z,p.axis==='x'?p.max-p.min+.8:.15,.07,p.axis==='y'?p.max-p.min+.8:.15,true)}}
 }
 for(const l of chooseOpticalLights(level,state)){const [x,z]=pos(l.at);const node=new Node('optical-light-'+lightCount);root.addChild(node);node.setPosition(x,1.38,z);const light=node.addComponent(SphereLight);light.color=col(lightColor[l.color]);light.range=2.6;light.size=.32;light.luminousFlux=l.kind==='source'?380:270;lightCount++}
 for(const b of state.beams){const [ax,az]=pos(b.from),[bx,bz]=pos(b.to),dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz);const n=object('beam','box',lightColor[b.color],(ax+bx)/2,.48,(az+bz)/2,len+.04,.045,.075,true);n.setRotationFromEuler(0,-Math.atan2(dz,dx)*180/Math.PI,0)}
}
function xy(x,y){return [x-W/2,H/2-y,0]}
const mk=(parent,id)=>{const n=new Node(id);n.layer=ui.layer;parent.addChild(n);return n};
function panel(x,y,w,h,fill=C.panel,edge=C.edge){const n=mk(overlay,'panel');n.setPosition(...xy(x+w/2,y+h/2));n.addComponent(UITransform).setContentSize(w,h);const g=n.addComponent(Graphics);g.fillColor=col(fill);g.roundRect(-w/2,-h/2,w,h,10);g.fill();g.strokeColor=col(edge);g.lineWidth=1.2;g.roundRect(-w/2,-h/2,w,h,10);g.stroke();return n}
function label(x,y,w,h,text,size=20,color=C.text){const n=labelNode(overlay,String(text),'label',{fontSize:size,boxSize:[w,h],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:col(color)});n.setPosition(...xy(x+w/2,y+h/2));const l=n.getComponent(Label);l.fontFamily=locale==='zh'?'Noto Sans CJK SC':'Liberation Sans';l.useSystemFont=true;return l}
function button(id,x,y,w,h,text,action,enabled=true){if(controls[id]||x<0||y<0||x+w>W||y+h>H)throw Error('control bounds '+id);const n=panel(x,y,w,h,enabled?'#20364e':'#162238',enabled?C.edge:'#26364a');const l=labelNode(n,String(text),'caption',{fontSize:19,boxSize:[w-14,h-10],overflow:Label.Overflow.SHRINK,enableWrapText:true,layer:ui.layer,color:col(enabled?C.text:C.muted)});l.setPosition(0,0,0);l.getComponent(Label).fontFamily=locale==='zh'?'Noto Sans CJK SC':'Liberation Sans';if(!enabled)return;
 const bt=n.addComponent(Button);bt.transition=Button.Transition.NONE;const tag=epoch;const invoke=()=>{if(tag!==epoch||performance.now()-lastClick<130)return;lastClick=performance.now();sound.gesture();sound.cue('choose','ui');try{action()}catch(e){notice=String(e.message||e);console.error('Action failure',e);render(false)}};controls[id]={x:x+w/2,y:y+h/2,w,h,invoke};n.on(Button.EventType.CLICK,()=>{focusMode=false;drawFocus();invoke()})}
function persist(){try{localStorage.setItem(key,JSON.stringify({version:1,levelIndex,completed,run:model.save()}));saveError='';return true}catch(e){saveError=String(e.message||e);notice=tr('Save failed: ','保存失败：')+saveError;return false}}
function read(){try{const raw=localStorage.getItem(key);if(!raw)return null;const v=JSON.parse(raw);if(v.version!==1||!Number.isInteger(v.levelIndex)||!REFRACTION_LEVELS[v.levelIndex]||!Array.isArray(v.completed)||v.completed.some(id=>!REFRACTION_LEVELS.some(l=>l.id===id)))throw Error('invalid save');return {index:v.levelIndex,completed:[...new Set(v.completed)],model:RefractionPuzzle.restore(REFRACTION_LEVELS[v.levelIndex],v.run)}}catch(e){notice=tr('Unreadable save: ','存档读取失败：')+e.message;return null}}
function load(index){requestLevel(index)}
function resume(){const v=read();if(!v){render();return}requestLevel(v.index,v)}
function requestLevel(index,saved=null){if(!REFRACTION_LEVELS[index])throw Error('unknown level');const request={index,saved,returnScreen:screen};pendingLevel=request;runLevelLoad(request)}
function runLevelLoad(request){screen='loading';notice='';render();levelLoader.load(REFRACTION_LEVELS[request.index]).then(result=>{
 if(pendingLevel!==request||result.cancelled)return;
 const nextLevel=result.value,nextModel=request.saved?RefractionPuzzle.restore(nextLevel,request.saved.model.save()):new RefractionPuzzle(nextLevel);
 const previous={levelIndex,level,model,state,completed,selected,angle};
 levelIndex=request.index;level=nextLevel;model=nextModel;state=model.snapshot();if(request.saved)completed=request.saved.completed;selected=null;angle=.62;
 if(!request.saved&&!persist()){({levelIndex,level,model,state,completed,selected,angle}=previous);screen='load-error';render();return}
 pendingLevel=null;screen='puzzle';notice='';saveError='';render()
 }).catch(e=>{if(pendingLevel!==request)return;notice=tr('Level load failed. Retry or return.','关卡加载失败，可重试或返回。');saveError=String(e.message||e);screen='load-error';render()})}
function cancelLevelLoad(){if(!pendingLevel)return;const previous=pendingLevel.returnScreen;pendingLevel=null;levelLoader.cancel();screen=previous;notice='';saveError='';render()}

function select(id){const p=state.pieces.find(v=>v.id===id);if(!p||p.kind==='gate')return;selected=id;notice='';render()}
function act(c){const before=model.save(),prior=completed.slice(),next=model.dispatch(c);state=next;
 if(state.solved&&!completed.includes(level.id))completed.push(level.id);
 if(!persist()){model=RefractionPuzzle.restore(level,before);state=model.snapshot();completed=prior;render();return}
 sound.cue(state.solved?'victory':'card');notice='';render()}
function render(world=true){if(screen!==lastScreen){focusId=null;lastScreen=screen;menuInput.reset('screen-change')}epoch++;controls={};focusRing=null;if(overlay){overlay.removeFromParent();overlay.destroy()}overlay=mk(ui,'overlay-'+epoch);if(world)drawBoard();const t=themes[level.theme];
 if(screen==='title'){label(100,150,1080,100,tr('REFRACTION SANCTUM','折光秘境'),57,t.accent);label(120,250,1040,56,tr('18 optical puzzles · three realms · bring the light home','十八座光之谜题 · 三片秘境 · 重燃光芒'),22,C.muted);button('new',450,365,380,60,tr('SELECT PUZZLE','选择关卡'),()=>{screen='levels';render()});button('continue',450,438,380,60,tr('CONTINUE','继续'),resume,!!read());button('settings',450,511,180,60,tr('SETTINGS','设置'),()=>{settingsReturn='title';screen='settings';render()});button('exit',650,511,180,60,tr('EXIT','退出'),()=>{sound.suspend();screen='exit';render()});}
 else if(screen==='exit'){label(80,160,1120,90,tr('SESSION ENDED','会话已结束'),50,t.accent);label(120,285,1040,60,tr('You can close this tab. Puzzle progress is retained.','你可以关闭当前标签页，解谜进度仍保留。'),24);button('exit-back',450,430,380,60,tr('RETURN TO TITLE','返回标题'),()=>{sound.resume();screen='title';render()})}
 else if(screen==='levels'){label(40,24,1200,60,tr('CHOOSE A SANCTUM','选择秘境'),33,t.accent);
 button('intro-page',375,86,250,43,tr('FOUNDATIONS','基础篇'),()=>{levelPage=0;render()},levelPage!==0);button('advanced-page',655,86,250,43,tr('CHALLENGES','挑战篇'),()=>{levelPage=1;render()},levelPage!==1);
 for(let region=0;region<3;region++){const theme=themes[REFRACTION_LEVELS[region*4].theme];label(60+region*410,143,370,40,display(theme),24,theme.accent);for(let k=0;k<(levelPage===0?4:2);k++){const i=levelPage===0?region*4+k:12+region*2+k,l=REFRACTION_LEVELS[i];button('level-'+i,65+region*410,195+k*90,350,64,(completed.includes(l.id)?'✓ ':'')+(i+1)+'. '+display(l),()=>load(i))}}button('title',450,610,380,55,tr('TITLE','标题'),()=>{screen='title';render()})}
 else if(screen==='settings'){label(100,85,1080,65,tr('SETTINGS','设置'),38,t.accent);button('en',350,190,270,62,'ENGLISH',()=>{locale='en';localStorage.setItem(prefs,JSON.stringify({locale}));render()});button('zh',660,190,270,62,'简体中文',()=>{locale='zh';localStorage.setItem(prefs,JSON.stringify({locale}));render()});const snd=sound.inspect(),a=snd.mixer.buses.master;label(300,300,680,45,tr('MASTER ','主音量 ')+Math.round(a.volume*100)+'%',24);if(snd.status==='error')button('audio-retry',975,365,230,62,tr('RETRY AUDIO','重试音频'),()=>{const pending=sound.retry();render();pending.then(()=>{if(screen==='settings')render()})});button('minus',350,365,170,62,'−',()=>{sound.change('master',Math.max(0,Math.round((a.volume-.1)*10)/10));render()});button('plus',555,365,170,62,'+',()=>{sound.change('master',Math.min(1,Math.round((a.volume+.1)*10)/10));render()});button('mute',760,365,170,62,a.muted?tr('UNMUTE','取消静音'):tr('MUTE','静音'),()=>{sound.change('master',undefined,!a.muted);render()});button('controls',450,475,380,48,tr('CONTROLS','操作设置'),()=>{screen='controls';render()});button('back',450,545,380,60,tr('BACK','返回'),()=>{screen=settingsReturn;render()})}
 else if(screen==='controls'){label(100,85,1080,65,tr('CONTROLS','操作设置'),38,t.accent);const cfg=menuInput.inspect();label(220,180,840,55,tr('D-pad up/down selects a control.','方向键上下选择操作。'),24);button('confirm-pad',350,280,580,70,tr('CONFIRM BUTTON: ','确认按钮：')+(cfg.confirmButton===0?'A':'X'),()=>{menuInput.setConfirm(cfg.confirmButton===0?2:0);render()});label(220,410,840,60,tr('B back · R rotate · left/right slide · Tab focus','B返回 · R旋转 · 左右滑动 · Tab切换焦点'),18,C.muted);button('back',450,545,380,60,tr('BACK','返回'),()=>{screen='settings';render()})}
 else if(screen==='loading'||screen==='load-error'){
 label(100,155,1080,90,screen==='loading'?tr('LOADING SANCTUM','加载秘境'):tr('LOAD FAILED','加载失败'),48,t.accent);label(120,265,1040,60,display(REFRACTION_LEVELS[pendingLevel.index]),26,C.text);
 if(screen==='load-error')button('retry-level',450,365,380,60,tr('RETRY','重试'),()=>runLevelLoad(pendingLevel));button('cancel-level',450,455,380,60,tr('RETURN','返回'),cancelLevelLoad);
 }
 else if(screen==='ending'){label(80,160,1120,90,tr('THE SANCTUM GLOWS','秘境重燃'),50,t.accent);label(150,285,980,60,completed.length+'/'+REFRACTION_LEVELS.length+' '+tr('puzzles completed','关卡完成'),30);button('levels',450,430,380,60,tr('LEVELS','关卡'),()=>{screen='levels';render()})}
 else {
 panel(920,12,345,696,'#111d31',t.accent);label(932,28,320,35,display(t)+'   '+(levelIndex+1)+'/'+REFRACTION_LEVELS.length,20,t.accent);label(932,62,320,56,display(level),25,C.text);
 const solved=state.solved;label(932,126,320,40,solved?tr('LIGHT RESTORED','光芒重启'):tr('Guide the spectrum','引导光谱'),20,solved?t.accent:C.muted);
 const moveable=state.pieces.filter(p=>p.kind!=='gate');moveable.forEach((p,i)=>{const names={mirror:tr('Mirror','镜面'),slider:tr('Rail mirror','滑轨镜'),prism:tr('Prism','棱镜')};button('piece-'+p.id,940,174+i*40,305,34,(selected===p.id?'● ':'○ ')+names[p.kind]+' '+p.id.toUpperCase(),()=>select(p.id))});
 const p=state.pieces.find(p=>p.id===selected),cy=174+moveable.length*40+10;
 button('rotate',940,cy,305,47,tr('ROTATE','旋转'),()=>act({kind:'rotate',id:selected}),!!p&&p.kind!=='gate'&&!solved);
 if(p?.kind==='slider'){button('minus',940,cy+57,145,44,'−',()=>act({kind:'slide',id:selected,delta:-1}),!solved&&p[p.axis]>p.min);button('plus',1100,cy+57,145,44,'+',()=>act({kind:'slide',id:selected,delta:1}),!solved&&p[p.axis]<p.max)}
 button('hint',940,482,145,44,tr('HINT','提示'),()=>{const c=model.hint();notice=c?(c.kind==='rotate'?tr('Rotate ','旋转 '):tr('Slide ','移动 '))+c.id+(c.kind==='slide'?' '+c.delta:''):tr('Reset to get a hint.','重置后获取提示。');render(false)},!solved);
 button('reset',1100,482,145,44,tr('RESET','重置'),()=>{const old=model.save(),prior=selected;state=model.reset();selected=null;notice='';if(!persist()){model=RefractionPuzzle.restore(level,old);state=model.snapshot();selected=prior;}render()});
 button('view-left',940,538,145,44,tr('VIEW LEFT','左转视角'),()=>{angle-=.28;cameraPose();render(false)});button('view-right',1100,538,145,44,tr('VIEW RIGHT','右转视角'),()=>{angle+=.28;cameraPose();render(false)});
 button('levels',940,594,145,46,tr('LEVELS','关卡'),()=>{if(!persist()){render(false);return}levelPage=levelIndex>=12?1:0;screen='levels';render()});button('next',1100,594,145,46,tr('NEXT','下一关'),()=>{if(levelIndex===REFRACTION_LEVELS.length-1){screen='ending';render()}else load(levelIndex+1)},solved);
 label(935,648,315,48,notice||tr('Select a piece on the board or panel.','点击场景或面板选择机关。'),14,notice?C.gold:C.muted);
 label(24,20,860,50,tr('REFRACTION SANCTUM','折光秘境'),26,t.accent);label(24,665,860,38,tr('Observe the light · select mirrors · rotate / slide','观察光路 · 选机关 · 旋转或移动'),17,C.muted);
 }
 if(notice&&screen!=='puzzle')label(100,640,1080,46,notice,17,C.red);if(focusMode)drawFocus();
}
function drawFocus(){if(focusRing){focusRing.node.removeFromParent();focusRing.node.destroy();focusRing=null}if(!focusMode||!overlay)return;const ids=Object.keys(controls);if(!ids.includes(focusId))focusId=ids[0]??null;if(!focusId)return;const p=controls[focusId];const n=mk(overlay,'focus');n.addComponent(UITransform).setContentSize(W,H);focusRing=n.addComponent(Graphics);focusRing.strokeColor=col(C.gold);focusRing.lineWidth=3;focusRing.roundRect(p.x-W/2-p.w/2-3,H/2-p.y-p.h/2-3,p.w+6,p.h+6,12);focusRing.stroke()}
function moveFocus(step){const ids=Object.keys(controls);if(!ids.length)return;focusMode=true;const i=ids.indexOf(focusId);focusId=i<0?ids[step>0?0:ids.length-1]:ids[(i+step+ids.length)%ids.length];drawFocus()}
function confirmFocus(){focusMode=true;if(!focusId)drawFocus();controls[focusId]?.invoke()}
function backFocus(){const id={puzzle:'levels',levels:'title',settings:'back',controls:'back',exit:'exit-back',ending:'levels',loading:'cancel-level','load-error':'cancel-level'}[screen];if(id)controls[id]?.invoke()}
function pollMenu(){for(const a of menuInput.poll()){if(a==='previous')moveFocus(-1);else if(a==='next')moveFocus(1);else if(a==='confirm'){confirmFocus();break}else if(a==='back'){backFocus();break}}inputRAF=requestAnimationFrame(pollMenu)}

function pick(e){if(!e.isTrusted||screen!=='puzzle')return;const box=canvas.getBoundingClientRect(),x=(e.clientX-box.left)*canvas.width/box.width,y=canvas.height-(e.clientY-box.top)*canvas.height/box.height;if((e.clientX-box.left)/box.width*W>910)return;const ray=camera.screenPointToRay(x,y);if(!ray||!ray.d||Math.abs(ray.d.y)<1e-6)return;const at=(.56-ray.o.y)/ray.d.y;if(at<0)return;const wx=ray.o.x+ray.d.x*at,wz=ray.o.z+ray.d.z*at;const hit=pickList.map(p=>({...p,dist:(p.x-wx)**2+(p.z-wz)**2})).sort((a,b)=>a.dist-b.dist)[0];if(hit&&hit.dist<.45){select(hit.id)}}
canvas.addEventListener('pointerup',pick);
window.addEventListener('keydown',e=>{if(!e.isTrusted||e.repeat)return;if(e.code==='Escape'){e.preventDefault();backFocus();return}if(e.code==='Tab'||e.code==='ArrowUp'||e.code==='ArrowDown'){e.preventDefault();moveFocus(e.shiftKey||e.code==='ArrowUp'?-1:1);return}if(e.code==='Enter'){e.preventDefault();confirmFocus();return}if(screen!=='puzzle')return;if(e.code==='KeyR')controls.rotate?.invoke();if(e.code==='ArrowLeft')controls.minus?.invoke();if(e.code==='ArrowRight')controls.plus?.invoke()},{capture:true});
app.run(scene);render();inputRAF=requestAnimationFrame(pollMenu);
window.__sanctum={inspect:()=>({screen,levelIndex,level:level.id,state,completed:[...completed],selected,epoch,focusId,levelLoader:levelLoader.inspect(),inputBindings:menuInput.inspect(),controls:Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,{x:v.x,y:v.y,w:v.w,h:v.h}])),projected:pickList.map(p=>{const q=camera.worldToScreen(new Vec3(p.x,.56,p.z));return {id:p.id,x:q.x*W/canvas.width,y:H-q.y*H/canvas.height}}),notice,meshCount,tileRendererCount,tileLogicalCount,tileBatchCache:tileBatchCache.size,receiverFeedback:{active:receiverAnimations.size,starts:receiverStarts,retired:receiverRetired,loops:receiverLoops},quality:{shadowMap:scene.globals.shadows.shadowMapSize,shadowEnabled:sun.shadowEnabled,localLights:lightCount,ambient:scene.globals.ambient.skyIllum,key:sun.illuminance},meshCache:meshCache.size,materialCache:materialCache.size,cameraAngle:angle,levelPage,locale,saveError,audio:sound.inspect(),framebuffer:[canvas.width,canvas.height]})};
window.__ready=true;window.addEventListener('pagehide',()=>{cancelAnimationFrame(inputRAF);stopReceiverAnimations();menuInput.dispose();levelLoader.dispose();if(screen==='puzzle')persist();sound.dispose()},{once:true});
