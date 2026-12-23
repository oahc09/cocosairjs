const assert=require('node:assert/strict'),{StarTideDefense,TideGrid}=require('./star-tide-defense.js'),c=require('./star-tide-content.js');
assert.equal(c.TIDE_WEAPONS.length,12);assert.equal(new Set(c.TIDE_WEAPONS.map(x=>x.mode)).size,12);assert.equal(c.TIDE_PASSIVES.length,12);assert.equal(c.TIDE_ROLES.length,3);assert.equal(c.TIDE_ENEMIES.length,10);assert.equal(c.TIDE_BOSSES.length,3);assert.equal(c.TIDE_MAPS.length,2);
for(const list of [c.TIDE_WEAPONS,c.TIDE_ROLES,c.TIDE_ENEMIES,c.TIDE_BOSSES,c.TIDE_MAPS])assert.equal(new Set(list.map(x=>x.id)).size,list.length);
const a=new StarTideDefense(123,'navigator','lunar-basin'),b=new StarTideDefense(123,'navigator','lunar-basin');
assert.throws(()=>a.step({x:NaN,y:0}));assert.throws(()=>a.choose(0));
let upgrades=0,freezes=0;
for(let i=0;i<3600;i++){
 const s=a.snapshot(),t=b.snapshot();assert.deepEqual(s,t);
 if(s.phase==='upgrade'){assert.throws(()=>a.choose(9));a.step({x:1,y:0});b.step({x:1,y:0});assert.deepEqual(a.snapshot(),s);freezes++;a.choose(0);b.choose(0);upgrades++;}
 else if(s.phase==='playing'){const input={x:Math.cos(i/100),y:Math.sin(i/100),dash:i%181===0};a.step(input);b.step(input);}
 else break;
}
const s=a.snapshot();
assert.ok(s.tick>0);assert.ok(s.enemies.some(e=>e.active)||s.kills>0);assert.ok(s.kills>0,'real enemy kills');assert.ok(s.shots.length>0,'real projectile pool');assert.deepEqual(s,b.snapshot());assert.equal(upgrades,freezes);assert.ok(s.player.hp>=0&&s.player.hp<=s.player.maxHp);
const enemies=Array.from({length:500},(_,i)=>({active:true,serial:i,x:(i%25)*20-250,y:Math.floor(i/25)*20-200}));
const grid=new TideGrid();grid.rebuild(enemies);
for(let i=0;i<100;i++){const x=Math.sin(i)*240,y=Math.cos(i)*180,r=10+i;const brute=enemies.filter(e=>(e.x-x)**2+(e.y-y)**2<=r*r).sort((a,b)=>((a.x-x)**2+(a.y-y)**2)-((b.x-x)**2+(b.y-y)**2)||a.serial-b.serial).map(x=>x.serial);assert.deepEqual(grid.query(x,y,r).map(x=>x.serial),brute);}
console.log(JSON.stringify({catalog:'12 unique weapon modes, 12 passives, 3 roles, 10 enemies, 3 bosses, 2 maps',deterministicTicks:s.tick,kills:s.kills,upgrades,phase:s.phase,gridQueries:100,gridEnemies:500}));
