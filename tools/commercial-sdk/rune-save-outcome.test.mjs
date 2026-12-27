import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createSaveSlots} from './game-host/save-slot.mjs';
import {createCampaignStore,commitCampaignCommand} from '../../examples/rune-expedition/campaign-store.mjs';

// Use real Rune commands. Apply the same extension-only rewrite as prepare-rune-host
// to the checked-in game rules to load them in Node's ESM environment.
const rules=new URL('../../examples/rune-expedition/rules/',import.meta.url);
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'rune-outcome-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'package.json'),'{"type":"module"}');
 for(const file of ['board-state.js','card-battle.js','rune-expedition-content.js','rune-expedition-run.js']){
  const js=fs.readFileSync(new URL(file,rules),'utf8');
  fs.writeFileSync(path.join(root,file),js.replace(/(from ['"]\.\/[A-Za-z0-9_-]+)(['"])/g,'$1.js$2'));
 }
 const {createRuneCampaign}=await import(pathToFileURL(path.join(root,'rune-expedition-run.js')));
 const f={fault:null,loseReply:false,loadFails:false,saves:0,loads:0,suspended:false};
 f.slots=createSaveSlots(root,{version:1,validate:p=>!!createRuneCampaign(p.seed,p.archetype,p),fault:stage=>{if(stage===f.fault)throw Error(stage)}});
 // Same public load/save response contract as the Electron IPC handler. No Electron
 // renderer, Windows filesystem, Steam Cloud or power-loss acceptance is asserted.
 f.bridge={
  load:async()=>{f.loads++;return f.loadFails?{ok:false,error:'storage-error'}:{ok:true,value:f.slots.load('slot1')}},
  save:async p=>{f.saves++;let value;try{value=f.slots.save('slot1',p)}catch{return {ok:false,error:'storage-error'}}
   if(f.loseReply)throw Error('reply lost');return {ok:true,value}}
 };
 f.open=()=>createCampaignStore({storage:null,bridge:f.bridge});
 f.store=await f.open();f.run=createRuneCampaign(11,'warden');await f.store.write(f.run.save());
 f.base=f.run.save();
 f.route=()=>commitCampaignCommand({run:f.run,cmd:{kind:'route',revision:f.base.state.revision,node:f.run.map().entry},store:f.store,
  restore:p=>{f.run=createRuneCampaign(p.seed,p.archetype,p)},suspend:()=>{f.suspended=true;f.run=null}});
 return f;
}
for(const kind of ['normal','after-stage-fsync','after-current-rename','reply-loss']){
 test('actual campaign route and on-disk game-host slot: '+kind,async t=>{
  const f=await fixture(t);f.fault=kind;f.loseReply=kind==='reply-loss';
  if(kind==='after-stage-fsync')await assert.rejects(f.route(),/action rolled back/);
  else await f.route();
  const expected=kind==='after-stage-fsync'?0:1;
  assert.equal(f.saves,2,'no blind retry');assert.equal(f.loads,kind==='normal'?1:2);
  const slot=f.slots.load('slot1');assert.equal(slot.revision,expected+1);
  assert.equal(slot.payload.state.revision,expected);assert.equal(slot.payload.state.phase,expected?'battle':'route');
  assert.deepEqual(f.run.save(),slot.payload);assert.deepEqual(f.store.read(),slot.payload);
  assert.deepEqual((await f.open()).read(),slot.payload);assert.equal(f.suspended,false);
  if(kind==='after-current-rename'||kind==='reply-loss')assert.equal(f.store.inspect().receipt.reconciled,true);
 });
}
test('reload also fails: suspend writes until fresh authoritative session',async t=>{
 const f=await fixture(t);f.loseReply=true;f.loadFails=true;
 await assert.rejects(f.route(),e=>e.saveOutcome==='unknown'&&!/rolled back/.test(e.message));
 assert.equal(f.suspended,true);assert.equal(f.run,null);assert.throws(()=>f.store.read(),/outcome unknown/);
 await assert.rejects(f.store.write(f.base),/outcome unknown/);assert.equal(f.saves,2);
 const slot=f.slots.load('slot1');assert.equal(slot.revision,2);assert.equal(slot.payload.state.phase,'battle');
 f.loadFails=false;assert.deepEqual((await f.open()).read(),slot.payload);
});
test('unrelated authoritative revision must not confirm the candidate',async t=>{
 const f=await fixture(t);f.bridge.save=async()=>{f.slots.save('slot1',f.base);return {ok:false,error:'storage-error'}};
 await assert.rejects(f.route(),e=>e.saveOutcome==='unknown');assert.equal(f.suspended,true);
 assert.deepEqual((await f.open()).read(),f.base);
});
