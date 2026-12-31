import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend') || 'webgpu';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Authored POM and retroreflective plane'),
    cn = new cc.Node('Camera');
scene.globals.ambient.skyIllum = 0;
scene.globals.ambient.skyColor = new cc.Vec4(0, 0, 0, 1);
scene.globals.ambient.groundColor = new cc.Vec4(0, 0, 0, 1);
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
light.addComponent(cc.DirectionalLight).illuminance = 12000;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const fixture = await (await fetch('/fixture/plane.gltf')).json(),
    owned = [];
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
let seq = 0;
function debugMaterial(original, kind) {
    const effect = new cc.EffectAsset(),
        oldEffect = original.effectAsset;
    effect.name = 'air-aniso-oracle-' + ++seq;
    effect.shaders = JSON.parse(JSON.stringify(oldEffect.shaders));
    const tech = JSON.parse(JSON.stringify(oldEffect.techniques[0]));
    if(kind!=='additive'&&kind!=='ior-additive') tech.passes = tech.passes.slice(0, 1);
    const expr=kind==='ior-direct'?'vec4(specularContrib.r,0.0,NV,NL)':kind==='pom'?'vec4(airPomTrace,gl_FragCoord.z)':kind==='color'?'vec4(s.albedo.rgb,gl_FragCoord.z)':'vec4(specularContrib.r,airRetroWeight,NV,NL)';
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x117b0061 ^ seq) >>> 0;
        for (const lang of ['glsl1', 'glsl3', 'glsl4'])
            if (sh[lang]) {
                let frag = sh[lang].frag;
                if (!frag.includes('vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {')) continue;
                // Diagnostic-only: retain the production normal/tangent, loader uniforms, material, native vertex path and function. Capture inside actual direct shading.
                if(kind==='additive'||kind==='ior-additive'){
                    const at='vec4 CCStandardShadingAdditive (StandardSurface s, vec4 shadowPos) {';
                    if(!frag.includes(at)) throw Error('additive marker missing');
                    const head=frag.indexOf(at),tail=frag.slice(head),marker='float illum = 1.0;';
                    if(!tail.includes(marker))throw Error('point light loop anchor missing');
                    frag=(frag.slice(0,head)+tail.replace(marker,'airAddOracle += vec3(lspec.r,'+(kind==='additive'?'airRetroWeight':'0.0')+',1.0);\n'+marker));
                    if(kind==='additive')frag=frag.replace('float airRetroWeight=0.0;','float airRetroWeight=0.0;\nvec3 airAddOracle=vec3(0.0);');
                    else frag=frag.replace(/precision\s+\w+\s+float\s*;/,m=>m+'\nvec3 airAddOracle=vec3(0.0);');
                    sh[lang].frag=frag.replace(/CCFragOutput\(color\)/g,'vec4(airAddOracle,0.0)');continue;
                }
                if(kind==='pom'){sh[lang].frag=frag.replace(/CCFragOutput\(color\)/g,expr);continue;}
                const anchor = 'vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {';
                frag = frag.replace(anchor, 'vec4 airOracleResult=vec4(-1.0);\n' + anchor);
                const marker = kind==='ibl'?'float lightIntensity = cc_ambientSky.w;':'vec3 dirlightContrib = (diffuseContrib + specularContrib);';
                if (!frag.includes(marker)) throw Error('direct lighting marker absent');
                frag = frag.replace(marker, 'airOracleResult=' + (kind==='ibl'?'vec4(env,airRetroWeight)':expr) + ';\n' + marker);
                frag = frag.replace(/CCFragOutput\(color\)/g, 'airOracleResult');
                sh[lang].frag = frag;
            }
        for (const pass of tech.passes) if (pass.program === old) pass.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    owned.push(effect);
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const v = original.getProperty(key);
        if (v !== undefined && v !== null) m.setProperty(key, v);
    }
    return m;
}
function makeGLB(doc,bytes){
const j=new TextEncoder().encode(JSON.stringify(doc)),size=(j.length+3)&~3,result=new ArrayBuffer(28+size+bytes.length),v=new DataView(result),w=new Uint8Array(result);
v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,result.byteLength,true);v.setUint32(12,size,true);v.setUint32(16,0x4e4f534a,true);w.fill(32,20,20+size);w.set(j,20);v.setUint32(20+size,bytes.length,true);v.setUint32(24+size,0x004e4942,true);w.set(bytes,28+size);return result;
}
const POM='AIR_materials_parallax_occlusion',RETRO='KHR_materials_retroreflection', OWN='AIR_owned_normal_fixture';
const normalize=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const clamp=x=>Math.max(0,Math.min(1,x));
const N=[0,0,1],n=64;
const bytes=(f)=>new Uint8Array(Array.from({length:n*n},(_,i)=>f((i%n+.5)/n,(Math.floor(i/n)+.5)/n)).flat());
const height=(kind)=>bytes(x=>[kind==='white'?255:kind==='ramp'?Math.round(255*(.2+.6*x)):128,31,211,255]);
const color=bytes(x=>[Math.round(255*x),57,99,255]);
const normal=bytes(()=>[158,105,250,255]);
const mask=bytes(()=>[128,9,247,255]);
function build(opt) {
  const doc=JSON.parse(JSON.stringify(fixture)), raw=Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]),c=>c.charCodeAt(0));
  delete doc.buffers[0].uri; delete doc.materials[0].normalTexture; delete doc.materials[0].extensions;
  doc.textures=[];delete doc.images;doc.extensionsUsed=[];doc.extensionsRequired=[];
  const arrays=[],texture=(data)=>{let i=arrays.length;arrays.push(data);doc.textures.push({sampler:0,extensions:{[OWN]:{}}});return i;};
  const mat=doc.materials[0];mat.pbrMetallicRoughness={baseColorFactor:opt.kind==='retro'?[.22,.16,.10,1]:[1,1,1,1],metallicFactor:opt.kind==='retro'?1:0,roughnessFactor:opt.kind==='retro'?.35:.55};
  const prim=doc.meshes[0].primitives[0]; prim.attributes.TEXCOORD_1=prim.attributes.TEXCOORD_0;
  if (opt.omitTangent) delete prim.attributes.TANGENT;
  if(opt.kind==='pom'){
    const baseTex={index:texture(color),texCoord:opt.baseSet??0};mat.pbrMetallicRoughness.baseColorTexture=baseTex;
    if(opt.normal) mat.normalTexture={index:texture(normal),scale:1};
    if(opt.scale!==null) {
      const htex={index:texture(height(opt.height)),texCoord:opt.heightSet??0};
      if(opt.transform){htex.extensions={KHR_texture_transform:{offset:[.1,0],scale:[.8,1]}};doc.extensionsUsed.push('KHR_texture_transform');}
      mat.extensions={[POM]:{heightTexture:htex,heightScale:opt.scale,minLayers:8,maxLayers:32}};
      doc.extensionsUsed.push(POM);doc.extensionsRequired.push(POM);
    }
  } else if(opt.kind==='ior'){
    mat.pbrMetallicRoughness={baseColorFactor:[.22,.16,.10,1],metallicFactor:0,roughnessFactor:.35};
    if(opt.ior!==null){mat.extensions={KHR_materials_ior:{ior:opt.ior}};doc.extensionsUsed.push('KHR_materials_ior');doc.extensionsRequired.push('KHR_materials_ior');}
  } else if(opt.factor!==null){
    mat.extensions={[RETRO]:{retroreflectionFactor:opt.factor}};
    if(opt.map)mat.extensions[RETRO].retroreflectionTexture={index:texture(mask)};
    doc.extensionsUsed.push(RETRO);doc.extensionsRequired.push(RETRO);
  }
  if(arrays.length)doc.extensionsUsed.push(OWN);
  return {buffer:makeGLB(doc,raw),arrays};
}
function sampleRed(data,u) {
  let x=clamp(u)*n-.5,i=Math.floor(x),f=x-i,ix=Math.max(0,Math.min(n-1,i)),jx=Math.max(0,Math.min(n-1,i+1));
  return (data[4*ix]*(1-f)+data[4*jx]*f)/255;
}
const sRGB=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
function pomOracle(opt){
 const v=normalize(opt.view),shift=[v[0]*opt.scale/Math.max(v[2],.05),-v[1]*opt.scale/Math.max(v[2],.05)],data=height(opt.height);
 const recess=d=>1-sampleRed(data,opt.transform ? .1+.8*clamp(.5-shift[0]*d):.5-shift[0]*d);
 let lo=0,hi=1;
 if(recess(0)<=0)hi=0;
 else for(let i=0;i<40;i++){const m=(lo+hi)/2;if(m>=recess(m))hi=m;else lo=m;}
 const uv=shift.map(x=>clamp(.5-x*hi)),colorUV=(opt.baseSet??0)===(opt.heightSet??0)?uv[0]:.5;
 return {uv,depth:hi,color:sRGB(sampleRed(color,colorUV))};
}
function standardBRDF(v,l){
 const h=normalize(add(v,l)),alpha=.35**2,aa=alpha*alpha,nv=dot(N,v),nl=dot(N,l),nh=dot(N,h);
 const f=.22+(1-.22)*(1-clamp(dot(v,h)))**5;
 const D=aa/(Math.PI*(1+nh*nh*(aa-1))**2);
 const vis=.5/(nl*Math.sqrt(nv*nv+aa*(1-nv*nv))+nv*Math.sqrt(nl*nl+aa*(1-nl*nl)));
 return f*D*vis;
}
function retroOracle(opt){const v=normalize(opt.view),l=normalize(opt.light),vr=[-v[0],-v[1],v[2]],w=opt.factor*(opt.map?128/255:1);return {w,brdf:standardBRDF(v,l)*(1-w)+standardBRDF(vr,l)*w};}
async function render(opt) {
 const v=normalize(opt.view);cn.setPosition(...v.map(x=>5*x));cn.lookAt(cc.Vec3.ZERO);
 light.setPosition(...opt.light);light.lookAt(cc.Vec3.ZERO);
 const pointNodes=[]; const dir=light.getComponent(cc.DirectionalLight);dir.illuminance=(opt.points||opt.ibl)?0:12000;
 if(opt.points)for(const l of opt.points){const p=new cc.Node('point');scene.addChild(p);p.setPosition(...normalize(l).map(x=>x*2));const c=p.addComponent(cc.PointLight);c.range=8;c.luminousFlux=opt.kind==='ior'?300:12000;pointNodes.push(p);}
 if(opt.ibl){scene.globals.skybox.envmap=cube;scene.globals.skybox.envLightingType=1;scene.globals.ambient.skyIllum=12000;}
 else if(cube){scene.globals.skybox.envLightingType=0;scene.globals.ambient.skyIllum=0;}
 const {buffer,arrays}=build(opt),loader=new cc.GLTFLoader();
 loader.register(()=>({name:OWN,resolveTextureSource:async index=>({data:arrays[index],mimeType:'image/ktx2-decoded',width:n,height:n,format:cc.gfx.Format.RGBA8,compressed:false})}));
 const asset=await loader.parseAsync(buffer);owned.push(asset);
 const inst=asset.instantiate();scene.addChild(inst.root);const renderer=inst.root.getComponentInChildren(cc.MeshRenderer),material=asset.materials[0];
 const frame=async()=>{await clock.step(1/60);await clock.step(1/60);return center();};
 try{
  const row={...opt,lit:await frame(),effect:material.effectAsset.name,defines:material.passes[0].defines};
  if(new URL(location.href).searchParams.has('capture')&&['pom-no-extension','pom-oblique','pom-ramp','pom-mixed','retro-no-extension','retro-aligned','retro-mirror'].includes(opt.name)){const im=await capture();(window.nativeShots??={})[opt.name]=im.png;row.covered=im.covered;}
  if(opt.kind==='pom'){
    if(opt.scale>0){renderer.setMaterial(debugMaterial(material,'pom'),0);row.trace=await frame();row.oracle=pomOracle(opt);}
    renderer.setMaterial(debugMaterial(material,'color'),0);row.color=await frame();
  } else if(opt.kind==='ior'){
     renderer.setMaterial(debugMaterial(material,opt.points?'ior-additive':'ior-direct'),0);row.raw=await frame();
     row.F0=((1-(opt.ior??1.5))/(1+(opt.ior??1.5)))**2;
  } else if(opt.factor>0){
    const kind=opt.points?'additive':opt.ibl?'ibl':'retro';renderer.setMaterial(debugMaterial(material,kind),0);row.raw=await frame();
    row.oracle=opt.points?{brdf:opt.points.reduce((a,l)=>a+retroOracle({...opt,light:l}).brdf,0),count:opt.points.length}:opt.ibl?{env:[opt.factor,0,1-opt.factor],w:opt.factor}:retroOracle(opt);
  }
  return row;
 }finally{inst.dispose();for(const n of pointNodes)n.destroy();}
}
const lightingOnly=new URL(location.href).searchParams.has('lighting'),iorOnly=new URL(location.href).searchParams.has('ior');
let cube;
if(lightingOnly){
 cube=new cc.TextureCube('Owned red/right blue/left cube');cube.isRGBE=false;cube.setMipFilter(cc.TextureCube.Filter.NONE);
 const mip={};for(const side of ['right','left','top','bottom','front','back']){
  const col=side==='right'?[255,0,0,255]:side==='left'?[0,0,255,255]:[0,0,0,255];
  mip[side]=new cc.ImageAsset({_data:new Uint8Array(col),_compressed:false,width:1,height:1,format:cc.TextureCube.PixelFormat.RGBA8888});
 }
 cube.mipmaps=[mip];cube.setFilters(cc.TextureCube.Filter.NEAREST,cc.TextureCube.Filter.NEAREST);
}
const rows=[],px={kind:'pom',view:[.6,.25,.76],light:[.2,.1,.98],height:'flat',scale:.12},rx={kind:'retro',view:[.6,0,.8],light:[.6,0,.8],factor:1};
try{
 const ix={kind:'ior',view:[0,0,1],light:[0,0,1]};
 for(const opt of iorOnly ? [
 {...ix,name:'point-default-ior',ior:null,points:[[0,0,1]]},{...ix,name:'point-ior15',ior:1.5,points:[[0,0,1]]},{...ix,name:'point-ior20',ior:2,points:[[0,0,1]]},
 {...ix,name:'direct-ior15',ior:1.5},{...ix,name:'direct-ior20',ior:2},
 {...ix,name:'point-ior20-oblique',ior:2,points:[[.6,0,.8]]},
 {...ix,name:'point-ior20-two',ior:2,points:[[0,0,1],[.6,0,.8]]},{...ix,name:'point-ior20-reversed',ior:2,points:[[.6,0,.8],[0,0,1]]}
 ] : lightingOnly ? [
 {...rx,name:'point-aligned',points:[[.6,0,.8]]}, {...rx,name:'point-mirror',points:[[-.6,0,.8]]},
 {...rx,name:'point-two',points:[[.6,0,.8],[-.6,0,.8]]}, {...rx,name:'point-reversed',points:[[-.6,0,.8],[.6,0,.8]]},
 {...rx,name:'ibl-full',view:[.9,0,.43589],ibl:true}, {...rx,name:'ibl-half',view:[.9,0,.43589],factor:.5,ibl:true},
 ] : [
  {...px,name:'pom-no-extension',scale:null},{...px,name:'pom-disabled',scale:0},
  {...px,name:'pom-normal',view:[0,0,1]}, {...px,name:'pom-oblique',omitTangent:true}, {...px,name:'pom-white',height:'white'},
  {...px,name:'pom-ramp',height:'ramp'}, {...px,name:'pom-transformed',height:'ramp',transform:true},
  {...px,name:'pom-mixed',heightSet:0,baseSet:1},{...px,name:'pom-uv1',heightSet:1,baseSet:1},
  {...px,name:'pom-normal-map',normal:true},{...px,name:'pom-grazing',view:[.998,0,.06],scale:.2},
  {...rx,name:'retro-no-extension',factor:null},{...rx,name:'retro-default',factor:0},{...rx,name:'retro-aligned'},
  {...rx,name:'retro-mirror',light:[-.6,0,.8]},{...rx,name:'retro-half',factor:.5},
  {...rx,name:'retro-red-map',map:true},{...rx,name:'retro-oblique',view:[.3,.2,.9327],light:[-.2,.35,.91515],factor:.8},
 ]) {const r=await render(opt);rows.push(r);console.log(r.name,JSON.stringify(r));}
 window.pomRetroReceipt={backend,rows};
}catch(e){window.pomRetroError=e.stack||String(e);window.pomRetroReceipt={backend,rows};}
finally{await app.close();}
