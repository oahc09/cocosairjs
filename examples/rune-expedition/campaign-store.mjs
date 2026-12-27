// Browser storage and the single desktop host writer share a canonical JSON save.
const samePayload=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const reason=e=>String(e?.message||e);
function unknown(detail){
 const e=new Error('Save outcome unknown; reopen the game before saving again: '+detail);
 e.saveOutcome='unknown';return e;
}

export async function createCampaignStore({storage=globalThis.localStorage,key='air.rune-exploration.v1',bridge=globalThis.commercialCampaign}={}){
 const desktop=!!bridge&&typeof bridge.load==='function'&&typeof bridge.save==='function';
 let cache=null,loadError=null,receipt=null,writing=false;
 async function load(){
  const r=await bridge.load();
  if(!r?.ok)throw Error(r?.error||'host storage unavailable');
  return r.value??null;
 }
 function adopt(slot){
  cache=slot?structuredClone(slot.payload):null;
  receipt=slot?{revision:slot.revision,recoveredFrom:slot.recoveredFrom}:null;
 }
 if(desktop){try{adopt(await load())}catch(e){loadError=e}}
 async function write(payload){
  if(!desktop){storage.setItem(key,JSON.stringify(payload));return {web:true}}
  if(loadError)throw loadError;
  if(writing)throw Error('campaign save already in progress');
  const next=structuredClone(payload),previousRevision=receipt?.revision??0;
  writing=true;
  try{
   try{
    const r=await bridge.save(next);
    if(!r?.ok)throw Error(r?.error||'host save failed');
    cache=next;receipt=r.value;return receipt;
   }catch(saveError){
    // Losing a reply or failing after rename does not prove rollback. Never
    // resend the action; inspect the single writer's authoritative generation.
    let slot;
    try{slot=await load()}catch(e){loadError=unknown(reason(e));throw loadError}
    if(slot?.revision===previousRevision+1 && samePayload(slot.payload,next)){
     adopt(slot);receipt={...receipt,reconciled:true};return receipt;
    }
    if((slot?.revision??0)===previousRevision && samePayload(slot?.payload??null,cache))throw saveError;
    loadError=unknown('authoritative generation differs from both expected states');throw loadError;
   }
  }finally{writing=false}
 }
 return Object.freeze({
  mode:desktop?'desktop-host':'web',
  read(){if(desktop){if(loadError)throw loadError;return cache===null?null:structuredClone(cache)}const raw=storage.getItem(key);return raw===null?null:JSON.parse(raw)},
  write,
  inspect(){return {mode:desktop?'desktop-host':'web',receipt:receipt?structuredClone(receipt):null,error:loadError?reason(loadError):''}},
  async quit(){if(desktop&&typeof bridge.quit==='function'){const r=await bridge.quit();if(!r?.ok)throw Error(r?.error||'quit denied');return true}return false}
 });
}

// Shared by the actual game's command entry and the save/restart integration tests.
export async function commitCampaignCommand({run,cmd,store,practice=false,restore,suspend}){
 const before=run.save(),snapshot=run.dispatch(cmd);
 if(!practice){
  try{await store.write(run.save())}
  catch(e){
   if(e?.saveOutcome==='unknown'){suspend();throw e}
   restore(before);throw Error('Save failed; action rolled back: '+reason(e));
  }
 }
 return {before,snapshot};
}
