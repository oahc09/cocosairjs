import {Color} from './node_modules/cocosair/build/npm/cocosair.module.js';
import {TIDE_MAPS,TIDE_ENEMIES,TIDE_BOSSES} from './rules/star-tide-content.js';
const W=1280,H=720;
const colors=new Map(),color=h=>{if(!colors.has(h))colors.set(h,new Color(...[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),255));return colors.get(h)};
const palette=['#f594a9','#d9a3f9','#fbc17c','#ff8c6d','#94afd9','#a0e0b2','#bad7f4','#fa98b2','#b0b5fa','#eaaa96'];
const particleColors=['#45e1ee','#ffca75','#ffb5ea','#b3e6ff','#ff6f89'];
const visible=(x,y,r=0)=>Math.abs(x)<W/2+r&&Math.abs(y)<H/2-80+r;
function polygon(g,x,y,r,n,a=0){for(let i=0;i<n;i++){const t=a+i*2*Math.PI/n,vx=x+Math.cos(t)*r,vy=y+Math.sin(t)*r;i===0?g.moveTo(vx,vy):g.lineTo(vx,vy)}g.close()}
function diamond(g,x,y,rx,ry){g.moveTo(x,y+ry);g.lineTo(x-rx,y);g.lineTo(x,y-ry);g.lineTo(x+rx,y);g.close()}
/** Same native Graphics renderer invoked by live game and explicit stress fixture. Quality changes shape detail, never hides entities. */
export function drawTideWorld(g,state,input={x:0,y:0},frame=0,drag=null,quality='high'){
 const p=state.player;g.clear();const counts={enemies:0,shots:0,sparks:0,drops:0};
 const offX=p.x,offY=p.y,proj=(x,y)=>[x-offX,offY-y];const low=quality==='low';
 g.strokeColor=color('#163049');g.lineWidth=1;
 for(let x=Math.floor((offX-W/2)/80)*80;x<offX+W/2;x+=80){g.moveTo(x-offX,-H/2+80);g.lineTo(x-offX,H/2-76)}
 for(let y=Math.floor((offY-H/2)/80)*80;y<offY+H/2;y+=80){g.moveTo(-W/2,offY-y);g.lineTo(W/2,offY-y)}g.stroke();
 const m=TIDE_MAPS.find(m=>m.id===state.map);g.strokeColor=color('#32758d');g.lineWidth=3;g.rect(-m.halfWidth-offX,offY-m.halfHeight,m.halfWidth*2,m.halfHeight*2);g.stroke();
 g.fillColor=color('#ffca75');for(const d of state.drops)if(d.active){const [x,y]=proj(d.x,d.y);if(!visible(x,y,8))continue;counts.drops++;diamond(g,x,y,4,6)}if(counts.drops)g.fill();
 for(let k=0;k<TIDE_ENEMIES.length;k++){const d=TIDE_ENEMIES[k],active=[];
  g.fillColor=color('#101d36');
  for(const e of state.enemies)if(e.active&&!e.boss&&e.kind===k){const [x,y]=proj(e.x,e.y);if(!visible(x,y,d.radius))continue;counts.enemies++;active.push([x,y]);polygon(g,x,y,d.radius+2,k%3===0?5:6,.4)}if(!active.length)continue;g.fill();
  g.fillColor=color(palette[k]);for(const [x,y] of active){if(k%4===0)diamond(g,x,y,d.radius*.66,d.radius*.84);else polygon(g,x,y,d.radius*.78,k%4===1?3:k%4===2?4:6,.45)}g.fill();
  if(!low){g.fillColor=color('#d8efff');for(const [x,y] of active)g.rect(x-1.7,y-1.7,3.4,3.4);g.fill()}
 }
 for(const e of state.enemies)if(e.active&&e.boss){const d=TIDE_BOSSES[e.kind],[x,y]=proj(e.x,e.y);if(!visible(x,y,d.radius))continue;counts.enemies++;g.fillColor=color('#923b79');polygon(g,x,y,d.radius,8,.2);g.fill();g.strokeColor=color('#ee74b3');g.lineWidth=4;g.circle(x,y,d.radius+7);g.stroke();g.fillColor=color('#ff6f89');g.rect(x-d.radius,y+d.radius+12,d.radius*2*e.hp/e.maxHp,6);g.fill()}
 g.fillColor=color('#45e1ee');for(const q of state.shots)if(q.active){const [x,y]=proj(q.x,q.y);if(!visible(x,y,12))continue;counts.shots++;diamond(g,x,y,q.mode==='trap'?7:4,q.mode==='trap'?7:2.8)}if(counts.shots)g.fill();
 if(!low&&counts.shots){g.strokeColor=color('#2a637e');g.lineWidth=1.5;for(const q of state.shots)if(q.active){const [x,y]=proj(q.x,q.y);if(!visible(x,y,12))continue;g.moveTo(x,y);g.lineTo(x-q.vx*.8,y+q.vy*.8)}g.stroke()}
 for(let k=0;k<5;k++){let drawn=0;g.fillColor=color(particleColors[k]);for(const a of state.sparks)if(a.active&&a.kind===k){const [x,y]=proj(a.x,a.y);if(!visible(x,y,4))continue;counts.sparks++;drawn++;const r=Math.max(1,Math.min(4,a.ttl*.18));g.rect(x-r,y-r,r*2,r*2)}if(drawn)g.fill()}
 const a=Math.atan2(-input.y,input.x||.0001),r=p.dashTicks?24:17;
 g.fillColor=color(p.invulnerable&&frame%4<2?'#edf9ff':'#45e1ee');g.moveTo(Math.cos(a)*r,Math.sin(a)*r);g.lineTo(Math.cos(a+2.45)*r,Math.sin(a+2.45)*r);g.lineTo(0,0);g.lineTo(Math.cos(a-2.45)*r,Math.sin(a-2.45)*r);g.close();g.fill();
 g.strokeColor=color(p.dashTicks?'#ffca75':'#2cacc4');g.lineWidth=2;g.circle(0,0,r+8);g.stroke();
 if(drag){const x=drag.x-W/2,y=H/2-drag.y;g.strokeColor=color('#2b5571');g.lineWidth=2;g.circle(x,y,45);g.stroke();g.fillColor=color('#45e1ee');g.circle(x+input.x*28,y-input.y*28,10);g.fill()}
 return counts;
}
