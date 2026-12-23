// G03 / D03 prototype: one trusted host writer, local Node filesystem.
// Never claim Windows power-loss or concurrent-writer durability from POSIX tests.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const MAX_BYTES=1024*1024;
const hash=s=>createHash('sha256').update(s).digest('hex');
function checkedSlot(root,slot){
 if(typeof slot!=='string'||!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slot)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(slot))throw Error('invalid slot');
 const base=fs.realpathSync(root),dir=path.join(base,slot);try{fs.mkdirSync(dir,{mode:0o700});flushDir(base);}catch(e){if(e.code!=='EEXIST')throw e;}
 const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir)throw Error('invalid slot directory');
 return dir;
}
function envelope(payload,revision,version){
 const body=JSON.stringify({version,revision,payload});
 if(typeof body!=='string'||Buffer.byteLength(body)>MAX_BYTES)throw Error('save payload too large');
 return JSON.stringify({body,sha256:hash(body)});
}
function readCandidate(file,validate,version){
 try{
  const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>2*MAX_BYTES)return null;
  const bytes=fs.readFileSync(file,'utf8'),outer=JSON.parse(bytes);
  if(!outer||typeof outer.body!=='string'||hash(outer.body)!==outer.sha256)return null;
  const body=JSON.parse(outer.body);
  if(!Number.isSafeInteger(body.revision)||body.revision<1||!Number.isSafeInteger(body.version)||body.version<1||(body.version<=version&&!validate(body.payload,body.version)))return null;
  return {...body,bytes,file};
 }catch{return null;}
}
function best(dir,validate,version){
 const currentPath=path.join(dir,'current.json'),backupPath=path.join(dir,'backup.json');
 const current=readCandidate(currentPath,validate,version),backup=readCandidate(backupPath,validate,version);
 const candidates=[current,backup].filter(Boolean);
 if(candidates.some(c=>c.version>version))throw Error('future save version');
 if(candidates.length)return candidates.sort((a,b)=>b.revision-a.revision)[0];
 // No valid save and at least one unreadable/corrupt entry: fail closed, never
 // silently turn a damaged save into a new profile.
 for(const file of [currentPath,backupPath]){
  try{fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}
  throw Error('no valid save');
 }
 return null;
}
// Opening/flushing a directory is not portable. The Windows fallback is
// explicit in the receipt; it is NOT a power-loss durability pass.
export function unsupportedWindowsDirectoryFlush(platform,code){
 return platform==='win32'&&['EPERM','EACCES','EISDIR','ENOTSUP','EINVAL'].includes(code);
}
function flushDir(dir){
 let fd;
 try{fd=fs.openSync(dir,'r');fs.fsyncSync(fd);return true;}
 catch(e){if(unsupportedWindowsDirectoryFlush(process.platform,e.code))return false;throw e;}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}
function stage(dir,bytes){
 const file=path.join(dir,'.stage-'+randomUUID());const fd=fs.openSync(file,'wx',0o600);
 try{fs.writeFileSync(fd,bytes,'utf8');fs.fsyncSync(fd);}catch(error){try{fs.unlinkSync(file)}catch{}throw error;}finally{fs.closeSync(fd)}
 return file;
}
export function createSaveSlots(root,{version=2,validate,migrate=(payload,from,to)=>{if(from!==to)throw Error('unsupported migration');return payload;},fault=()=>{}}={}){
 if(typeof validate!=='function'||!Number.isSafeInteger(version)||version<1)throw Error('save schema required');
 return Object.freeze({
  load(slot){const dir=checkedSlot(root,slot),old=best(dir,validate,version);if(!old)return null;
   if(old.version>version)throw Error('future save version');
   const payload=migrate(old.payload,old.version,version);
   if(!validate(payload,version))throw Error('invalid migrated payload');
   return {payload,revision:old.revision,version,recoveredFrom:old.file.endsWith('backup.json')?'backup':'current'};
  },
  save(slot,payload){if(!validate(payload,version))throw Error('invalid save payload');
   const dir=checkedSlot(root,slot),previous=best(dir,validate,version);
   if(previous&&previous.version>version)throw Error('future save version');
   const revision=(previous?.revision??0)+1;if(!Number.isSafeInteger(revision))throw Error('save revision limit');
   const next=envelope(payload,revision,version);let newFile,backupFile;let directoryFlush=flushDir(path.dirname(dir));
   try{
    fault('before-stage');newFile=stage(dir,next);fault('after-stage-fsync');
    if(previous&&previous.file===path.join(dir,'current.json')){
     backupFile=stage(dir,previous.bytes);fault('after-backup-stage');
     fs.renameSync(backupFile,path.join(dir,'backup.json'));backupFile=undefined;directoryFlush=flushDir(dir)&&directoryFlush;
    }
    fault('after-backup-install');fs.renameSync(newFile,path.join(dir,'current.json'));newFile=undefined;
    fault('after-current-rename');directoryFlush=flushDir(dir)&&directoryFlush;fault('after-directory-fsync');
    return {revision,version,directoryFlush};
   }finally{for(const file of [newFile,backupFile])if(file)try{fs.unlinkSync(file)}catch{}}
  }
 });
}
