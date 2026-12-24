const key='air.rune-exploration.progress.v1';
const roles=['assault','warden','alchemist'];
export function readProgress(storage=localStorage){
 try{const p=JSON.parse(storage.getItem(key)||'null');if(p?.version!==1)return empty();
  if(!Array.isArray(p.victoriousRoles)||p.victoriousRoles.some(r=>!roles.includes(r))||!Number.isInteger(p.maxBosses)||p.maxBosses<0||p.maxBosses>3||!Array.isArray(p.discoveredCards)||p.discoveredCards.some(c=>typeof c!=='string')||typeof p.practiceComplete!=='boolean')return empty();
  return {version:1,victoriousRoles:[...new Set(p.victoriousRoles)].sort(),maxBosses:p.maxBosses,discoveredCards:[...new Set(p.discoveredCards)].sort(),practiceComplete:p.practiceComplete};
 }catch{return empty()}
}
const empty=()=>({version:1,victoriousRoles:[],maxBosses:0,discoveredCards:[],practiceComplete:false});
function write(storage,p){storage.setItem(key,JSON.stringify(p));return p}
export function practicePassed(storage=localStorage){const p=readProgress(storage);return p.practiceComplete?p:write(storage,{...p,practiceComplete:true})}
export function observeCampaign(save,storage=localStorage){const p=readProgress(storage),s=save?.state;if(!s)return p;
 const won=s.phase==='victory'&&s.bosses.length===3&&roles.includes(save.archetype);
 const next={...p,victoriousRoles:[...new Set([...p.victoriousRoles,...(won?[save.archetype]:[])])].sort(),maxBosses:Math.max(p.maxBosses,s.bosses.length),discoveredCards:[...new Set([...p.discoveredCards,...s.hero.deck.filter(c=>typeof c==='string')])].sort()};
 return JSON.stringify(p)===JSON.stringify(next)?p:write(storage,next);
}
export const challengeUnlocked=p=>p.victoriousRoles.length>0;
export const CHALLENGE_SEED=20261223;
