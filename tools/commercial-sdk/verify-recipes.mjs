// Independent source-to-consumer verification; does not overwrite checked-in rule artifacts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=process.argv[2]?path.resolve(process.argv[2]):fs.mkdtempSync(path.join(os.tmpdir(),'air-commercial-rules-'));
fs.mkdirSync(out,{recursive:true});
const sets={
 'rune-expedition':{files:['board-state','card-battle','rune-expedition-content','rune-expedition-run'],oracle:'oracle'},
 'star-tide-defense':{files:['star-tide-content','star-tide-defense','grid-navigation'],oracle:'priority-check'},
 'refraction-sanctum':{files:['refraction-sanctum'],oracle:'advanced-check'},
};
const hash=b=>createHash('sha256').update(b).digest('hex');
const result=[];
for(const [name,{files,oracle}] of Object.entries(sets)){
 const base=path.join(root,'examples',name);
 for(const [module,folder] of [['ES2020','rules'],['CommonJS',oracle]]){
  if(!folder)continue;
  const dest=path.join(out,name+'-'+module);fs.mkdirSync(dest,{recursive:true});
  const config=path.join(dest,'tsconfig.json');
  fs.writeFileSync(config,JSON.stringify({compilerOptions:{strict:true,target:'ES2020',module,skipLibCheck:true,noEmitOnError:true,types:[],outDir:dest},files:files.filter(f=>folder!=='priority-check'||f!=='grid-navigation').map(f=>path.join(root,'tools/recipes',f+'.ts'))}));
  const p=spawnSync(process.execPath,[path.join(root,'node_modules/typescript/bin/tsc'),'-p',config],{encoding:'utf8'});if(p.status!==0)throw Error(name+' '+module+' compile failed: '+p.stdout+p.stderr);
  for(const f of files.filter(f=>folder!=='priority-check'||f!=='grid-navigation')){const generated=fs.readFileSync(path.join(dest,f+'.js')),expected=fs.readFileSync(path.join(base,folder,f+'.js'));const same=generated.equals(expected);result.push({game:name,module,file:f+'.js',generated:hash(generated),expected:hash(expected),same});}
 }
}
fs.writeFileSync(path.join(out,'recipe-receipt.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(result.some(r=>!r.same))process.exitCode=1;
