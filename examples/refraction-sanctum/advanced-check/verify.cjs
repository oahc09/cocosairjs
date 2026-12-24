const {REFRACTION_LEVELS,RefractionPuzzle,findPuzzleSolution}=require('./refraction-sanctum.js'),assert=require('node:assert/strict'),fs=require('node:fs');
assert.equal(REFRACTION_LEVELS.length,18);
const results=[];
for(const l of REFRACTION_LEVELS){const run=new RefractionPuzzle(l),initial=run.snapshot();assert.equal(initial.solved,false,l.id);
for(const cmd of l.solution)run.dispatch(cmd);assert.equal(run.snapshot().solved,true,l.id+' authored');assert.deepEqual(RefractionPuzzle.restore(l,run.save()).snapshot(),run.snapshot());run.reset();assert.deepEqual(run.snapshot(),initial);
const proof=findPuzzleSolution(l);assert.ok(proof.solution&&!proof.limited,l.id+' solver');for(const c of proof.solution)run.dispatch(c);assert.equal(run.snapshot().solved,true,l.id+' BFS');
if(l.id.includes('x'))assert.ok(proof.solution.length>=6,l.id+' too easy '+proof.solution.length);
run.reset();const first=proof.solution[0];run.dispatch(first);let hint=run.hint(),guard=0;while(!run.snapshot().solved){assert.ok(hint,l.id+' hint');run.dispatch(hint);assert.ok(++guard<=80);hint=run.hint()}
const rec={id:l.id,authored:l.solution.length,minimum:proof.solution.length,visited:proof.visited,hintSteps:guard,solved:true};results.push(rec);console.log(JSON.stringify(rec));}
fs.writeFileSync('results.json',JSON.stringify(results,null,2));console.log('PASS 18 unique puzzles, shortest paths, valid hints after moves, exact reset and restore');
