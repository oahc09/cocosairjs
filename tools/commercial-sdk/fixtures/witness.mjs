import {director,Director,AIR_BUILD_NUMBER,AIR_BUILD_DATE} from 'cocosair';
director.on(Director.EVENT_AFTER_DRAW,()=>{
 const el=document.getElementById('GameCanvas'),gl=el.getContext('webgl2');
 if(!gl)return;
 const output=[];
 for(const [x,y] of [[0,0],[gl.drawingBufferWidth>>1,gl.drawingBufferHeight>>1],[gl.drawingBufferWidth-1,gl.drawingBufferHeight-1]]){
  const b=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,b);output.push([...b]);
 }
 globalThis.witness={output,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,sdk:AIR_BUILD_NUMBER,date:AIR_BUILD_DATE,renderer:gl.getParameter(gl.RENDERER),gpu:gl.getExtension('WEBGL_debug_renderer_info')?gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL):null,error:gl.getError(),appStarted:globalThis.__airApp?.getScene()?.name};
});
await import('./src/main.mjs');
