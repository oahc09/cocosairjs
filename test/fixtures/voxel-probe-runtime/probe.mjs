import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend') || 'webgpu';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Authored static voxel probe receiver'),
    cn = new cc.Node('Camera');
scene.globals.ambient.skyIllum = 0;
scene.globals.ambient.skyColor = new cc.Vec4(0, 0, 0, 1);
scene.globals.ambient.groundColor = new cc.Vec4(0, 0, 0, 1);
scene.addChild(cn);
cn.setPosition(0, 0, 5);
cn.lookAt(cc.Vec3.ZERO);
const camera = cn.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.2;
camera.near = 0.1;
camera.far = 20;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(0, 0, 0, 255);
const target = new cc.RenderTexture();
const ca = new cc.gfx.ColorAttachment();
ca.format = cc.gfx.Format.RGBA16F;
const da = new cc.gfx.DepthStencilAttachment();
da.format = cc.gfx.Format.DEPTH_STENCIL;
target.initialize({ width: 65, height: 65, passInfo: new cc.gfx.RenderPassInfo([ca], da) });
camera.targetTexture = target;
app.run(scene);
const clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();
const fixture=await(await fetch('/fixture/plane.gltf')).json();
function half(h) {
    const sign = h & 0x8000 ? -1 : 1,
        e = (h >> 10) & 31,
        m = h & 1023;
    return e === 0
        ? sign * m * 2 ** -24
        : e === 31
          ? m
              ? NaN
              : sign * Infinity
          : sign * (1 + m / 1024) * 2 ** (e - 15);
}
async function center() {
    const tex = target.getGFXTexture();
    if (dev.gl) {
        const gl = dev.gl,
            fbo = gl.createFramebuffer(),
            prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.getTextureHandle(), 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error('native half target not complete');
        const rgba = new Float32Array(4);
        gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.FLOAT, rgba);
        const err = gl.getError();
        gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
        gl.deleteFramebuffer(fbo);
        if (err) throw Error('GL read error ' + err);
        return Array.from(rgba);
    }
    const gpu = dev.nativeDevice,
        b = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e = gpu.createCommandEncoder();
    e.copyTextureToBuffer(
        { texture: tex.getTextureHandle(), origin: { x: 32, y: 32, z: 0 } },
        { buffer: b, bytesPerRow: 256 },
        [1, 1],
    );
    gpu.queue.submit([e.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const out = Array.from(new Uint16Array(b.getMappedRange(), 0, 4), half);
    b.unmap();
    b.destroy();
    return out;
}
function makeGLB(doc,bytes){
const j=new TextEncoder().encode(JSON.stringify(doc)),size=(j.length+3)&~3,result=new ArrayBuffer(28+size+bytes.length),v=new DataView(result),w=new Uint8Array(result);
v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,result.byteLength,true);v.setUint32(12,size,true);v.setUint32(16,0x4e4f534a,true);w.fill(32,20,20+size);w.set(j,20);v.setUint32(20+size,bytes.length,true);v.setUint32(24+size,0x004e4942,true);w.set(bytes,28+size);return result;
}
// Native full-target capture: presentation PNG uses the rendered color bytes, not a software rerender.
async function capture() {
 const w=65,h=65,tex=target.getGFXTexture();let f32;
 if(dev.gl) {
   const gl=dev.gl,fbo=gl.createFramebuffer(),prev=gl.getParameter(gl.FRAMEBUFFER_BINDING);
   gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex.getTextureHandle(),0);
   f32=new Float32Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,f32);
   const err=gl.getError();gl.bindFramebuffer(gl.FRAMEBUFFER,prev);gl.deleteFramebuffer(fbo);if(err)throw Error('full target read '+err);
 }else{
   const gpu=dev.nativeDevice,row=768,buf=gpu.createBuffer({size:row*h,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}),enc=gpu.createCommandEncoder();
   enc.copyTextureToBuffer({texture:tex.getTextureHandle()},{buffer:buf,bytesPerRow:row},[w,h]);
   gpu.queue.submit([enc.finish()]);await buf.mapAsync(GPUMapMode.READ);
   f32=new Float32Array(w*h*4);const v=new Uint16Array(buf.getMappedRange());
   for(let y=0;y<h;y++)for(let x=0;x<w*4;x++) f32[(y*w*4)+x]=half(v[y*row/2+x]);
   buf.unmap();buf.destroy();
 }
 const canv=document.createElement('canvas');canv.width=w;canv.height=h;const c=canv.getContext('2d'),img=c.createImageData(w,h);
 let covered=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*4,j=((dev.gl?h-1-y:y)*w+x)*4;
   if(Math.max(f32[j],f32[j+1],f32[j+2])>0.001) covered++;
   for(let k=0;k<3;k++)img.data[i+k]=Math.round(255*Math.max(0,Math.min(1,f32[j+k])));
   img.data[i+3]=255;
 }
 c.putImageData(img,0,0);
 return {png:canv.toDataURL('image/png'),covered};
}

