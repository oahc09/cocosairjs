import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {prepareGameContent,installGameContent,delta} from './portable-pack.mjs';
const [,,oldArg,outArg]=process.argv;if(!oldArg||!outArg)throw Error('usage: node portable-pack-r5-c.test.mjs <verified R4 package> <new evidence directory>');
const source=path.resolve('examples/refraction-sanctum'),root=path.resolve(outArg),old=path.resolve(oldArg);
fs.mkdirSync(root,{recursive:true});
const pkg=path.join(root,'candidate'),p2=path.join(root,'repeat'),install=path.join(root,'installed'),prior=path.join(root,'prior-installed');
const original=JSON.parse(fs.readFileSync(path.join(old,'package-manifest.json')));
const manifest=prepareGameContent('refraction-sanctum',source,pkg),repeat=prepareGameContent('refraction-sanctum',source,p2);
assert.deepEqual(manifest,repeat);assert.equal(original.contentRevision,4);assert.equal(manifest.contentRevision,5);
const d=delta(original,manifest);assert.deepEqual(d.changedPacks,['code']);assert.deepEqual(d.unchangedPacks,['audio','engine','levels']);
assert.equal(manifest.assets.length,original.assets.length);
const game=manifest.assets.find(a=>a.path==='game.mjs');assert.ok(game.dependencies.includes('board-finish-mjs'));
const oldReceipt=installGameContent(old,prior),newReceipt=installGameContent(pkg,install);
const same=manifest.assets.filter(x=>x.pack!=='code');for(const a of same)assert.equal(a.sha256,original.assets.find(b=>b.path===a.path).sha256);
const rejected=[];for(const kind of ['missing-dependency','missing-module','bad-pack']){
 const dir=path.join(root,kind),dest=dir+'-install';fs.cpSync(pkg,dir,{recursive:true,errorOnExist:true,force:false});
 const file=path.join(dir,'package-manifest.json'),m=JSON.parse(fs.readFileSync(file));
 if(kind==='missing-dependency')m.assets.find(a=>a.path==='game.mjs').dependencies=m.assets.find(a=>a.path==='game.mjs').dependencies.filter(x=>x!=='board-finish-mjs');
 if(kind==='missing-module')m.assets=m.assets.filter(a=>a.path!=='board-finish.mjs');
 if(kind==='bad-pack'){const f=path.join(dir,m.packs.find(x=>x.name==='code').file),bytes=fs.readFileSync(f);bytes[10]^=1;fs.writeFileSync(f,bytes)}
 fs.writeFileSync(file,JSON.stringify(m));assert.throws(()=>installGameContent(dir,dest),e=>{rejected.push({kind,message:e.message});return true});assert.equal(fs.existsSync(dest),false);
}
const report={scope:'C only revision5; retained rev4 support, no Windows/Steam/rights clearance',originalAssets:original.assets.length,candidateAssets:manifest.assets.length,oldReceipt,newReceipt,delta:d,rejected};
fs.writeFileSync(path.join(root,'receipt.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
