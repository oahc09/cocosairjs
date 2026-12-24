// Narrow browser/desktop-neutral business contract. Trusted transport supplies sender identity.
const validSlot=id=>typeof id==='string'&&/^(?:slot[1-3]|settings)$/.test(id);
function plainRecord(value){if(!value||typeof value!=='object'||Array.isArray(value))return false;const p=Object.getPrototypeOf(value);return p===Object.prototype||p===null;}
function keysAre(value,required){return plainRecord(value)&&Object.keys(value).length===required.length&&required.every(k=>Object.hasOwn(value,k));}
export function createHostDispatcher({adapter,allowedOrigin,allowedSender,validatePayload}){
 if(!adapter||typeof adapter.load!=='function'||typeof adapter.save!=='function'||typeof validatePayload!=='function')throw Error('adapter contract invalid');
 return async function dispatch(message,sender){
  // The sender comes from the native transport, not from the payload.
  if(!sender||sender.origin!==allowedOrigin||sender.id!==allowedSender)return {ok:false,error:'denied'};
  if(!plainRecord(message)||!validSlot(message.slot))return {ok:false,error:'invalid'};
  try{
   if(message.op==='load'&&keysAre(message,['op','slot']))return {ok:true,value:await adapter.load(message.slot)};
   if(message.op==='save'&&keysAre(message,['op','slot','payload'])&&validatePayload(message.payload))return {ok:true,value:await adapter.save(message.slot,message.payload)};
   return {ok:false,error:'invalid'};
  }catch{return {ok:false,error:'storage-error'};}
 }
}
export function createGamePort(invoke){
 if(typeof invoke!=='function')throw Error('transport required');
 async function check(message){const r=await invoke(message);if(!r?.ok)throw Error(r?.error||'transport-error');return r.value;}
 return Object.freeze({
  load:slot=>check({op:'load',slot}),
  save:(slot,payload)=>check({op:'save',slot,payload})
 });
}
export const validProgress=(p,v=2)=>keysAre(p,v===1?['points']:['points','level'])&&Number.isInteger(p.points)&&p.points>=0&&p.points<=1e6&&(v===1||v===2&&Number.isInteger(p.level)&&p.level>=1&&p.level<=100);
export function migrateProgress(p,from,to){if(from===to)return p;if(from===1&&to===2&&validProgress(p,1))return {...p,level:1};throw Error('unsupported version');}
// Identical business operation on both platforms; no filesystem, OS APIs, or engine dependencies.
export async function earnPoints(port,points){
 if(!Number.isInteger(points)||points<1||points>100)throw Error('invalid reward');
 const old=await port.load('slot1'),progress=old?.payload??{points:0,level:1};
 const next={...progress,points:progress.points+points,level:Math.floor((progress.points+points)/100)+1};
 if(!validProgress(next))throw Error('progress limit');
 await port.save('slot1',next);return next;
}
