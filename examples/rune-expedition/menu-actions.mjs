import {createActionState,createGamepadActionInput} from './node_modules/cocosair/build/npm/cocosair.module.js';
export function createMenuActions({storage=localStorage,storageKey,getGamepads,active=()=>!document.hidden&&document.hasFocus()}){
 const state=createActionState({actions:{previous:{},next:{},confirm:{},back:{}}});let confirmButton=0;
 try{const p=JSON.parse(storage.getItem(storageKey)||'null');if(p?.version===1&&[0,2].includes(p.confirmButton))confirmButton=p.confirmButton}catch{}
 const binding={action:'confirm',control:'button',index:confirmButton};
 const pad=createGamepadActionInput({state,context:'menu',contexts:{menu:[{action:'previous',control:'button',index:12},{action:'next',control:'button',index:13},binding,{action:'back',control:'button',index:1}]},getGamepads,active});
 let disposed=false,samples=0,edges=0;
 function reset(reason){if(disposed)return;pad.suspend();state.reset(reason);if(active())pad.resume()}
 function setConfirm(index){if(![0,2].includes(index))throw Error('invalid or reserved gamepad button');pad.rebind('menu','confirm',[{action:'confirm',control:'button',index}]);try{storage.setItem(storageKey,JSON.stringify({version:1,confirmButton:index}))}catch(e){pad.rebind('menu','confirm',[{action:'confirm',control:'button',index:confirmButton}]);reset('rebind failed');throw e}confirmButton=index;reset('rebind')}
 const focus=()=>reset('focus'),blur=()=>{pad.suspend();state.reset('blur')},visibility=()=>{if(active())focus();else blur()};
 window.addEventListener('blur',blur);window.addEventListener('focus',focus);document.addEventListener('visibilitychange',visibility);
 return {poll(){if(disposed)return[];pad.sample();samples++;const p=state.consumeTick().pressed;edges+=p.length;return p},reset,setConfirm,inspect:()=>({confirmButton,samples,edges,rumble:pad.supportsDualRumble(0)}),dispose(){if(disposed)return;disposed=true;window.removeEventListener('blur',blur);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visibility);pad.dispose();state.reset('dispose')}};
}
