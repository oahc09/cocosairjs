import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';import {createSaveSlots,unsupportedWindowsDirectoryFlush} from './save-slot.mjs';
const valid=(p,v)=>!!p&&Number.isInteger(p.points)&&p.points>=0&&(v===1||v===2&&typeof p.level==='number');
const migrate=(p,from,to)=>from===to?p:{...p,level:1};
const mk=t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'air-save-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root};
const store=(root,opt={})=>createSaveSlots(root,{validate:valid,migrate,...opt});
test('same slot preserves previous valid backup; corrupt primary fallback and replacement',t=>{
 const root=mk(t),s=store(root);s.save('slot1',{points:10,level:1});s.save('slot1',{points:20,level:2});
 assert.equal(s.load('slot1').payload.points,20);fs.writeFileSync(path.join(root,'slot1/current.json'),'corrupt');
 assert.equal(s.load('slot1').payload.points,10);assert.equal(s.load('slot1').recoveredFrom,'backup');
 s.save('slot1',{points:30,level:3});assert.equal(s.load('slot1').payload.points,30);
 fs.writeFileSync(path.join(root,'slot1/current.json'),'corrupt');assert.equal(s.load('slot1').payload.points,10);
});
test('old version migrates read-only and future/invalid payload does not overwrite',t=>{
 const root=mk(t);store(root,{version:1}).save('slot1',{points:10});
 assert.deepEqual(store(root).load('slot1').payload,{points:10,level:1});
 assert.equal(store(root,{version:1}).load('slot1').version,1);
 // Validate a known newer schema independently, then refuse downgrading.
 const any=(p,v)=>p&&Number.isInteger(v)&&Number.isInteger(p.points);
 createSaveSlots(root,{version:3,validate:any}).save('future',{points:2});
 const older=createSaveSlots(root,{version:2,validate:any});assert.throws(()=>older.save('future',{points:1}),/future/);
 assert.throws(()=>store(root).save('slot1',{points:-1,level:0}),/invalid/);
 assert.throws(()=>store(root).load('../private'),/invalid slot/);
 assert.throws(()=>store(root).load('con'),/invalid slot/);
});
test('injected ENOSPC before durable commit does not overwrite the last valid slot',t=>{
 const root=mk(t),base=store(root);base.save('slot1',{points:10,level:1});base.save('slot1',{points:20,level:2});
 for(const stage of ['before-stage','after-stage-fsync','after-backup-stage','after-backup-install']){
  const failed=store(root,{fault:s=>{if(s===stage)throw Object.assign(Error('injected disk full'),{code:'ENOSPC'})}});
  assert.throws(()=>failed.save('slot1',{points:30,level:3}),{code:'ENOSPC'});assert.equal(base.load('slot1').payload.points,20);
 }
});
test('actual SIGKILL during commit stages never loses last valid generation',t=>{
 const module=new URL('./save-slot.mjs',import.meta.url).href;
 for(const stage of ['after-stage-fsync','after-backup-stage','after-backup-install','after-current-rename','after-directory-fsync']){
  const root=mk(t),s=store(root);s.save('slot1',{points:10,level:1});s.save('slot1',{points:20,level:2});
  const childCode=`import {createSaveSlots} from ${JSON.stringify(module)};const validate=(p,v)=>!!p&&Number.isInteger(p.points)&&Number.isInteger(p.level);const s=createSaveSlots(${JSON.stringify(root)},{validate,fault:x=>{if(x===${JSON.stringify(stage)})process.kill(process.pid,'SIGKILL')}});s.save('slot1',{points:30,level:3});`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',childCode],{encoding:'utf8',timeout:15000});assert.equal(child.signal,'SIGKILL',stage+': '+child.stderr);
  const recovered=s.load('slot1');assert.ok([20,30].includes(recovered.payload.points),stage);
  if(['after-stage-fsync','after-backup-stage','after-backup-install'].includes(stage))assert.equal(recovered.payload.points,20);
  else assert.equal(recovered.payload.points,30);
  s.save('slot1',{points:40,level:4});assert.equal(s.load('slot1').payload.points,40);
 }
});

test('two invalid copies fail closed, future envelope is protected even with validator rejecting newer schema',t=>{
 const root=mk(t),s=store(root);s.save('slot1',{points:10,level:1});s.save('slot1',{points:20,level:2});
 const dir=path.join(root,'slot1');fs.writeFileSync(path.join(dir,'current.json'),'bad');fs.writeFileSync(path.join(dir,'backup.json'),'bad2');
 assert.throws(()=>s.load('slot1'),/no valid save/);assert.throws(()=>s.save('slot1',{points:30,level:3}),/no valid save/);
 assert.equal(fs.readFileSync(path.join(dir,'backup.json'),'utf8'),'bad2');
 const newer=createSaveSlots(root,{version:3,validate:()=>true});newer.save('future',{futureSchema:true});
 assert.throws(()=>s.load('future'),/future save version/);assert.throws(()=>s.save('future',{points:1,level:1}),/future save version/);
});

test('directory flush fallback is Windows-only and never hides real disk-full or I/O error',()=>{
 assert.equal(unsupportedWindowsDirectoryFlush('win32','EPERM'),true);
 assert.equal(unsupportedWindowsDirectoryFlush('linux','EPERM'),false);
 assert.equal(unsupportedWindowsDirectoryFlush('win32','ENOSPC'),false);
 assert.equal(unsupportedWindowsDirectoryFlush('win32','EIO'),false);
});
