// Browser storage and trusted desktop host use the same canonical campaign save.
export async function createCampaignStore({storage=globalThis.localStorage,key='air.rune-exploration.v1',bridge=globalThis.commercialCampaign}={}){
 const desktop=!!bridge&&typeof bridge.load==='function'&&typeof bridge.save==='function';let cache=null,loadError=null,receipt=null;
 if(desktop){try{const r=await bridge.load();if(!r?.ok)throw Error(r?.error||'host storage unavailable');cache=r.value?.payload??null;receipt=r.value?{revision:r.value.revision,recoveredFrom:r.value.recoveredFrom}:null}catch(e){loadError=e}}
 return Object.freeze({
  mode:desktop?'desktop-host':'web',
  read(){if(desktop){if(loadError)throw loadError;return cache===null?null:structuredClone(cache)}const raw=storage.getItem(key);return raw===null?null:JSON.parse(raw)},
  async write(payload){if(desktop){if(loadError)throw loadError;const r=await bridge.save(payload);if(!r?.ok)throw Error(r?.error||'host save failed');cache=structuredClone(payload);receipt=r.value;return r.value}storage.setItem(key,JSON.stringify(payload));return {web:true}},
  inspect(){return {mode:desktop?'desktop-host':'web',receipt:receipt?structuredClone(receipt):null,error:loadError?String(loadError.message||loadError):''}},
  async quit(){if(desktop&&typeof bridge.quit==='function'){const r=await bridge.quit();if(!r?.ok)throw Error(r?.error||'quit denied');return true}return false}
 });
}
