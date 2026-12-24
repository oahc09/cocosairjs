import {AssetBank,JsonAsset} from './node_modules/cocosair/build/npm/cocosair.module.js';
export function createLevelLoader(){
 const bank=new AssetBank();let sequence=0,controller=null,disposed=false;
 function cancel(){sequence++;controller?.abort();controller=null}
 async function load(expected){if(disposed)throw Error('level loader disposed');if(!expected||!/^[a-z0-9]+$/.test(expected.id))throw Error('invalid level id');cancel();const generation=sequence,ctl=new AbortController();controller=ctl;const url=new URL('./assets/levels/'+expected.id+'.json',import.meta.url).href;let acquired=false;
 try{const asset=await bank.load(url,{signal:ctl.signal});acquired=true;if(generation!==sequence||disposed)return {cancelled:true};if(!(asset instanceof JsonAsset)||!asset.json||asset.json.id!==expected.id||asset.json.theme!==expected.theme)throw Error('invalid level descriptor: '+expected.id);const value=structuredClone(asset.json);return {value}}
 catch(e){if(ctl.signal.aborted||generation!==sequence||disposed)return {cancelled:true};throw e}
 finally{if(acquired)bank.release(url);if(controller===ctl)controller=null}}
 return {load,cancel,inspect:()=>({size:bank.size,inFlight:bank.inFlightCount,loading:controller!==null}),dispose(){if(disposed)return;disposed=true;cancel();bank.releaseAll()}};
}
