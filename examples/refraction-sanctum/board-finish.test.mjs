import test from 'node:test';
import assert from 'node:assert/strict';
import {chamferedBoardBox,chooseOpticalLights} from './board-finish.mjs';
import {REFRACTION_LEVELS,RefractionPuzzle} from './rules/refraction-sanctum.js';
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
test('one convex closed unit chamfer mesh, valid nondegenerate outward triangles',()=>{
 const g=chamferedBoardBox();const vs=g.positions.length/3;
 assert.equal(g.normals.length,g.positions.length);assert.equal(g.uvs.length,2*vs);
 assert.equal(g.indices.length/3,60);assert.ok(g.positions.every(x=>Number.isFinite(x)&&Math.abs(x)<=.5));
 const v=i=>g.positions.slice(i*3,i*3+3),n=i=>g.normals.slice(i*3,i*3+3);
 const edge=new Map(),key=i=>v(i).join(',');
 for(let i=0;i<g.indices.length;i+=3){const [a,b,c]=g.indices.slice(i,i+3);assert.ok([a,b,c].every(j=>Number.isInteger(j)&&j>=0&&j<vs));
  const normal=cross(sub(v(b),v(a)),sub(v(c),v(a)));assert.ok(dot(normal,n(a))>0);assert.ok(Math.abs(Math.hypot(...n(a))-1)<1e-10);assert.ok(dot(n(a),v(a))>0);assert.deepEqual(n(a),n(b));assert.deepEqual(n(a),n(c));
  for(const [x,y] of [[a,b],[b,c],[c,a]]){const k=[key(x),key(y)].sort().join('|');edge.set(k,(edge.get(k)||0)+1)}
 }
 assert.ok([...edge.values()].every(x=>x===2));for(let axis=0;axis<3;axis++){const values=g.positions.filter((_,i)=>i%3===axis);assert.equal(Math.min(...values),-.5);assert.equal(Math.max(...values),.5)}
});
test('all 18 real levels: bounded deterministic local lights track actual received masks and never change rules',()=>{
 for(const l of REFRACTION_LEVELS){const game=new RefractionPuzzle(l);for(const state of [game.snapshot(),...l.solution.map(cmd=>game.dispatch(cmd))]){const original=JSON.stringify(state);const a=chooseOpticalLights(l,state);assert.ok(a.length<=4);assert.deepEqual(a,chooseOpticalLights(l,state));for(const x of a){assert.ok(x.kind==='source'?l.sources.includes(x.at):l.receivers.includes(x.at)&&((state.received[x.at.id]||0)&x.at.mask)===x.at.mask)}assert.equal(JSON.stringify(state),original)}}
});
