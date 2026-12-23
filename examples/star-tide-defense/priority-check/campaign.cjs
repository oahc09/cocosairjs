const fs=require('node:fs'),assert=require('node:assert/strict'),{StarTideDefense}=require('./star-tide-defense.js');
const run=new StarTideDefense(20261223,'navigator','lunar-basin');let calls=0,choices=0;const checks=[];
for(let i=0;i<42000;i++){
  let s=run.snapshot();if(s.phase==='victory'||s.phase==='defeat')break;
  if(s.phase==='upgrade'){const rank=c=>c.kind==='weapon'?(c.id==='halo-nova'?100:c.id==='gravity-pulse'?95:c.id==='starlance'?90:60)+(c.level*2):({regen:90,damage:80,armor:75,magnet:70,area:65,cooldown:60,maxHp:55}[c.id]||35);const best=s.choices.map((c,i)=>({i,score:rank(c)})).sort((a,b)=>b.score-a.score||a.i-b.i)[0].i;run.choose(best);choices++;continue;}
  // Follow a large elliptical path and steer toward nearby crystals, avoiding closest enemy.
  const p=s.player,e=s.enemies.filter(x=>x.active).sort((a,b)=>(a.x-p.x)**2+(a.y-p.y)**2-((b.x-p.x)**2+(b.y-p.y)**2))[0];
  const ringX=Math.cos(s.tick/180)*600,ringY=Math.sin(s.tick/180)*470;let vx=ringX-p.x,vy=ringY-p.y;const d=Math.hypot(vx,vy);if(d>0){vx/=d;vy/=d;}
  const near=s.drops.filter(x=>x.active&&((x.x-p.x)**2+(x.y-p.y)**2)<(180**2)).sort((a,b)=>(a.x-p.x)**2+(a.y-p.y)**2-((b.x-p.x)**2+(b.y-p.y)**2))[0];
  if(near){const x=near.x-p.x,y=near.y-p.y,d=Math.hypot(x,y);if(d>0){vx+=x/d*.6;vy+=y/d*.6;}}
  let dash=false;if(e){const x=p.x-e.x,y=p.y-e.y,d=Math.hypot(x,y);if(d<100&&d>0){vx+=x/d*1.5;vy+=y/d*1.5;dash=true;}}
  const l=Math.max(1,Math.hypot(vx,vy));run.step({x:vx/l,y:vy/l,dash});calls++;
  if(calls%1800===0){s=run.snapshot();const r={minute:calls/1800,hp:s.player.hp,kills:s.kills,level:s.player.level,alive:s.enemies.filter(e=>e.active).length,spawned:s.spawnedBosses,defeated:s.defeatedBosses};checks.push(r);console.log(JSON.stringify(r));}
}
const s=run.snapshot();assert.ok(s.player.hp>=0&&s.player.hp<=s.player.maxHp);const result={phase:s.phase,tick:s.tick,minutes:s.tick/1800,kills:s.kills,level:s.player.level,bosses:s.defeatedBosses,choices,checks};console.log('RULE RESULT',JSON.stringify(result));fs.writeFileSync('campaign.json',JSON.stringify(result,null,2));
