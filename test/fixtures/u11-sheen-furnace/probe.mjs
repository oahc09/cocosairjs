import * as cc from '/build/cocosair.module.js';
const query = new URL(location.href).searchParams;
const backend = query.get('backend') || 'webgpu';
const panoramaOnly = query.get('panoramaOnly') === '1';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Independent cloth sheen IBL furnace'),
    cn = new cc.Node('Camera');
scene.globals.skybox.useHDR = false;
scene.globals.ambient.skyIllum = 1;
scene.globals.ambient.skyColor = new cc.Vec4(1, 1, 1, 1);
scene.globals.ambient.groundAlbedo = new cc.Vec4(1, 1, 1, 1);
scene.addChild(cn);
cn.setPosition(0.35, -0.21, 5);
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
const light = new cc.Node('Directional light');
scene.addChild(light);
const lp = [0.65, 0.12, 0.75];
light.setPosition(...lp);
light.lookAt(cc.Vec3.ZERO);
light.addComponent(cc.DirectionalLight).illuminance = 0;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const fixture = await (await fetch('/fixture/plane.gltf')).json();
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

const images = [],
    cubes = [];
function cube(value) {
    const c = new cc.TextureCube('Uniform ' + value + ' cubemap');
    c.isRGBE = false;
    c.setMipFilter(cc.TextureCube.Filter.NONE);
    const mip = {};
    for (const side of ['right', 'left', 'top', 'bottom', 'front', 'back']) {
        const image = new cc.ImageAsset({
            _data: new Uint8Array(typeof value==='number'?[value,value,value,255]:[...value[side],255]),
            _compressed: false,
            width: 1,
            height: 1,
            format: cc.TextureCube.PixelFormat.RGBA8888,
        });
        images.push(image);
        mip[side] = image;
    }
    c.mipmaps = [mip];
    c.setFilters(cc.TextureCube.Filter.NEAREST, cc.TextureCube.Filter.NEAREST);
    cubes.push(c);
    return c;
}
const white = cube(255),
    black = cube(0), colored=cube({right:[255,30,30],left:[20,200,40],top:[50,30,230],bottom:[210,30,170],front:[20,60,235],back:[220,220,20]});
