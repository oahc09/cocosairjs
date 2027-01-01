import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend') || 'webgpu';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Independent clearcoat-layer IBL furnace'),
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
function documentFor(coat) {
 const doc=JSON.parse(JSON.stringify(fixture));
 delete doc.materials[0].normalTexture;delete doc.materials[0].extensions;
 delete doc.textures;delete doc.images;delete doc.samplers;delete doc.extensionsUsed;delete doc.extensionsRequired;
 doc.materials[0].pbrMetallicRoughness={baseColorFactor:[1,1,1,1],metallicFactor:1,roughnessFactor:.6};
 if(coat){const name='KHR_materials_clearcoat';doc.extensionsUsed=[name];doc.extensionsRequired=[name];doc.materials[0].extensions={[name]:{clearcoatFactor:1,clearcoatRoughnessFactor:.6}};}
 return JSON.stringify(doc);
}
const owned=[];
async function nativeVariant(ibl,coat){
 const loader=new cc.GLTFLoader({...(ibl?{iblGGXMultiscatter:true}:{})});
 const asset=await loader.parseAsync(documentFor(coat));owned.push(asset);const inst=asset.instantiate();scene.addChild(inst.root);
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
const rows=[], controls=[], calibration=[], shots={};
let comparisons=[];
const err=(x,y)=>Math.max(...x.slice(0,3).map((v,i)=>Math.abs(v-y[i])));
function setCoat(m,f,r){
 const old=m.getProperty('airClearcoat');
 m.setProperty('airClearcoat',new cc.Vec4(f,r,old.z,old.w));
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
try{
 if(new URL(location.href).searchParams.has('coatWitness')){
  const {inst,renderer,m}=await nativeVariant(true,true),witness=rawVariant(m,true),witnesses=[];
  renderer.setSharedMaterial(witness,0);
  for(const nv of [1,.2])for(const rough of [.2,.6,1]){
   view(nv,0);setCase(witness,.6,1);setCoat(witness,1,rough);const rgba=await frame();witnesses.push({nv,rough,rgba});
  }
  inst.dispose();await clock.step();window.furnaceResult={backend,witnesses};
 }else{
 for(const ibl of [false,true]){
  const {inst,renderer,m}=await nativeVariant(ibl,true),raw=rawVariant(m);
  if(!m.passes[0].defines.USE_AIR_CLEARCOAT)throw Error('actual clearcoat variant absent');
  const set=(metal, strength, rough)=>{for(const mat of [m,raw]){setCase(mat,.6,metal);setCoat(mat,strength,rough);}};
  scene.globals.ambient.skyIllum=0;
  for(const mat of [m,raw])mat.setProperty('emissive',new cc.Vec4(.25,.5,.75,1));
  set(1,0,.6);view(1,0);
  renderer.setSharedMaterial(m,0);const stored=await frame();
  renderer.setSharedMaterial(raw,0);const linear=await frame();
  const ref=[.25,.5,.75],linearError=err(linear,ref),gamma2Error=err(stored.map(v=>v*v),ref);
  calibration.push({ibl,stored,linear,linearError,gamma2Error});
  if(Math.max(linearError,gamma2Error)>.004)throw Error('independent output calibration failed');
  for(const mat of [m,raw])mat.setProperty('emissive',new cc.Vec4(0,0,0,1));
  scene.globals.ambient.skyIllum=1;scene.globals.skybox.envmap=white;
  for(const metal of [0,.5,1])for(const nv of [1,.2])for(const strength of [0,.5,1])for(const rough of strength===0?[.6]:[.2,.6,1]){
   set(metal,strength,rough);view(nv,0);renderer.setSharedMaterial(m,0);const start=performance.now(),native=await frame();
   const wall=performance.now()-start;renderer.setSharedMaterial(raw,0);const linear=await frame();
   const pairError=err(native.map(v=>v*v),linear);
   if(pairError>.008||linear[3]<.99||linear.some(v=>!Number.isFinite(v)))throw Error('native linear mismatch '+JSON.stringify({ibl,metal,nv,strength,rough,native,linear,pairError}));
   rows.push({ibl,metal,nv,strength,rough,native,linear,pairError,wall});
   if(metal===1&&strength===1&&rough===.6){renderer.setSharedMaterial(m,0);await frame();shots['white-'+ibl+'-'+nv]=await pixelsPNG();}
  }
  // Directional irregular environment and direct-only controls, with no white normalization.
  for(const env of ['colored','black','direct-only'])for(const strength of [0,1]){
   scene.globals.skybox.envmap=env==='colored'?colored:black;
   scene.globals.ambient.skyIllum=env==='colored'?1:0;
   light.getComponent(cc.DirectionalLight).illuminance=env==='direct-only'?5000:0;
   set(1,strength,.6);view(.6,0);renderer.setSharedMaterial(raw,0);const linear=await frame();
   controls.push({ibl,env,strength,linear});
   if(env==='colored'){renderer.setSharedMaterial(m,0);await frame();shots['colored-'+ibl+'-'+strength]=await pixelsPNG();}
  }
  light.getComponent(cc.DirectionalLight).illuminance=0;
  scene.globals.ambient.skyIllum=1;scene.globals.skybox.envmap=white;
  inst.dispose();await clock.step();
 }
 // Genuine no-coat material at the same witness state verifies clearcoat factor zero.
 for(const ibl of [false,true]){
  const {inst,renderer,m}=await nativeVariant(ibl,false),raw=rawVariant(m);
  for(const metal of [0,.5,1])for(const nv of [1,.2]){
   setCase(raw,.6,metal);view(nv,0);renderer.setSharedMaterial(raw,0);
   comparisons.push({ibl,metal,nv,linear:await frame()});
  }
  inst.dispose();await clock.step();
 }
 window.furnaceResult={backend,rows,controls,calibration,comparisons,shots,whiteFaces:6,format:'RGBA16F',directIlluminance:light.getComponent(cc.DirectionalLight).illuminance,ambientIlluminance:scene.globals.ambient.skyIllum};
 }
}catch(e){window.furnaceFailure=String(e.stack||e);window.furnacePartial={rows,controls,calibration,comparisons,shots};throw e;}
finally{for(const x of owned.reverse())x.destroy();camera.targetTexture=null;target.destroy();scene.globals.skybox.envmap=null;
 cubes.forEach(c=>c.destroy());images.forEach(i=>i.destroy());clock.end();await app.close();}
window.furnaceReady=true;
