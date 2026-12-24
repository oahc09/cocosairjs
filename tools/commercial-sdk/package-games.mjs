// Offline, internal-only content preparation. A successful directory contains three
// complete packages, independently mounted installs, and a receipt. No network.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareGameContent,installGameContent} from './game-content/portable-pack.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const arg=process.argv[2];if(!arg)throw Error('Usage: npm run commercial:pack -- <new output directory>');
const out=path.resolve(arg);
if(fs.existsSync(out))throw Error('Output must not already exist');
const parent=fs.realpathSync(path.dirname(out)),stage=fs.mkdtempSync(path.join(parent,'.commercial-pack-'));
const records=[];
try{
 for(const name of ['rune-expedition','star-tide-defense','refraction-sanctum']){
   const packageDir=path.join(stage,name);
   const m=prepareGameContent(name,path.join(root,'examples',name),packageDir);
   const installed=installGameContent(packageDir,path.join(stage,name+'-installed'));
   records.push({name,revision:m.contentRevision,assets:m.assets.length,installed,packs:m.packs.map(({name,sha256,bytes})=>({name,sha256,bytes}))});
 }
 fs.writeFileSync(path.join(stage,'receipt.json'),JSON.stringify({scope:'internal offline CocosAirJS content candidate only; not Windows/Steam or rights clearance',games:records},null,2));
 fs.renameSync(stage,out);
 console.log('COMMERCIAL CONTENT PREPARED',records.map(r=>r.name+':'+r.assets).join(' '));
}catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e}
