import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend');
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    { Format, FormatFeatureBit } = cc.gfx;
const scene = new cc.Scene('Owned glTF tangent normal');
scene.globals.ambient.skyIllum = 9000;
scene.globals.ambient.skyColor = new cc.Vec4(0.5, 0.5, 0.5, 1);
const camNode = new cc.Node('camera');
scene.addChild(camNode);
camNode.setPosition(0, 0, 5);
camNode.lookAt(cc.Vec3.ZERO);
const camera = camNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.5;
camera.near = 0.1;
camera.far = 100;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(15, 17, 19, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 48, height: 48 });
camera.targetTexture = target;
const lightNode = new cc.Node('asymmetric sunlight');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(27, -39, 0);
lightNode.addComponent(cc.DirectionalLight).illuminance = 45000;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const must = (v, msg) => {
    if (!v) throw Error(msg);
};
const owned = [];
function makeGLB(doc) {
    const bytes = Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]), (c) => c.charCodeAt(0));
    delete doc.buffers[0].uri;
    const j = new TextEncoder().encode(JSON.stringify(doc)),
        size = (j.length + 3) & ~3,
        total = 28 + size + bytes.length;
    const raw = new ArrayBuffer(total),
        v = new DataView(raw),
        w = new Uint8Array(raw);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, total, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    w.fill(32, 20, 20 + size);
    w.set(j, 20);
    v.setUint32(20 + size, bytes.length, true);
    v.setUint32(24 + size, 0x004e4942, true);
    w.set(bytes, 28 + size);
    return raw;
}
const fixture = await (await fetch('/fixture/plane.gltf')).json();
const normalize = (p) => {
    const n = Math.hypot(...p);
    return p.map((v) => v / n);
};
const decode = (pixel) => normalize(pixel.slice(0, 3).map((v) => (2 * v) / 255 - 1));
const angle = (a, b) =>
    (Math.acos(
        Math.max(
            -1,
            Math.min(
                1,
                a.reduce((s, v, i) => s + v * b[i], 0),
            ),
        ),
    ) *
        180) /
    Math.PI;

const srgb=x=>((x/255+.055)/1.055)**2.4;
const slotBytes=[64,128,192,128],expectedSlots=[...slotBytes.slice(0,3).map(c=>Math.round(srgb(c)*255)),128];
const mk=(format,channels)=>{const data=new Uint8Array(16*channels.length);for(let i=0;i<16;i++)data.set(channels,i*channels.length);return {data,mimeType:'image/ktx2-decoded',width:4,height:4,format,compressed:false};};
function authored(mode,format,normFormat){
 const doc=JSON.parse(JSON.stringify(fixture)),m=doc.materials[0];doc.textures=[{sampler:0,extensions:{AIR_owned_combined_texture_fixture:{}}},{sampler:0,extensions:{AIR_owned_combined_texture_fixture:{}}}];doc.samplers=[{minFilter:9728,magFilter:9728,wrapS:33071,wrapT:33071}];m.normalTexture={index:1,scale:.5};m.pbrMetallicRoughness={baseColorFactor:[.6,.5,.4,1],metallicFactor:0,roughnessFactor:.6};delete m.extensions;delete doc.extensionsRequired;doc.extensionsUsed=['AIR_owned_combined_texture_fixture'];
 if(mode!=='absent'){doc.extensionsUsed.push('KHR_materials_specular');m.extensions={KHR_materials_specular:mode==='default'?{specularFactor:1,specularColorFactor:[1,1,1]}:{specularFactor:.6,specularColorFactor:[.8,.7,.6],specularTexture:{index:0},specularColorTexture:{index:0}}};}
 return new cc.GLTFLoader().register(()=>({name:'AIR_owned_combined_texture_fixture',resolveTextureSource:async index=>index===0?mk(format,slotBytes):mk(normFormat,normFormat===Format.RG8?[204,89]:[204,89,222,255])})).parseAsync(makeGLB(doc));
}
let debugSeq = 0;
function debugMaterial(original, kind) {
    // Diagnostic instrumentation of the actual glTF-generated shader: only replace the final
    // output expression, leaving texture selection, normal decoding, scale, handedness and surf untouched.
    const effect = new cc.EffectAsset(),
        originalEffect = original.effectAsset;
    effect.name = 'air-owned-normal-debug-' + ++debugSeq;
    effect.shaders = JSON.parse(JSON.stringify(originalEffect.shaders));
    const tech = JSON.parse(JSON.stringify(originalEffect.techniques[0]));
    tech.passes = tech.passes.slice(0, 1);
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x4f102911 ^ debugSeq) >>> 0;
        for (const l of ['glsl1', 'glsl3', 'glsl4'])
            if (sh[l]) {
                let frag = sh[l].frag;
                // Both instrumented views are linear values encoded directly in the rgba8 target (no tone map).
                const expr = kind === 'slots' ? 'vec4(airSpecColor, airSpecScale)' : 'vec4(normalize(s.normal) * 0.5 + 0.5, 1.0)';
                frag = frag.replace(/CCFragOutput\(color\)/g, expr);
                sh[l].frag = frag;
            }
        for (const p of tech.passes) if (p.program === old) p.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    owned.push(effect);
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const val = original.getProperty(key);
        if (val !== undefined && val !== null) m.setProperty(key, val);
    }
    return m;
}
async function center() {
    const native = target.getGFXTexture();
    if (dev.gl) {
        const px = target.readPixels(24, 24, 1, 1);
        must(px && dev.gl.getError() === 0, 'native GL readback');
        return Array.from(px);
    }
    const gpu = dev.nativeDevice,
        buf = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const enc = gpu.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: native.gpuTexture.gpuTexture, origin: { x: 24, y: 24, z: 0 } },
            { buffer: buf, bytesPerRow: 256 },
            { width: 1, height: 1, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        return Array.from(new Uint8Array(buf.getMappedRange(), 0, 4));
    } finally {
        buf.destroy();
    }
}

