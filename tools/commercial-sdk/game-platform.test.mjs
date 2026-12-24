import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createSaveSlots} from './save-slot.mjs';import {createWebSaveSlots} from './web-save.mjs';
import {createHostDispatcher,createGamePort,validProgress,migrateProgress,earnPoints} from './game-platform.mjs';
const auth={origin:'app://game',id:'trusted-window'};
const mk=t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'air-host-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;};
const node=root=>createSaveSlots(root,{validate:validProgress,migrate:migrateProgress});
const wrap=adapter=>createHostDispatcher({adapter,allowedOrigin:auth.origin,allowedSender:auth.id,validatePayload:validProgress});
test('bound transport rejects arbitrary operations, fields, slot paths and claimed origin',async t=>{
 const d=wrap(node(mk(t)));
 for(const m of [{op:'exec',slot:'slot1',payload:'noop'},{op:'save',slot:'../private',payload:{points:0,level:1}},{op:'save',slot:'slot1',payload:{points:0,level:1},path:'other'},{op:'load',slot:'unlisted'},{op:'save',slot:'slot1',payload:{points:-2,level:1}}])assert.deepEqual(await d(m,auth),{ok:false,error:'invalid'});
 assert.deepEqual(await d({op:'load',slot:'slot1'}, {origin:auth.origin,id:'other'}),{ok:false,error:'denied'});
 assert.deepEqual(await d({op:'load',slot:'slot1'}, {origin:'https://else.invalid',id:auth.id}),{ok:false,error:'denied'});
});
test('same business script uses both host and Web save contracts and recovers corruption',async t=>{
 const storage=new Map(),mem={getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>storage.set(k,v)};
 const a=wrap(node(mk(t))),b=wrap(createWebSaveSlots(mem,{validate:validProgress,migrate:migrateProgress}));
 const ports=[createGamePort(m=>a(m,auth)),createGamePort(m=>b(m,auth))];
 for(const reward of [42,60,11]){const results=await Promise.all(ports.map(p=>earnPoints(p,reward)));assert.deepEqual(results[0],results[1]);}
 const x=await ports[0].load('slot1'),y=await ports[1].load('slot1');assert.deepEqual(x.payload,y.payload);assert.equal(x.revision,3);assert.equal(y.revision,3);
 storage.set('air-commercial-v1:slot1:current','bad');assert.equal((await ports[1].load('slot1')).payload.points,102);
 const quota={...mem,setItem(k,v){if(k.endsWith(':current'))throw new Error('quota');mem.setItem(k,v)}};
 const failure=wrap(createWebSaveSlots(quota,{validate:validProgress,migrate:migrateProgress}));
 await assert.rejects(()=>earnPoints(createGamePort(m=>failure(m,auth)),1),/storage-error/);
 assert.equal((await ports[1].load('slot1')).payload.points,102);
});
