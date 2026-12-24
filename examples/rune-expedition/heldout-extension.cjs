const fs=require('node:fs'),assert=require('node:assert/strict');
const {createRuneCampaign}=require('./oracle/rune-expedition-run.js'),{policy}=require('./policy.cjs');
// Frozen before observing results. Different seeds from the original 12x3 tuned cohort.
// The policy is the same deterministic heuristic, so this is not human balance evidence.
const seeds=Array.from({length:14},(_,i)=>1021+i),roles=['assault','warden','alchemist'],results=[];
for(const role of roles)for(const seed of seeds){const run=createRuneCampaign(seed,role);let steps=0;while(!['victory','defeat'].includes(run.snapshot().phase)){run.dispatch(policy(run,role));assert.ok(++steps<1000)}const s=run.snapshot();assert.deepEqual(createRuneCampaign(seed,role,run.save()).save(),run.save());results.push({seed,role,phase:s.phase,hp:s.hero.hp,maxHp:s.hero.maxHp,bosses:s.bosses.length,sites:s.completed.length,actions:steps,terminal:s.current});}
const summary=Object.fromEntries(roles.map(role=>{const games=results.filter(r=>r.role===role);return [role,{games:games.length,wins:games.filter(r=>r.phase==='victory').length,lossByBossCount:[0,1,2].map(n=>games.filter(r=>r.phase==='defeat'&&r.bosses===n).length),averageActions:Math.round(games.reduce((n,r)=>n+r.actions,0)/games.length)}]}));
fs.writeFileSync('evidence/heldout-extension.json',JSON.stringify({scope:'engine-free deterministic policy, no human play',seeds,roles,summary,results},null,2));console.log(JSON.stringify(summary));
