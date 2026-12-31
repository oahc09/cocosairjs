import * as cc from '/build/cocosair.module.js';
const backend=new URL(location.href).searchParams.get('backend')||'webgpu';
const app=await cc.createAirApp({canvas:document.querySelector('canvas'),renderer:backend});
const fixture=await(await fetch('/fixture/plane.gltf')).json();
const POM='AIR_materials_parallax_occlusion',RETRO='KHR_materials_retroreflection';
function makeGLB(doc,bytes){
const j=new TextEncoder().encode(JSON.stringify(doc)),size=(j.length+3)&~3,result=new ArrayBuffer(28+size+bytes.length),v=new DataView(result),w=new Uint8Array(result);
v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,result.byteLength,true);v.setUint32(12,size,true);v.setUint32(16,0x4e4f534a,true);w.fill(32,20,20+size);w.set(j,20);v.setUint32(20+size,bytes.length,true);v.setUint32(24+size,0x004e4942,true);w.set(bytes,28+size);return result;
}
function source(name){
 const doc=JSON.parse(JSON.stringify(fixture)),bytes=Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]),c=>c.charCodeAt(0));delete doc.buffers[0].uri;delete doc.materials[0].normalTexture;delete doc.textures;delete doc.samplers;delete doc.extensionsUsed;
 if(name){
   doc.extensionsUsed=[name];doc.extensionsRequired=[name];
   doc.materials[0].extensions={[name]:name===POM?{heightTexture:{index:0},heightScale:.12,maxLayers:32}:{retroreflectionFactor:1}};
   if(name===POM){doc.textures=[{sampler:0,extensions:{AIR_owned_normal_fixture:{}}}];doc.samplers=fixture.samplers;doc.extensionsUsed.push('AIR_owned_normal_fixture');}
 }
 return makeGLB(doc,bytes);
}
const rows=[];
try{for(const name of [null,POM,RETRO]){
 const loader=new cc.GLTFLoader();loader.register(()=>({name:'AIR_owned_normal_fixture',resolveTextureSource:async()=>({data:new Uint8Array(4*4*4).fill(127),mimeType:'image/ktx2-decoded',width:4,height:4,format:cc.gfx.Format.RGBA8,compressed:false})}));
 try{const a=await loader.parseAsync(source(name));rows.push({name,accepted:true,effect:a.materials[0].effectAsset.name});a.destroy();}
 catch(e){rows.push({name,accepted:false,code:e.code,message:e.message})}
}window.pomRetroReceipt={backend,rows};}
catch(e){window.pomRetroError=e.stack||String(e);window.pomRetroReceipt={backend,rows};}
finally{await app.close();}
