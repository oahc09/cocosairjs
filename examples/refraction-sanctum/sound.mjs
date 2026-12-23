import {AudioService,AudioMixer,AudioClip} from './node_modules/cocosair/build/npm/cocosair.module.js';
const ids=['journey','choose','card','turn','reward','victory','defeat'];
const storageKey='air.refraction-sanctum.audio.v1';
export function createSanctumSound(scene) {
 const mixer=new AudioMixer(),service=new AudioService(scene,{mixer,maxSfxVoices:5});
 mixer.setVolume('master',0.7);mixer.setVolume('music',0.65);mixer.setVolume('ui',0.55);mixer.setVolume('sfx',0.8);
 try{mixer.load(localStorage,storageKey)}catch{}
 let status='loading',error='',gestured=false,disposed=false,suspended=false,voices=new Set(),loads={},accepted=0,mutedSkipped=0;
 let pending=null,attempt=0;
 function loadMissing(){if(disposed)return Promise.resolve(false);if(pending)return pending;if(status==='ready')return Promise.resolve(true);status='loading';error='';attempt++;
  const missing=ids.filter(id=>!loads[id]);pending=Promise.allSettled(missing.map(async id=>{const clip=await service.load(id,new URL('./assets/audio/'+id+'.wav',import.meta.url).href);if(!(clip instanceof AudioClip))throw Error('AudioClip expected: '+id);loads[id]={duration:clip.getDuration()}})).then(results=>{
    if(disposed)return false;const failures=results.filter(x=>x.status==='rejected');if(failures.length){status='error';error=failures.map(x=>String(x.reason?.message||x.reason)).join('; ');return false}
    status='ready';if(gestured)start();return true
  }).finally(()=>{pending=null});return pending
 }
 loadMissing();
 function retry(){return loadMissing()}
 function start(){if(disposed||suspended||status!=='ready'||!gestured)return;if(!service.bgmId)service.playBgm('journey',true)}
 function gesture(){gestured=true;start()}
 function cue(id,bus='sfx'){if(disposed||suspended||status!=='ready'||!gestured)return;if(mixer.gain(bus)===0){mutedSkipped++;return}for(const v of voices)if(!v.active)voices.delete(v);const voice=service.playSound(id,{bus,volume:1});if(voice){voices.add(voice);accepted++}}
 function change(bus,volume,muted){const before=mixer.snapshot();try{if(volume!==undefined)mixer.setVolume(bus,volume);if(muted!==undefined)mixer.setMuted(bus,muted);mixer.save(localStorage,storageKey)}catch(e){mixer.restore(before);throw e}}
 function inspect(){return {status,error,suspended,attempt,loads:{...loads},gestured,bgm:service.bgmState(),mixer:mixer.snapshot(),gain:{music:mixer.gain('music'),ui:mixer.gain('ui'),sfx:mixer.gain('sfx')},sfxActive:service.sfxActive,sfxDropped:service.sfxDropped,accepted,mutedSkipped}}
 function suspend(){if(disposed||suspended)return;suspended=true;service.stopBgm();for(const v of voices)v.stop();voices.clear()}
 function resume(){if(disposed||!suspended)return;suspended=false;gestured=true;if(status==='ready'&&service.bgmId)service.resumeBgm();else start()}
 function dispose(){if(disposed)return;suspend();disposed=true;if(pending){const finishing=pending;finishing.finally(()=>service.dispose()).catch(()=>{});}else service.dispose()}
 return {get ready(){return pending??Promise.resolve(status==='ready')},retry,gesture,cue,change,inspect,suspend,resume,dispose};
}
