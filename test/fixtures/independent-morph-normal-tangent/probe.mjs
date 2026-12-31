import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    g = cc.gfx;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('Shared glTF geometry, independent morph normal and tangent');
scene.globals.ambient.skyIllum=1200;
const lightNode=new cc.Node('asymmetric directional');scene.addChild(lightNode);lightNode.setRotationFromEuler(27,-39,0);lightNode.addComponent(cc.DirectionalLight).illuminance=38000;
const cameraNode = new cc.Node('camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(10, 20, 30, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 128, height: 128 });
camera.targetTexture = target;
// Authored single triangle. The two targets separately rotate an originally +Z
// normal toward +X and an originally +Y tangent toward +X. Both individual
// deformations retain an orthogonal tangent basis; tangent sign w remains +1.
function authoredGLTF(){
 const repeat=v=>new Float32Array([...v,...v,...v]);
 const arrays=[new Float32Array([-.18,-.18,0,.18,-.18,0,0,.18,0]),repeat([0,0,1]),repeat([0,1,0,1]),new Float32Array([0,0,0,1,1,.5]),repeat([.6,0,-.2]),repeat([1,-1,0]),new Uint16Array([0,1,2])];
 let offset=0;const views=arrays.map(a=>{const v={buffer:0,byteOffset:offset,byteLength:a.byteLength};offset+=a.byteLength;return v;});const bytes=new Uint8Array(offset);arrays.forEach((a,i)=>bytes.set(new Uint8Array(a.buffer),views[i].byteOffset));const types=['VEC3','VEC3','VEC4','VEC2','VEC3','VEC3','SCALAR'];const accessors=arrays.map((a,i)=>({bufferView:i,componentType:i===6?5123:5126,count:3,type:types[i]}));accessors[0].min=[-.18,-.18,0];accessors[0].max=[.18,.18,0];
 const c=document.createElement('canvas');c.width=c.height=2;const ctx=c.getContext('2d');const data=ctx.createImageData(2,2);for(let i=0;i<4;i++)data.data.set([204,128,230,255],i*4);ctx.putImageData(data,0,0);
 return JSON.stringify({asset:{version:'2.0',generator:'CocosAirJS authored independent morph N/T'},buffers:[{byteLength:bytes.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...bytes))}],bufferViews:views,accessors,images:[{uri:c.toDataURL('image/png')}],textures:[{source:0}],materials:[{normalTexture:{index:0},pbrMetallicRoughness:{baseColorFactor:[.65,.65,.65,1],metallicFactor:0,roughnessFactor:.6}}],meshes:[{weights:[0,0],primitives:[{attributes:{POSITION:0,NORMAL:1,TANGENT:2,TEXCOORD_0:3},indices:6,material:0,targets:[{NORMAL:4},{TANGENT:5}]}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0});
}
const asset=await new cc.GLTFLoader().parseAsync(authoredGLTF()),a=asset.instantiate(),b=asset.instantiate();scene.addChild(a.root);scene.addChild(b.root);a.root.setPosition(-.5,0,0);b.root.setPosition(.5,0,0);
const ra=a.root.getComponentInChildren(cc.MeshRenderer),rb=b.root.getComponentInChildren(cc.MeshRenderer),original=asset.materials[0];
app.run(scene);const clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();
const rows=[],owned=[];let aDisposed=false;
function debugMaterial(kind){
 const src=original.effectAsset,effect=new cc.EffectAsset();effect.name='air-morph-diagnostic-'+kind;effect.shaders=JSON.parse(JSON.stringify(src.shaders));const tech=JSON.parse(JSON.stringify(src.techniques[0]));tech.passes=tech.passes.slice(0,1);
 const expr=kind==='normal'?'vec4(normalize(v_normal)*0.5+0.5,1.0)':kind==='tangent'?'vec4(normalize(v_tangent.xyz)*0.5+0.5,(v_tangent.w+1.0)*0.5)':'vec4(normalize(s.normal)*0.5+0.5,1.0)';
 let patches=0;for(const sh of effect.shaders){const old=sh.name;sh.name=effect.name+'|'+old;sh.hash=(sh.hash^0x42ff1671^(kind==='normal'?1:kind==='tangent'?2:3))>>>0;for(const l of ['glsl1','glsl3','glsl4'])if(sh[l]){const f=sh[l].frag;sh[l].frag=f.replace(/CCFragOutput\(color\)/g,()=>{patches++;return expr;});}for(const p of tech.passes)if(p.program===old)p.program=sh.name;}
 if(!patches)throw Error('diagnostic must replace actual physical fragment output');
 effect.techniques=[tech];effect.onLoaded();const m=new cc.Material();m.initialize({effectAsset:effect,defines:{...original.passes[0].defines}});for(const key of Object.keys(tech.passes[0].properties||{})){const v=original.getProperty(key);if(v!==undefined&&v!==null)m.setProperty(key,v);}owned.push(m,effect);return m;
}
async function pixels() {
    if (dev.gl) return target.readPixels();
    const gpu = dev.nativeDevice,
        read = gpu.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: target.getGFXTexture().gpuTexture.gpuTexture },
            { buffer: read, bytesPerRow: 512, rowsPerImage: 128 },
            { width: 128, height: 128, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([e.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        return new Uint8Array(read.getMappedRange()).slice();
    } finally {
        read.destroy();
    }
}

const normalize=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
const decoded=p=>normalize(p.slice(0,3).map(v=>v/127.5-1));
const angle=(a,b)=>Math.acos(Math.max(-1,Math.min(1,a.reduce((s,v,i)=>s+v*b[i],0))))*180/Math.PI;
const expectedN=[0,0,1],expectedT=[0,1,0],morphedN=[.6,0,.8],morphedT=[1,0,0];
async function sample(name,save=false){
 await clock.step(1/60);await clock.step(1/60);const bytes=await pixels(),points=[32,96].map(x=>Array.from(bytes.slice((64*128+x)*4,(64*128+x)*4+4)));
 if(save){window.morphFrames??={};window.morphFrames[name]=Array.from(bytes);}
 return points;
}
function expectDirections(name,actual,expected){const errors=actual.map((p,i)=>angle(decoded(p),normalize(expected[i])));rows.push({name,actual,expected,errors,status:errors.every(e=>e<1)&&actual.every(p=>p[3]===255)?'PASS':'FAIL'});}
function bind(m){ra.setMaterial(m,0);rb.setMaterial(m,0);}
try{
 dev.nativeDevice?.pushErrorScope('validation');
 const shared=ra.mesh===rb.mesh;ra.setWeights([0,0],0);rb.setWeights([0,0],0);const lit0=await sample('lit-base',true);
 ra.setWeights([1,0],0);rb.setWeights([0,1],0);const lit1=await sample('lit-morphed',true);
 const delta=lit1.map((p,i)=>p.slice(0,3).reduce((s,v,j)=>s+Math.abs(v-lit0[i][j]),0));
 rows.push({name:'actual unmodified PBR lit normal and tangent responses',shared,lit0,lit1,delta,status:shared&&delta.every(v=>v>3)&&lit1.every(p=>p[3]===255)?'PASS':'FAIL'});
 const normal=debugMaterial('normal'),tangent=debugMaterial('tangent');
 bind(normal);expectDirections('normal A deforms, B unchanged',await sample('normal-a',true),[morphedN,expectedN]);
 bind(tangent);expectDirections('tangent B deforms, A unchanged; preserved sign',await sample('tangent-b',true),[expectedT,morphedT]);
 ra.setWeights([0,0],0);rb.setWeights([1,0],0);bind(normal);expectDirections('normal resets A then B independently deforms',await sample('normal-b',true),[expectedN,morphedN]);
 ra.setWeights([0,1],0);rb.setWeights([0,0],0);bind(tangent);expectDirections('tangent switches to A independently',await sample('tangent-a',true),[morphedT,expectedT]);
 a.dispose();aDisposed=true;await clock.step(1/60);const final=await sample('retained',true);const error=angle(decoded(final[1]),expectedT);rows.push({name:'dispose A retains B tangent, shared mesh and true live pixels',final,error,status:rb.mesh.isValid&&error<1&&final[1][3]===255&&final[0].join(',')==='10,20,30,255'?'PASS':'FAIL'});
 const err=await dev.nativeDevice?.popErrorScope();if(err)throw Error(err.message);if(dev.gl?.getError())throw Error('native GL error');window.ktxReceipt={backend,rows};
}catch(e){window.ktxError=String(e.stack||e);}finally{clock.end();if(!aDisposed)a.dispose();b.dispose();for(const x of owned)x.destroy();asset.destroy();target.destroy();await app.close();window.morphDone=true;}
