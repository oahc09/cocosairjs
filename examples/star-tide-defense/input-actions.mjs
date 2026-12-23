import {createActionState,createGamepadActionInput,replaceActionInputBindings} from './node_modules/cocosair/build/npm/cocosair.module.js';
const keyboardDefault={left:['KeyA','ArrowLeft'],right:['KeyD','ArrowRight'],up:['KeyW','ArrowUp'],down:['KeyS','ArrowDown'],dash:['Space']};
const actions={left:{},right:{},up:{},down:{},dash:{},axisX:{mode:'axis'},axisY:{mode:'axis'},pause:{},previous:{},next:{},confirm:{},back:{}};
const gameBindings=dash=>[{action:'axisX',control:'axis',index:0,deadZone:.2},{action:'axisY',control:'axis',index:1,deadZone:.2},{action:'dash',control:'button',index:dash},{action:'pause',control:'button',index:9}];
const menuBindings=[{action:'previous',control:'button',index:12},{action:'next',control:'button',index:13},{action:'confirm',control:'button',index:0},{action:'back',control:'button',index:1}];
const keySource=code=>({backend:'dom',physicalCode:code});
const keyCodePattern=/^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Space|Shift(Left|Right)|Control(Left|Right))$/;
const keyNames=Object.keys(keyboardDefault);
export function createTideActions({getGamepads,active=()=>!document.hidden&&document.hasFocus(),storage=localStorage}={}){
 const key='air.star-tide-defense.input.v1';let map=structuredClone(keyboardDefault),dashButton=0,context='menu',disposed=false;
 try{const v=JSON.parse(storage.getItem(key)||'null');if(v?.version===1&&v.keyboard&&[0,2].includes(v.dashButton)){for(const name of keyNames){const list=v.keyboard[name];if(!Array.isArray(list)||!list.length||list.length>4||list.some(x=>typeof x!=='string'||!keyCodePattern.test(x)))throw Error('invalid keyboard profile')}map=structuredClone(v.keyboard);dashButton=v.dashButton}}catch{map=structuredClone(keyboardDefault);dashButton=0}
 const state=createActionState({actions});
 const route=m=>Object.fromEntries(keyNames.map(n=>[n,m[n].map(keySource)]));
 function install(m){replaceActionInputBindings(state,route(m))}
 try{install(map)}catch{map=structuredClone(keyboardDefault);dashButton=0;install(map)}
 const pad=createGamepadActionInput({state,context,contexts:{game:gameBindings(dashButton),menu:menuBindings},getGamepads,active});
 const reset=reason=>{pad.suspend();state.reset(reason);if(active())pad.resume()};
 const save=(m,d)=>storage.setItem(key,JSON.stringify({version:1,keyboard:m,dashButton:d}));
 function setKeyboard(name,codes){if(!keyNames.includes(name)||!Array.isArray(codes)||!codes.length||codes.length>4||codes.some(c=>typeof c!=='string'||!keyCodePattern.test(c)))throw Error('invalid key binding');const candidate={...map,[name]:[...codes]};install(candidate);try{save(candidate,dashButton)}catch(e){install(map);reset('binding-save-failed');throw e}map=candidate;reset('keyboard-rebind')}
 function setDashButton(index){if(![0,2].includes(index))throw Error('touch reserved or unknown pad control');pad.rebind('game','dash',[{action:'dash',control:'button',index}]);try{save(map,index)}catch(e){pad.rebind('game','dash',[{action:'dash',control:'button',index:dashButton}]);reset('binding-save-failed');throw e}dashButton=index;reset('gamepad-rebind')}
 function setContext(next){if(next!=='menu'&&next!=='game')throw Error('invalid context');context=next;pad.setContext(next);reset('context-change')}
 function onKeyDown(code){if(context!=='game'||!active())return false;const source=keySource(code),list=state.actionsFor(source);for(const a of list)state.press(a,source);return list.length>0}
 function onKeyUp(code){const source=keySource(code);for(const a of state.actionsFor(source))state.release(a,source)}
 function poll(){if(disposed)return [];pad.sample();return state.consumeTick().pressed}
 function vector(){if(context!=='game'||!active())return {x:0,y:0,dash:false};const kx=Number(state.held('right'))-Number(state.held('left')),ky=Number(state.held('down'))-Number(state.held('up'));const keyboard=keyNames.slice(0,4).some(n=>state.held(n));const x=keyboard?kx:state.axis('axisX'),y=keyboard?ky:state.axis('axisY'),d=Math.max(1,Math.hypot(x,y));return{x:x/d,y:y/d,dash:state.held('dash')}}
 const focus=()=>reset('focus');const blur=()=>{pad.suspend();state.reset('blur')};const vis=()=>{if(active())focus();else blur()};
 window.addEventListener('focus',focus);window.addEventListener('blur',blur);document.addEventListener('visibilitychange',vis);
 return {setContext,reset,onKeyDown,onKeyUp,poll,vector,setKeyboard,setDashButton,inspect:()=>({context,keyboard:structuredClone(map),dashButton,rumble:pad.supportsDualRumble(0)}),dispose(){if(disposed)return;disposed=true;window.removeEventListener('focus',focus);window.removeEventListener('blur',blur);document.removeEventListener('visibilitychange',vis);pad.dispose();state.reset('dispose')}};
}
