import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {digest} from './local-resource-contract.mjs';
const [, ,outArg,bundleArg,wasmArg,starterArg,r11Arg]=process.argv;
if(!outArg||!bundleArg||!wasmArg||!starterArg)throw Error('usage: prepare-electron-fixture <new-output-dir> <installed-sdk-bundle> <packaged-draco-wasm> <starter-main>');
const here=path.dirname(fileURLToPath(import.meta.url)),out=path.resolve(outArg);
fs.mkdirSync(out);const res=path.join(out,'resources');
fs.mkdirSync(path.join(res,'src'),{recursive:true});fs.mkdirSync(path.join(res,'wasm'));fs.mkdirSync(path.join(res,'node_modules/cocosair/build/npm'),{recursive:true});
const copy=(source,dest)=>fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
for(const f of ['main.mjs','preload.cjs','package.json','windows-gpu-evidence.mjs'])copy(path.join(here,'electron-fixture',f),path.join(out,f));
for(const f of ['local-resource-contract.mjs','game-platform.mjs','save-slot.mjs'])copy(path.join(here,f),path.join(out,f));
for(const f of ['index.html','worker.mjs','rogue.html'])copy(path.join(here,'electron-fixture',f),path.join(res,f));
copy(path.join(here,'game-platform.mjs'),path.join(res,'game-platform.mjs'));copy(path.join(here,'fixtures','witness.mjs'),path.join(res,'witness.mjs'));
copy(path.resolve(bundleArg),path.join(res,'node_modules/cocosair/build/npm/cocosair.module.js'));copy(path.resolve(wasmArg),path.join(res,'wasm/draco_decoder.wasm'));copy(path.resolve(starterArg),path.join(res,'src/main.mjs'));
const ids=['game-platform.mjs','index.html','node_modules/cocosair/build/npm/cocosair.module.js','rogue.html','src/main.mjs','wasm/draco_decoder.wasm','witness.mjs','worker.mjs'];
if(r11Arg){
 const root=path.dirname(path.dirname(path.dirname(path.resolve(bundleArg))));
 const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 if(pkg.name!=='cocosair.js'||path.resolve(root,pkg.exports?.['.']?.import||'')!==path.resolve(bundleArg))throw Error('R11 bundle must be the installed package main export');
 fs.mkdirSync(path.join(res,'r11-assets'));
 const files=['quad-pattern.png','level.json','invalid.png','game-manifest.json'];
 for(const name of files){copy(path.join(path.resolve(r11Arg),name),path.join(res,'r11-assets',name));ids.push('r11-assets/'+name);}
 copy(path.join(here,'fixtures','r11-asset-witness.mjs'),path.join(res,'r11-asset-witness.mjs'));ids.push('r11-asset-witness.mjs');
}
const manifest=ids.map(id=>{const data=fs.readFileSync(path.join(res,id));return{id,size:data.length,sha256:digest(data)}});
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
console.log(JSON.stringify({scope:'prepared Electron host fixture; no OS/Steam acceptance',assets:manifest},null,2));