scene.globals.skybox.envmap = white;
scene.globals.skybox.enabled = false;
scene.globals.skybox.envLightingType = 1;
scene.globals.ambient.skyIllum = 1;
scene.globals.ambient.skyColor = new cc.Vec4(1, 1, 1, 1);
scene.globals.ambient.groundAlbedo = new cc.Vec4(1, 1, 1, 1);
function documentFor(coat, alphaMode = 'OPAQUE') {
 const doc=JSON.parse(JSON.stringify(fixture));
 delete doc.materials[0].normalTexture;delete doc.materials[0].extensions;
 delete doc.textures;delete doc.images;delete doc.samplers;delete doc.extensionsUsed;delete doc.extensionsRequired;
 doc.materials[0].alphaMode=alphaMode;
 const alpha=alphaMode==='BLEND'?.5:alphaMode==='MASK'?.75:1;
 doc.materials[0].pbrMetallicRoughness={baseColorFactor:[1,1,1,alpha],metallicFactor:1,roughnessFactor:.6};
 const name='KHR_materials_sheen';doc.extensionsUsed=[name];doc.extensionsRequired=[name];doc.materials[0].extensions={[name]:{sheenColorFactor:[.8,.25,.1],sheenRoughnessFactor:.6}};
 if(coat){const layer='KHR_materials_clearcoat';doc.extensionsUsed.push(layer);doc.extensionsRequired.push(layer);doc.materials[0].extensions[layer]={clearcoatFactor:1,clearcoatRoughnessFactor:.6};}
 return JSON.stringify(doc);
}
const owned=[], environmentHandles=[];
async function nativeVariant(ibl,coat,alphaMode){
 const loader=new cc.GLTFLoader({...(ibl?{iblGGXMultiscatter:true}:{})});
 const asset=await loader.parseAsync(documentFor(coat,alphaMode));owned.push(asset);const inst=asset.instantiate();scene.addChild(inst.root);
 return {inst,renderer:inst.root.getComponentInChildren(cc.MeshRenderer),m:asset.materials[0]};
}
async function frame() {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    if (dev.gl) dev.gl.finish();
    else await dev.nativeDevice.queue.onSubmittedWorkDone();
    return center();
}
let seq = 0;
function rawVariant(original, observeAB = false) {
    // Diagnostic only: retain loaded effect, existing shaders, material properties and
    // shading functions verbatim; bypass only final CCFragOutput output transfer.
    const effect = new cc.EffectAsset(),
        parent = original.effectAsset;
    effect.name = 'white-furnace-linear-witness-' + ++seq;
    effect.shaders = JSON.parse(JSON.stringify(parent.shaders));
    const tech = JSON.parse(JSON.stringify(parent.techniques[0]));
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x144aa171 ^ seq) >>> 0;
        for (const language of ['glsl1', 'glsl3', 'glsl4']) {
            if (!sh[language]) continue;
            const orig = sh[language].frag;
            if (!observeAB) {
                sh[language].frag = orig.replace(/CCFragOutput\(color\)/g, 'color');
                continue;
            }
            const local = 'vec3 airCoatReflectance=clamp(airCoatSingle+airCoatMultiple,0.0,1.0);';
            if (!orig.includes(local)) continue;
            const head = 'vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {';
            if (!orig.includes(head)) throw Error('AB source witness anchor missing');
            sh[language].frag = orig
                .replace(head, 'vec4 airABWitness=vec4(0.0);\n' + head)
                .replace(local, local + '\nairABWitness=vec4(airCoatAB,airCoatReflectance.r,ccNV);')
                .replace(/CCFragOutput\(color\)/g, 'airABWitness');
        }
        for (const pass of tech.passes) if (pass.program === old) pass.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(effect, m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const v = original.getProperty(key);
        if (v !== undefined && v !== null) m.setProperty(key, v);
    }
    return m;
}
const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function view(nv, az) {
    const a = (az * Math.PI) / 180,
        r = 5 * Math.sqrt(1 - nv * nv);
    cn.setPosition(r * Math.cos(a), r * Math.sin(a), 5 * nv);
    cn.lookAt(cc.Vec3.ZERO);
}
function setCase(m, rough, metal) {
    m.setProperty('pbrParams', new cc.Vec4(1, rough, metal, 0.5));
}
async function pixelsPNG(){
 const tex=target.getGFXTexture(),w=65,h=65;let values;
 if(dev.gl){
  const gl=dev.gl,fbo=gl.createFramebuffer(),prev=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex.getTextureHandle(),0);
  values=new Float32Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,values);const e=gl.getError();
  gl.bindFramebuffer(gl.FRAMEBUFFER,prev);gl.deleteFramebuffer(fbo);if(e)throw Error('native full read '+e);
 }else{
  const gpu=dev.nativeDevice,bpr=Math.ceil(w*8/256)*256,b=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:tex.getTextureHandle()},{buffer:b,bytesPerRow:bpr,rowsPerImage:h},[w,h]);gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);
   const data=new Uint16Array(b.getMappedRange());values=new Float32Array(w*h*4);
   for(let y=0;y<h;y++)for(let j=0;j<w*4;j++)values[(h-1-y)*w*4+j]=half(data[y*bpr/2+j]);
  }finally{b.destroy();}
 }
 const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let j=0;j<w*4;j++)im.data[(h-1-y)*w*4+j]=Math.round(255*Math.max(0,Math.min(1,values[y*w*4+j])));
 ctx.putImageData(im,0,0);return c.toDataURL('image/png');
}
const rows=[],controls=[],shots={};
const err=(a,b)=>Math.max(...a.slice(0,3).map((v,i)=>Math.abs(v-b[i])));
function set(m,base,sheen,rough,coat,alpha=1){
 setCase(m,.6,0);m.setProperty('albedo',new cc.Vec4(base,base,base,alpha));m.setProperty('airSheen',new cc.Vec4(sheen*.8,sheen*.25,sheen*.1,rough));
 if(coat!==null){const old=m.getProperty('airClearcoat');m.setProperty('airClearcoat',new cc.Vec4(coat,.6,old.z,old.w));}
}
try{
 if(panoramaOnly){
  // Existing public 2:1 linear equirectangular input -> native explicit
  // RGBe cubemap/mip resource. This is NOT a direct sampler2D environment.
  const constant = {width:32,height:16,radiance:new Float32Array(32*16*3).fill(1)};
  const directional = {...constant,radiance:new Float32Array(32*16*3)};
  for(let y=0;y<16;y++)for(let x=0;x<32;x++){
   const phi=((x+.5)/32-.5)*Math.PI*2,theta=((y+.5)/16)*Math.PI;
   const dir=[Math.cos(phi)*Math.sin(theta),Math.cos(theta),Math.sin(phi)*Math.sin(theta)];
   const i=(y*32+x)*3;
   directional.radiance[i]=.15+.8*Math.max(0,dir[0]);
   directional.radiance[i+1]=.12+.75*Math.max(0,dir[1]);
   directional.radiance[i+2]=.08+.9*Math.max(0,dir[2]);
  }
  for(const [name,input] of [['white',constant],['directional',directional]]){
   const data=await cc.prefilterAirEnvironment(input,{source:'authored-panorama-'+name,faceSize:8,samples:64});
   const resource=cc.createAirPrefilteredEnvironment(data);
   environmentHandles.push({name,resource,mips:data.faces.length,
    byteLengths:data.faces.map(f=>Object.values(f).map(v=>v.length))});
  }
  for(const ibl of [false,true])for(const coatEnabled of [false,true])for(const alphaMode of ['OPAQUE','MASK','BLEND']){
   const {inst,renderer,m}=await nativeVariant(ibl,coatEnabled,alphaMode);
   const alpha=alphaMode==='BLEND'?.5:alphaMode==='MASK'?.75:1;
   const actualPass=m.passes[0],blend=actualPass.blendState.targets[0].blend;
   if(blend!==(alphaMode==='BLEND'))throw Error('actual glTF alpha mode state mismatch');
   for(const [env,tex] of [['cube-white',white],...environmentHandles.map(h=>['panorama-'+h.name,h.resource.texture])]){
    scene.globals.skybox.envmap=tex;
    for(const sheen of [0,1]){
     view(.6,0);set(m,.25,sheen,.4,coatEnabled?1:null,alpha);
     renderer.setSharedMaterial(m,0);const stored=await frame();
     if(stored.some(v=>!Number.isFinite(v)))throw Error('native panorama color non-finite');
     rows.push({ibl,coatEnabled,alphaMode,alpha,blend,env,sheen,stored});
     if(ibl&&sheen===1&&coatEnabled&&alphaMode!=='MASK'){
      shots[env+'-'+alphaMode]=await pixelsPNG();
     }
    }
   }
   inst.dispose();await clock.step();
  }
  scene.globals.skybox.envmap=white;
  const environments=environmentHandles.map(h=>({name:h.name,mips:h.mips,byteLengths:h.byteLengths,contract:h.resource.contract,format:h.resource.texture.getGFXTexture().format,isRGBE:h.resource.texture.isRGBE}));
  window.furnaceResult={backend,rows,controls,shots,environments};
 }else{
 for(const ibl of [false,true])for(const coatEnabled of [false,true]){
  const {inst,renderer,m}=await nativeVariant(ibl,coatEnabled),raw=rawVariant(m);
  if(!m.passes[0].defines.USE_AIR_SHEEN)throw Error('real sheen variant absent');
  for(const base of [0,1])for(const nv of [.2,.6,1])for(const rough of [.2,.6,1])for(const sheen of [0,1]){
   view(nv,0);for(const mat of [m,raw])set(mat,base,sheen,rough,coatEnabled?1:null);
   renderer.setSharedMaterial(m,0);const stored=await frame();renderer.setSharedMaterial(raw,0);const linear=await frame();
   const pairError=err(stored.map(v=>v*v),linear);if(pairError>.008||linear[3]<.99||linear.some(v=>!Number.isFinite(v)))throw Error('native sheen linear witness mismatch');
   rows.push({ibl,coatEnabled,base,nv,rough,sheen,stored,linear,pairError});
   if(base===0&&nv===.2&&rough===.6&&sheen===1){renderer.setSharedMaterial(m,0);await frame();shots['sheen-'+ibl+'-coat-'+coatEnabled]=await pixelsPNG();}
  }
  for(const env of ['colored','direct-only','black'])for(const sheen of [0,1]){
   scene.globals.skybox.envmap=env==='colored'?colored:black;scene.globals.ambient.skyIllum=env==='colored'?1:0;
   light.getComponent(cc.DirectionalLight).illuminance=env==='direct-only'?5000:0;
   view(.2,0);set(raw,0,sheen,.6,coatEnabled?1:null);renderer.setSharedMaterial(raw,0);
   controls.push({ibl,coatEnabled,env,sheen,linear:await frame()});
  }
  scene.globals.skybox.envmap=white;scene.globals.ambient.skyIllum=1;light.getComponent(cc.DirectionalLight).illuminance=0;
  inst.dispose();await clock.step();
 }
 window.furnaceResult={backend,rows,controls,shots};
 }
}catch(e){window.furnaceFailure=String(e.stack||e);window.furnacePartial={rows,controls,shots};throw e;}
finally{for(const x of owned.reverse())x.destroy();camera.targetTexture=null;target.destroy();scene.globals.skybox.envmap=null;environmentHandles.forEach(h=>h.resource.dispose());cubes.forEach(c=>c.destroy());images.forEach(i=>i.destroy());clock.end();await app.close();}
window.furnaceReady=true;
