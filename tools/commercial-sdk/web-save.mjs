// Single-writer browser implementation. localStorage quota errors preserve the last known
// record; power loss and multiple-tab transaction isolation are not guaranteed.
const text=new TextEncoder();
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',text.encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const MAX=1024*1024;
export function createWebSaveSlots(storage,{prefix='air-commercial-v1',validate,version=2,migrate}){
 if(!storage||typeof validate!=='function'||typeof migrate!=='function')throw Error('adapter contract invalid');
 const key=(slot,which)=>{
  if(!/^(?:slot[1-3]|settings)$/.test(slot))throw Error('invalid slot');
  return prefix+':'+slot+':'+which;
 };
 const parse=async raw=>{
  if(raw===null)return null;
  try{
   if(text.encode(raw).length>2*MAX)return null;
   const e=JSON.parse(raw);if(typeof e.body!=='string'||await hash(e.body)!==e.sha256)return null;
   const v=JSON.parse(e.body);
   if(!Number.isSafeInteger(v.version)||v.version<1||!Number.isSafeInteger(v.revision)||v.revision<1||(v.version<=version&&!validate(v.payload,v.version)))return null;
   return {...v,raw};
  }catch{return null;}
 };
 async function best(slot){
  const currentRaw=storage.getItem(key(slot,'current')),backupRaw=storage.getItem(key(slot,'backup'));
  const current=await parse(currentRaw),backup=await parse(backupRaw),candidates=[current,backup].filter(Boolean);
  if(candidates.some(x=>x.version>version))throw Error('future save version');
  if(!candidates.length&&(currentRaw!==null||backupRaw!==null))throw Error('no valid save');
  return {best:candidates.sort((a,b)=>b.revision-a.revision)[0]??null,current};
 }
 let chain=Promise.resolve();function ordered(fn){const out=chain.then(fn);chain=out.catch(()=>{});return out;}
 return Object.freeze({
  load:slot=>ordered(async()=>{const {best:old}=await best(slot);if(!old)return null;const payload=migrate(old.payload,old.version,version);if(!validate(payload,version))throw Error('invalid migrated payload');return{payload,version,revision:old.revision};}),
  save:(slot,payload)=>ordered(async()=>{
   if(!validate(payload,version))throw Error('invalid save payload');
   const {best:old,current}=await best(slot);const revision=(old?.revision??0)+1;if(!Number.isSafeInteger(revision))throw Error('save revision limit');
   const body=JSON.stringify({version,revision,payload});if(text.encode(body).length>MAX)throw Error('save too large');
   const raw=JSON.stringify({body,sha256:await hash(body)});
   if(current&&current===old)storage.setItem(key(slot,'backup'),current.raw);
   storage.setItem(key(slot,'current'),raw);return {revision,version};
  })
 });
}
