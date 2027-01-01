const key='air.rune-exploration.progress.v1';
const roles=['assault','warden','alchemist'];
// Display may fall back when local progress is unreadable; mutation must never replace unknown data.
function readWritableProgress(storage){
 const raw=storage.getItem(key);if(raw===null)return empty();
 const p=JSON.parse(raw);
 if(p?.version>1)throw Error('Future progression version; retain it and reopen a compatible game.');
 if(p?.version!==1||!Array.isArray(p.victoriousRoles)||p.victoriousRoles.some(r=>!roles.includes(r))||!Number.isInteger(p.maxBosses)||p.maxBosses<0||p.maxBosses>3||!Array.isArray(p.discoveredCards)||p.discoveredCards.some(c=>typeof c!=='string')||typeof p.practiceComplete!=='boolean')throw Error('Invalid progression record; original retained.');
 return {version:1,victoriousRoles:[...new Set(p.victoriousRoles)].sort(),maxBosses:p.maxBosses,discoveredCards:[...new Set(p.discoveredCards)].sort(),practiceComplete:p.practiceComplete};
}
export function readProgress(storage=localStorage){try{return readWritableProgress(storage)}catch{return empty()}}
const empty=()=>({version:1,victoriousRoles:[],maxBosses:0,discoveredCards:[],practiceComplete:false});
function write(storage,p){storage.setItem(key,JSON.stringify(p));return p}
export function practicePassed(storage=localStorage){const p=readWritableProgress(storage);return p.practiceComplete?p:write(storage,{...p,practiceComplete:true})}
export function observeCampaign(save,storage=localStorage){const p=readWritableProgress(storage),s=save?.state;if(!s)return p;
 const won=s.phase==='victory'&&s.bosses.length===3&&roles.includes(save.archetype);
 const next={...p,victoriousRoles:[...new Set([...p.victoriousRoles,...(won?[save.archetype]:[])])].sort(),maxBosses:Math.max(p.maxBosses,s.bosses.length),discoveredCards:[...new Set([...p.discoveredCards,...s.hero.deck.filter(c=>typeof c==='string')])].sort()};
 return JSON.stringify(p)===JSON.stringify(next)?p:write(storage,next);
}
export const challengeUnlocked=p=>p.victoriousRoles.length>0;
export const CHALLENGE_SEED=20261223;