const rows=[],errors=[];let baker,asset,inst,detach;
const gpu=dev.nativeDevice;
gpu.addEventListener('uncapturederror',e=>errors.push(e.error.message));
const frame=async()=>{await clock.step(1/60);await clock.step(1/60);return center();};
const dirs=Float32Array.from(Array.from({length:128},(_,i)=>{const z=1-2*(i+.5)/128,r=Math.sqrt(1-z*z),a=i*Math.PI*(3-Math.sqrt(5));return [r*Math.cos(a),r*Math.sin(a),z];}).flat());
function input(closed,color=[0,0,0]){
 const solid=new Uint8Array(27),radiance=new Float32Array(81);
 if(closed)for(let i=0;i<27;i++)if(i!==13){solid[i]=1;radiance.set(color,i*3);}
 return {size:[3,3,3],solid,radiance,sky:[.2,.4,.6],probeSize:closed?[1,1,1]:[2,1,1],probeOrigin:closed?[1.5,1.5,1.5]:[.5,1.5,1.5],probeStep:[1,1,1],worldOrigin:closed?[-1.5,-1.5,-1.5]:[-1,-1.5,-1.5],directions:dirs};
}
async function readAtlas(tex){
 const handle=tex.getGFXTexture().getTextureHandle(),size=handle.width*handle.height*16;
 const b=gpu.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}),read=gpu.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 gpu.pushErrorScope('validation');
 try{
 const layout=gpu.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},{binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
 const module=gpu.createShaderModule({code:'@group(0) @binding(0) var t:texture_2d<f32>; @group(0) @binding(1) var<storage,read_write> out:array<vec4<f32>>; @compute @workgroup_size(16) fn main(@builtin(global_invocation_id) id:vec3<u32>){let d=textureDimensions(t);if(id.x<d.x&&id.y<d.y){out[id.y*d.x+id.x]=textureLoad(t,vec2<i32>(id.xy),0);}}'});
 const p=await gpu.createComputePipelineAsync({layout:gpu.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'main'}});
 const group=gpu.createBindGroup({layout,entries:[{binding:0,resource:handle.createView()},{binding:1,resource:{buffer:b}}]});
 const e=gpu.createCommandEncoder(),pass=e.beginComputePass();pass.setPipeline(p);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1,handle.height);pass.end();e.copyBufferToBuffer(b,0,read,0,size);gpu.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);
 const values=Array.from(new Float32Array(read.getMappedRange()));const err=await gpu.popErrorScope();if(err)throw Error(err.message);return values;
 }finally{if(read.mapState==='mapped')read.unmap();b.destroy();read.destroy();}
}
let count=0;
function debugMaterial(original){
 const e=new cc.EffectAsset();e.name='voxel-native-oracle-'+ ++count;e.shaders=JSON.parse(JSON.stringify(original.effectAsset.shaders));const t=JSON.parse(JSON.stringify(original.effectAsset.techniques[0]));t.passes=t.passes.slice(0,1);
 for(const sh of e.shaders){const old=sh.name;sh.name=e.name+'|'+old;sh.hash=(sh.hash^0x1772f091^count)>>>0;
 for(const lang of ['glsl1','glsl3','glsl4'])if(sh[lang]){let frag=sh[lang].frag;if(!frag.includes('vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {'))continue;
 const mark='vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {';
 frag=frag.replace(mark,'vec4 voxelOracle=vec4(0.0);\n'+mark);
 const pos='float lightIntensity = cc_ambientSky.w;';if(!frag.includes(pos))throw Error('base anchor absent');
 frag=frag.replace(pos,'voxelOracle=vec4(airVoxelProbeMix(vec3(0.0),position,N),1.0);\n'+pos);
 sh[lang].frag=frag.replace(/CCFragOutput\(color\)/g,'voxelOracle');}
 for(const p of t.passes)if(p.program===old)p.program=sh.name;
 }
 e.techniques=[t];e.onLoaded();const m=new cc.Material();m.initialize({effectAsset:e,defines:{...original.passes[0].defines}});
 for(const key of Object.keys(t.passes[0].properties||{})){const v=original.getProperty(key);if(v!==undefined&&v!==null)m.setProperty(key,v);}
 return {m,e};
}
try{
 const doc=JSON.parse(JSON.stringify(fixture)),raw=Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]),c=>c.charCodeAt(0));
 delete doc.buffers[0].uri;delete doc.materials[0].normalTexture;delete doc.textures;delete doc.samplers;delete doc.extensionsUsed;
 doc.materials[0].pbrMetallicRoughness={baseColorFactor:[.5,.5,.5,1],metallicFactor:0,roughnessFactor:.8};
 asset=await new cc.GLTFLoader({directGGXMultiscatter:true}).parseAsync(makeGLB(doc,raw));inst=asset.instantiate();scene.addChild(inst.root);
 const r=inst.root.getComponentInChildren(cc.MeshRenderer),mat=r.getMaterialInstance(0);
 const diagnose=async()=>{const di=asset.instantiate();scene.addChild(di.root);const dr=di.root.getComponentInChildren(cc.MeshRenderer),d=debugMaterial(mat);r.enabled=false;dr.setMaterial(d.m,0);try{return await frame();}finally{di.dispose();r.enabled=true;d.m.destroy();d.e.destroy();}};
 const original=await frame();baker=await cc.createAirVoxelProbeBaker(app);let assetRejected=false;try{baker.attachMaterial(asset.materials[0]);}catch(e){assetRejected=e.code==='AIR_E_VOXEL_MATERIAL';}if(!assetRejected)throw Error('asset must explicitly reject macro no-op');detach=baker.attachMaterial(mat);
 const attached=await frame();
 const g1=await baker.start(input(false));const before=await frame();
 const step=await baker.advance(1);const partial=await frame();
 if(step.ready||baker.texture)throw Error('partial texture leaked');
 const ready=await baker.advance(1),tex1=baker.texture,atlas=await readAtlas(tex1);
 const lit=await frame();if(new URL(location.href).searchParams.has('capture'))(window.nativeShots??={})['open']=(await capture()).png;const sh=await diagnose();
 rows.push({name:'open',g1,assetRejected,original,attached,before,partial,step,ready,atlas,lit,sh});
 const g2=await baker.start(input(false));const invalidated=await frame(),oldStillBound=mat.getProperty('airVoxelProbeTex')===tex1;
 await baker.advance(1);let canceled=false;const pending=baker.advance(1);baker.invalidate();
 try{await pending;}catch(e){canceled=e.code==='AIR_E_VOXEL_CANCELED';if(!canceled)throw e;}
 rows.push({name:'cancel',g2,oldStillBound,invalidated,canceled,ready:baker.progress.ready,visible:baker.texture!==null});
 for(const [name,color] of [['black',[0,0,0]],['red-wall',[.8,.15,.05]]]){
 const generation=await baker.start(input(true,color)); const oldInvisible=await frame();const finished=await baker.advance();const values=await readAtlas(baker.texture);
 const lit=await frame();if(new URL(location.href).searchParams.has('capture'))(window.nativeShots??={})[name]=(await capture()).png;const sh=await diagnose();
 rows.push({name,generation,oldInvisible,finished,atlas:values,lit,sh});
 }
 const beforeDispose=baker.texture;detach();detach=undefined;const afterDetach=await frame();baker.dispose();const disposed=baker.progress;
 rows.push({name:'dispose',afterDetach,disposed,visible:baker.texture!==null,oldBound:mat.getProperty('airVoxelProbeTex')===beforeDispose});
 window.voxelReceipt={rows,errors,backend,adapter:gpu.adapterInfo};
}catch(e){window.voxelError=e.stack||String(e);window.voxelReceipt={rows,errors,backend};}
finally{detach?.();baker?.dispose();inst?.dispose();asset?.destroy();await app.close();}