const all=[];
const pixels=async()=>{await clock.step(1/60);await clock.step(1/60);return center();};
const approx=(a,b,t=2)=>a.every((v,i)=>Math.abs(v-b[i])<=t);
async function test(mode,format,normFormat){
 const asset=await authored(mode,format,normFormat);owned.push(asset);let a=asset.instantiate(),b=null;scene.addChild(a.root);const material=asset.materials[0],renderer=a.root.getComponentInChildren(cc.MeshRenderer);
 try{
   const lit=await pixels(),textureStorage=asset.textures.map(t=>t.getGFXTexture()?.format);if(mode==='combined'){
      const slotsSame=material.getProperty('specularMap')===asset.textures[0]&&material.getProperty('specularColorMap')===asset.textures[0];
      renderer.setMaterial(debugMaterial(material,'slots'),0);const slots=await pixels();
      renderer.setMaterial(debugMaterial(material,'normal'),0);const normal=await pixels();const xy=[204/127.5-1,89/127.5-1],z=normFormat===Format.RG8?Math.sqrt(1-xy[0]**2-xy[1]**2):222/127.5-1,wantN=normalize([.5*xy[0],.5*xy[1],z]),degrees=angle(decode(normal),wantN);
      b=asset.instantiate();scene.addChild(b.root);a.dispose();a=null;const peer=await pixels();
      return {mode,format,normFormat,lit,slots,expectedSlots,slotsSame,normal,degrees,peer,textureStorage,peerTextureValid:asset.textures.every(t=>t.isValid),status:slotsSame&&approx(slots,expectedSlots)&&degrees<2&&approx(peer,lit)&&asset.textures.every(t=>t.isValid)?'PASS':'FAIL'};
   }
   return {mode,format,normFormat,lit,textureStorage,status:'PASS'};
 }finally{a?.dispose();b?.dispose();}
}
try{
 dev.nativeDevice?.pushErrorScope('validation');
 for(const f of [Format.RGBA8,Format.SRGB8_A8])for(const nf of [Format.RGBA8,Format.RG8])all.push(await test('combined',f,nf));
 all.push(await test('absent',Format.RGBA8,Format.RG8));all.push(await test('default',Format.RGBA8,Format.RG8));
 const control=all[0],defaults=all.slice(-2);const compare={combinedAllMatch:all.slice(0,4).every(r=>approx(r.lit,control.lit,4)&&approx(r.slots,expectedSlots)),defaultExact:JSON.stringify(defaults[0].lit)===JSON.stringify(defaults[1].lit)};
 const err=await dev.nativeDevice?.popErrorScope();if(err)throw Error(err.message);if(dev.gl?.getError())throw Error('native GL error');
 window.ktxReceipt={backend,rows:all,compare};
}catch(e){window.ktxError=String(e.stack||e);window.ktxReceipt={backend,rows:all};}finally{clock.end();for(const a of owned.reverse())a.destroy();target.destroy();await app.close();window.comboDone=true;}
