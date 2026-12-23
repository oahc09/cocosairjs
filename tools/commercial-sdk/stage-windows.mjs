// Cross-package an internal test witness only. No Steam account, AppID or upload.
import fs from 'node:fs';import path from 'node:path';import {digest} from './local-resource-contract.mjs';
const [,,runtimeArg,appArg,sdkPkgArg,outArg]=process.argv;
if(!runtimeArg||!appArg||!sdkPkgArg||!outArg)throw Error('usage: stage-windows <verified-extracted-electron-win32-x64> <prepared-app-dir> <installed-sdk-package-dir> <new-output-dir>');
const runtime=fs.realpathSync(runtimeArg),app=fs.realpathSync(appArg),sdk=fs.realpathSync(sdkPkgArg),out=path.resolve(outArg),content=path.join(out,'content');
function peX64(file){
 const b=fs.readFileSync(file);if(b.length<64||b.toString('ascii',0,2)!=='MZ')return false;
 const at=b.readUInt32LE(0x3c);return at+26<=b.length&&b.toString('ascii',at,at+4)==='PE\0\0'&&b.readUInt16LE(at+4)===0x8664&&b.readUInt16LE(at+24)===0x20b;
}
if(!peX64(path.join(runtime,'electron.exe')))throw Error('expected PE32+ x64 electron');
for(const f of ['LICENSE','LICENSES.chromium.html','icudtl.dat','resources.pak','ffmpeg.dll','d3dcompiler_47.dll','locales'])if(!fs.existsSync(path.join(runtime,f)))throw Error('incomplete runtime: '+f);
for(const f of ['main.mjs','preload.cjs','package.json','manifest.json'])if(!fs.existsSync(path.join(app,f)))throw Error('incomplete host fixture');
fs.mkdirSync(out);fs.mkdirSync(content);
function copyTree(from,to,exclude=new Set()){
 const st=fs.lstatSync(from);if(st.isSymbolicLink())throw Error('symlink in package');
 if(st.isDirectory()){fs.mkdirSync(to,{recursive:true});for(const name of fs.readdirSync(from)){const src=path.join(from,name);if(exclude.has(src))continue;copyTree(src,path.join(to,name),exclude)}}else if(st.isFile())fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);else throw Error('invalid package path');
}
for(const name of fs.readdirSync(runtime)){
 const src=path.join(runtime,name),dest=path.join(content,name==='electron.exe'?'CocosAirJSHostWitness.exe':name);
 copyTree(src,dest,new Set([path.join(runtime,'resources/default_app.asar')]));
}
const appOut=path.join(content,'resources/app');copyTree(app,appOut);
const licenses=path.join(appOut,'sdk-licenses');fs.mkdirSync(licenses);
copyTree(path.join(sdk,'LICENSE'),path.join(licenses,'LICENSE'));
if(fs.existsSync(path.join(sdk,'licenses')))copyTree(path.join(sdk,'licenses'),path.join(licenses,'licenses'));
for(const f of ['THIRD_PARTY_LICENSES.md','license-decisions.json'])if(fs.existsSync(path.join(sdk,'docs',f)))copyTree(path.join(sdk,'docs',f),path.join(licenses,f));
const readme="CocosAirJS Commercial SDK Windows x64 internal test witness.\r\nThis is a cross-staged package, not validated on Windows and not a game release.\r\nLaunch CocosAirJSHostWitness.exe with no args (first launch writes test slot; subsequent launch restores it).\r\nEvidence is written within the app-specific userData/host-witness directory. Hardware GPU is required on Windows; software fallback fails.\r\nDo not distribute or upload to Steam until Windows and license gates are accepted.\r\n";
fs.writeFileSync(path.join(content,'README-WITNESS.txt'),readme,{flag:'wx'});
const manifest=[];function enumerate(d){
 for(const name of fs.readdirSync(d).sort()){const f=path.join(d,name),st=fs.lstatSync(f);if(st.isSymbolicLink())throw Error('staged symlink');
  if(st.isDirectory())enumerate(f);else if(st.isFile()){
   const rel=path.relative(content,f).split(path.sep).join('/');if(rel.startsWith('../')||path.isAbsolute(rel))throw Error('escaped content');
   manifest.push({path:rel,size:st.size,sha256:digest(fs.readFileSync(f))});
  }else throw Error('non-file content');
 }
}
enumerate(content);
if(!manifest.some(x=>x.path==='CocosAirJSHostWitness.exe')||!manifest.some(x=>x.path==='resources/app/resources/node_modules/cocosair/build/npm/cocosair.module.js'))throw Error('missing launch/runtime');
const appManifest=JSON.parse(fs.readFileSync(path.join(appOut,'manifest.json'),'utf8'));
for(const a of appManifest){const full='resources/app/resources/'+a.id,actual=manifest.find(x=>x.path===full);if(!actual||actual.sha256!==a.sha256||actual.size!==a.size)throw Error('resource manifest changed '+a.id);}
const report={scope:'STAGED_ONLY: Windows PE32+ x64; no Windows run, hardware GPU or Steam upload',launchPath:'CocosAirJSHostWitness.exe',files:manifest.length,totalBytes:manifest.reduce((n,x)=>n+x.size,0),assets:appManifest.length,manifest};
fs.writeFileSync(path.join(out,'content-manifest.json'),JSON.stringify(report,null,2),{flag:'wx'});
fs.mkdirSync(path.join(out,'steam-templates'));
fs.writeFileSync(path.join(out,'steam-templates/app_build.template.vdf'),'"AppBuild"\n{\n  "AppID" "@OWNER_APP_ID@"\n  "Desc" "Internal witness template only"\n  "BuildOutput" "../build-output"\n  "ContentRoot" "../content"\n  "Depots"\n  {\n    "@OWNER_DEPOT_ID@" "depot_build.template.vdf"\n  }\n}\n');
fs.writeFileSync(path.join(out,'steam-templates/depot_build.template.vdf'),'"DepotBuild"\n{\n  "DepotID" "@OWNER_DEPOT_ID@"\n  "FileMapping"\n  {\n    "LocalPath" "*"\n    "DepotPath" "."\n    "recursive" "1"\n  }\n}\n');
console.log(JSON.stringify({...report,manifest:undefined,appIdsResolved:false,eligibleForSteamUpload:false},null,2));
