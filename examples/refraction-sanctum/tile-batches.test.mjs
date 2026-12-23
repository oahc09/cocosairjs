import assert from 'node:assert/strict';
import test from 'node:test';
import {chamferedBoardBox,buildTileBatches} from './board-finish.mjs';
import {REFRACTION_LEVELS} from './rules/refraction-sanctum.js';
const base=chamferedBoardBox(),count=base.positions.length/3;
const scale=[.94,.25,.94];
test('every authored level and chunk mode covers every exact tile and triangle once',()=>{
 for(const l of REFRACTION_LEVELS)for(const chunk of [3,5,10]){
  const batches=buildTileBatches(l.width,l.height,chunk),cells=new Set();
  for(const b of batches){assert.ok(b.positions.length/3<=65535);assert.equal(b.normals.length,b.positions.length);assert.equal(b.uvs.length,b.positions.length/3*2);assert.equal(b.indices.length,b.cells.length*base.indices.length);
   for(let j=0;j<b.cells.length;j++){
    const {x,y}=b.cells[j],key=x+','+y;assert.ok(!cells.has(key));cells.add(key);assert.equal(b.parity,(x+y)%2);
    const origin=[x-(l.width-1)/2,-.13,y-(l.height-1)/2];
    for(let i=0;i<count;i++)for(let a=0;a<3;a++){const actual=b.positions[(j*count+i)*3+a],expected=base.positions[i*3+a]*scale[a]+origin[a];assert.ok(Math.abs(actual-expected)<2e-6);const bn=b.normals[(j*count+i)*3+a],en=base.normals[i*3+a]/scale[a];assert.ok(Math.abs(bn-en)<2e-6)}
    for(let i=0;i<base.indices.length;i++)assert.equal(b.indices[j*base.indices.length+i],base.indices[i]+j*count);
   }
  }assert.equal(cells.size,l.width*l.height);
 }
});
test('positive bounded dimensions and 16bit-safe repeated indices at large chunk split',()=>{
 for(const args of [[0,9,3],[10,-1,3],[10,9,0],[257,9,3],[1.5,9,3]])assert.throws(()=>buildTileBatches(...args));
 const a=buildTileBatches(33,33,33),cells=a.flatMap(b=>b.cells);assert.equal(cells.length,1089);assert.equal(new Set(cells.map(v=>v.x+','+v.y)).size,1089);
 for(const b of a){assert.ok(b.positions.length/3<=65535);for(const i of b.indices)assert.ok(i<65535)}
});
