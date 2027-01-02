import * as cc from '/build/cocosair.module.js';
const backend=new URL(location.href).searchParams.get('backend')||'webgl2';
const data = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of data) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: backend, pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
if (!cc.director.root.usesCustomPipeline) throw Error('Native Custom pipeline did not initialize');
if(backend==='webgpu'){
 const device=cc.director.root.device,glslang=device.glslang,compile=glslang.compileGLSL;
 glslang.compileGLSL=function(source,...rest){try{return compile.call(this,source,...rest);}catch(error){(window.cameraDiagnostics??=[]).push({stage:rest[0],source,error:String(error)});throw error;}};
 const native=device.nativeDevice,createShader=native.createShaderModule.bind(native),createPipeline=native.createRenderPipeline.bind(native),shaderTexts=new Map();
 native.createShaderModule=function(info){const module=createShader(info);shaderTexts.set(module,info.code);return module;};
 native.createRenderPipeline=function(info){const locations=info.vertex.buffers.flatMap(b=>b.attributes.map(a=>a.shaderLocation));if(locations.some(x=>x>=native.limits.maxVertexAttributes)){(window.cameraDiagnostics??=[]).push({stage:'vertex-pipeline-layout',locations,limit:native.limits.maxVertexAttributes,label:info.vertex.module.label,shader:shaderTexts.get(info.vertex.module),buffers:info.vertex.buffers});}return createPipeline(info);};
 const twgsl=device.twgsl,convert=twgsl.convertSpirV2WGSL;
 twgsl.convertSpirV2WGSL=function(...rest){try{return convert.apply(this,rest);}catch(error){(window.cameraDiagnostics??=[]).push({stage:'WGSL',error:String(error)});throw error;}};
}

const builder = cc.rendering.getCustomPipeline('Custom'),
    g = cc.gfx,
    scene = new cc.Scene('EX05 independent camera depth and AO');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const width = 96,
    height = 96,
    layerA = cc.Layers.Enum.DEFAULT,
    layerB = 1 << 5,
    layerUI = cc.Layers.Enum.UI_2D;
function camera(name, layer, priority, renderTarget = true) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(0, 0, 5);
    n.lookAt(cc.Vec3.ZERO);
    const c = n.addComponent(cc.Camera);
    c.projection = cc.Camera.ProjectionType.PERSPECTIVE;
    c.fov = 45;
    c.near = 0.1;
    c.far = 30;
    c.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    c.clearColor = new cc.Color(10, 20, 30, 255);
    c.visibility = layer;
    c.priority = priority;
    let rt;
    if (renderTarget) {
        rt = new cc.RenderTexture();
        rt.initialize({ width, height });
        c.targetTexture = rt;
        c.usePostProcess = true;
        const p = n.addComponent(cc.postProcess.PostProcess);
        p.global = false;
        c.postProcess = p;
    }
    return { node: n, cc: c, rt };
}
const a = camera('AO A', layerA, 0),
    b = camera('depth B', layerB, 1),
    ui = camera('UI only', layerUI, 2, false);
const ao = a.node.addComponent(cc.postProcess.HBAO);
ao.enabled = true;
ao.needBlur = true;
const uiRoot = new cc.Node('UI root');
uiRoot.layer = layerUI;
scene.addChild(uiRoot);
uiRoot.addComponent(cc.RenderRoot2D);
const label = new cc.Node('UI swatch');
label.layer = layerUI;
uiRoot.addChild(label);
const graphic = label.addComponent(cc.Graphics);
graphic.fillColor = new cc.Color(255, 0, 255, 255);
graphic.fillRect(-0.3, -0.3, 0.6, 0.6);
ui.cc.projection = cc.Camera.ProjectionType.ORTHO;
ui.cc.orthoHeight = 1;
const mesh = cc.utils.createMesh(cc.primitives.box());
function box(name, layer, x, y, z, sx, sy, sz, color) {
    const n = new cc.Node(name);
    n.layer = layer;
    scene.addChild(n);
    n.setPosition(x, y, z);
    n.setScale(sx, sy, sz);
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = mesh;
    const m = new cc.Material();
    m.initialize({ effectName: 'builtin-unlit' });
    m.setProperty('mainColor', new cc.Color(...color));
    r.setMaterial(m, 0);
    return n;
}
box('A near red', layerA, 0, 0, 1, 1.8, 1.8, 0.1, [240, 32, 32, 255]);
box('A adjacent geometry', layerA, 0.8, -0.3, 0.4, 1, 1.3, 0.3, [140, 32, 32, 255]);
// Fixed own glTF alpha MASK quad: opaque green left, transparent right.
function cutoutDoc(){
 const arrays=[new Float32Array([-.9,-.9,0,.9,-.9,0,.9,.9,0,-.9,.9,0]),new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),new Float32Array([0,0,1,0,1,1,0,1]),new Uint16Array([0,1,2,0,2,3])];let offset=0;const views=arrays.map(a=>{const v={buffer:0,byteOffset:offset,byteLength:a.byteLength};offset+=a.byteLength;return v;});const bytes=new Uint8Array(offset);arrays.forEach((a,i)=>bytes.set(new Uint8Array(a.buffer),views[i].byteOffset));const accessors=arrays.map((a,i)=>({bufferView:i,componentType:i===3?5123:5126,count:i===3?6:4,type:['VEC3','VEC3','VEC2','SCALAR'][i]}));accessors[0].min=[-.9,-.9,0];accessors[0].max=[.9,.9,0];
 const canvas=document.createElement('canvas');canvas.width=canvas.height=4;const ctx=canvas.getContext('2d');const im=ctx.createImageData(4,4);for(let y=0;y<4;y++)for(let x=0;x<4;x++)im.data.set([32,240,32,x<2?255:0],(y*4+x)*4);ctx.putImageData(im,0,0);
 return JSON.stringify({asset:{version:'2.0'},extensionsUsed:['KHR_materials_unlit'],buffers:[{byteLength:bytes.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...bytes))}],bufferViews:views,accessors,images:[{uri:canvas.toDataURL('image/png')}],samplers:[{magFilter:9728,minFilter:9728,wrapS:33071,wrapT:33071}],textures:[{sampler:0,source:0}],materials:[{alphaMode:'MASK',alphaCutoff:.5,doubleSided:false,extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index:0}}}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0});
}
const asset=await new cc.GLTFLoader().parseAsync(cutoutDoc()),cutout=asset.instantiate();scene.addChild(cutout.root);cutout.root.setPosition(0,0,-2);cutout.root.walk(n=>n.layer=layerB);
const requested=new Set(), requestLog=[];
const template=data.find(x=>x.name==='pipeline/post-process/hbao');
const depthEffect=new cc.EffectAsset();depthEffect.name='air-test-explicit-depth-consumer';const tech=JSON.parse(JSON.stringify(template.techniques[0]));tech.passes=tech.passes.slice(0,1);
const shader=JSON.parse(JSON.stringify(template.shaders.find(x=>x.name===tech.passes[0].program)));shader.name=depthEffect.name+'|diagnostic';shader.hash=(shader.hash^0x218a1122)>>>0;tech.passes[0].program=shader.name;
const main=/float ao = CalculateAO\(v_uv\);\s*fragColor = vec4\(ao, ao, ao, 1.0\);/;
if(!main.test(shader.glsl3.frag))throw Error('fixed source diagnostic replacement missing');
const diag='float d=texture(DepthTex,v_uv).r; float eye=3.0/(30.0-d*29.9); float v=clamp(eye/10.0,0.0,1.0); fragColor=vec4(v,v,v,1.0);';shader.glsl3.frag=shader.glsl3.frag.replace(main,diag);if(!main.test(shader.glsl4.frag))throw Error('fixed WebGPU diagnostic replacement missing');shader.glsl4.frag=shader.glsl4.frag.replace(main,diag);delete shader.wgsl;
depthEffect.shaders=[shader];depthEffect.techniques=[tech];depthEffect.onLoaded();const depthMaterial=new cc.Material();depthMaterial.initialize({effectAsset:depthEffect});
class DepthRequest extends cc.postProcess.BasePass{
 constructor(){super();this.name='AIRExplicitDepthRequest';this.outputNames=['AIRDepthRequestColor'];}
 checkEnable(camera){return requested.has(camera);}
 slotName(camera,index=0){return index===1?this.context.depthSlotName:super.slotName(camera,index);}
 render(camera,ppl){const ctx=this.context,source=ctx.depthSlotName;if(!source||!ppl.containsResource(source))throw Error('AIR_DEPTH_REQUEST_NO_SOURCE');requestLog.push({camera:camera.name,source,width:ctx.passViewport.width,height:ctx.passViewport.height});ctx.clearBlack();ctx.material=depthMaterial;ctx.addRenderPass('hbao-pass',this.name+this.getCameraUniqueID(camera)).setPassInput(source,'DepthTex').addRasterView(this.slotName(camera),g.Format.RGBA8).blitScreen(0).version();}
}
builder.insertPass(new DepthRequest(),cc.postProcess.ForwardTransparencyPass,'forward');
builder.insertPass(new DepthRequest(),cc.postProcess.ForwardTransparencySimplePass,'default');

let capture = [],
    current = null;
const orig = builder.renderCamera;
builder.renderCamera = function (cam, ppl) {
    const who = cam === a.cc.camera ? 'A' : cam === b.cc.camera ? 'B' : cam === ui.cc.camera ? 'UI' : 'other';
    const add = ppl.addRenderPass,
        own = Object.hasOwn(ppl, 'addRenderPass'),
        undo = [];
    function wrap(o, k, fn) {
        const had = Object.hasOwn(o, k),
            old = o[k];
        undo.push(() => {
            if (had) o[k] = old;
            else delete o[k];
        });
        o[k] = fn(old);
    }
    ppl.addRenderPass = function (w, h, layout, ...args) {
        const job = add.call(this, w, h, layout, ...args),
            rec = { who, layout, w, h, depth: [], colors: [], inputs: {} };
        capture.push(rec);
        wrap(
            job,
            'addDepthStencil',
            (old) =>
                function (resource, load, store, depth, stencil, clear) {
                    rec.depth.push({ resource, load, store, depth, stencil, clear });
                    return old.apply(this, arguments);
                },
        );
        wrap(
            job,
            'addRenderTarget',
            (old) =>
                function (resource, ...params) {
                    rec.colors.push(resource);
                    return old.call(this, resource, ...params);
                },
        );
        wrap(
            job,
            'addTexture',
            (old) =>
                function (resource, binding, ...params) {
                    rec.inputs[binding] = resource;
                    return old.call(this, resource, binding, ...params);
                },
        );
        undo.push(() => {
            rec.name = job.name;
        });
        return job;
    };
    try {
        return orig.call(this, cam, ppl);
    } finally {
        while (undo.length) undo.pop()();
        if (own) ppl.addRenderPass = add;
        else delete ppl.addRenderPass;
    }
};
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const gpu=backend==='webgpu'?cc.director.root.device.nativeDevice:null;
if(backend==='webgpu'&&!gpu)throw Error('native WebGPU unavailable');
async function read(rt){
 if(!gpu)return rt.readPixels();
 const w=rt.width,h=rt.height,bpr=Math.ceil(w*4/256)*256,b=gpu.createBuffer({size:bpr*h,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:rt.getGFXTexture().gpuTexture.gpuTexture},{buffer:b,bytesPerRow:bpr,rowsPerImage:h},{width:w,height:h,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);const raw=new Uint8Array(b.getMappedRange()),out=new Uint8Array(w*h*4);for(let y=0;y<h;y++)out.set(raw.subarray((h-1-y)*bpr,(h-1-y)*bpr+w*4),y*w*4);return out;}finally{b.destroy();}
}
async function colors(rt) {
    const pix = await read(rt),
        out = {
            red: 0,
            green: 0,
            bright: 0,
            center: Array.from(
                pix.slice((width * (height / 2) + width / 2) * 4, (width * (height / 2) + width / 2) * 4 + 4),
            ),
        };
    for (let i = 0; i < pix.length; i += 4) {
        out.red += pix[i] > 80 && pix[i] > pix[i + 1] * 2;
        out.green += pix[i + 1] > 80 && pix[i + 1] > pix[i] * 2;
        out.bright += pix[i] + pix[i + 1] + pix[i + 2] > 150;
    }
    return out;
}
async function frame() {
    capture = [];
    gpu?.pushErrorScope('validation');
    await clock.step(1 / 60);
    const graph = capture.slice(),
        A = await colors(a.rt),
        B = await colors(b.rt),
        error = gpu ? (await gpu.popErrorScope())?.message ?? 0 : cc.director.root.device.gl.getError();
    const forward = (who) => graph.find((x) => x.who === who && x.name?.startsWith('ForwardPass_'));
    const aoPasses = (who) =>
        graph.filter((x) => x.who === who && (x.name?.startsWith('CameraHBAO') || x.layout === 'hbao-pass'));
    return {
        graph,
        A,
        B,
        error,
        depthA: forward('A')?.depth[0],
        depthB: forward('B')?.depth[0],
        aoCounts: ['A', 'B', 'UI'].map((x) => aoPasses(x).length),
        aoDepth: aoPasses('A')
            .filter((x) => x.inputs.DepthTex)
            .map((x) => x.inputs.DepthTex),
    };
}
const rows=[];
const captures={};
async function masks(rt,kind){
 const px=await read(rt),out=new Uint8Array(width*height);for(let i=0;i<out.length;i++)out[i]=kind==='green'?+(px[i*4+1]>120&&px[i*4+1]>2*px[i*4]):+(px[i*4]<240&&Math.abs(px[i*4]-px[i*4+1])<=1&&Math.abs(px[i*4]-px[i*4+2])<=1);
 return {out,count:out.reduce((a,b)=>a+b,0),px};
}
async function save(name,rt){const p=await read(rt),out=new Uint8ClampedArray(p.length);for(let y=0;y<height;y++)out.set(p.subarray((height-1-y)*width*4,(height-y)*width*4),y*width*4);const c=document.createElement('canvas');c.width=width;c.height=height;c.getContext('2d').putImageData(new ImageData(out,width,height),0,0);captures[name]=c.toDataURL('image/png').split(',')[1];}
function equivalence(color,depth){let changed=0,over1=0;for(let i=0;i<color.out.length;i++){if(color.out[i]===depth.out[i])continue;changed++;const x=i%width,y=Math.floor(i/width),other=color.out[i]?depth.out:color.out;let found=false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const a=x+dx,b=y+dy;if(a>=0&&a<width&&b>=0&&b<height&&other[b*width+a])found=true;}if(!found)over1++;}return {color:color.count,depth:depth.count,changed,over1};}
function graphChecks(f){const graph=f.graph,depths=['A','B'].map(w=>graph.filter(x=>x.who===w&&x.name?.startsWith('ForwardPass_')));const req=graph.filter(x=>x.name?.startsWith('AIRExplicitDepthRequest')),ao=graph.filter(x=>x.name?.startsWith('CameraHBAO'));return {forwardCounts:depths.map(x=>x.length),depthSlots:depths.map(x=>x[0]?.depth[0]?.resource),requests:req.map(x=>({who:x.who,resource:x.inputs.DepthTex})),aoCounts:['A','B','UI'].map(w=>ao.filter(x=>x.who===w).length),aoInputs:ao.filter(x=>x.inputs.DepthTex).map(x=>({who:x.who,resource:x.inputs.DepthTex})),error:f.error};}
const good=(g,requests,aoOn)=>g.forwardCounts.join(',')==='1,1'&&g.depthSlots[0]!==g.depthSlots[1]&&g.requests.map(x=>x.who).sort().join(',')===requests&&g.requests.every(x=>x.resource===g.depthSlots[x.who==='A'?0:1])&&g.aoInputs.every(x=>x.who==='A'&&x.resource===g.depthSlots[0])&&g.aoCounts.join(',')===(aoOn?'4,0,0':'0,0,0')&&!g.error;
try{
 b.cc.usePostProcess=false; // explicit user pass still works in stock default route.
 b.cc.camera.pipeline='default';
 const control=await frame(),controlMask=await masks(b.rt,'green');await save('cutout-color',b.rt);const g0=graphChecks(control);
 rows.push({name:'original native color-cutout control; AO only A',graph:g0,count:controlMask.count,status:good(g0,'',true)&&controlMask.count>200&&controlMask.count<1500?'PASS':'FAIL'});
 requested.add(b.cc.camera);const one=await frame(),d1=await masks(b.rt,'depth'),eq1=equivalence(controlMask,d1),g1=graphChecks(one);await save('cutout-depth',b.rt);const pixelAt=(x,y)=>Array.from(d1.px.subarray((y*width+x)*4,(y*width+x)*4+4));const depthSamples={opaque:pixelAt(40,48),clear:pixelAt(80,48),expectedOpaque:Math.round(7/10*255)};const depthValueOK=depthSamples.opaque.slice(0,3).every(v=>Math.abs(v-depthSamples.expectedOpaque)<=1)&&depthSamples.clear.every(v=>v===255);
 rows.push({name:'explicit B depth uses default view and one native writer; color/depth cutout silhouette',graph:g1,equivalence:eq1,depthSamples,status:good(g1,'B',true)&&eq1.over1===0&&d1.count>200&&depthValueOK?'PASS':'FAIL'});
 requested.add(a.cc.camera);const both=await frame(),g2=graphChecks(both),d2=await masks(b.rt,'depth'),eq2=equivalence(controlMask,d2);await save('A-depth-with-AO',a.rt);
 rows.push({name:'A explicit depth and HBAO share one writer; B independent, UI absent',graph:g2,equivalence:eq2,status:good(g2,'A,B',true)&&eq2.over1===0?'PASS':'FAIL'});
 ao.enabled=false;const off=await frame(),g3=graphChecks(off);const aOff=await read(a.rt),bOff=await read(b.rt);
 rows.push({name:'disabling shared effect does not cancel explicit A or B depth',graph:g3,status:good(g3,'A,B',false)&&(await masks(b.rt,'depth')).count===d2.count?'PASS':'FAIL'});
 b.cc.priority=0;a.cc.priority=1;const reverse=await frame(),g4=graphChecks(reverse),aRev=await read(a.rt),bRev=await read(b.rt);let diff=0;for(let i=0;i<aRev.length;i++)diff+=aRev[i]!==aOff[i];for(let i=0;i<bRev.length;i++)diff+=bRev[i]!==bOff[i];
 rows.push({name:'reversed camera order preserves both native explicit depth images',graph:g4,diff,status:good(g4,'A,B',false)&&diff===0?'PASS':'FAIL'});
 requested.clear();const release=await frame(),g5=graphChecks(release),controlAgain=await masks(b.rt,'green'),eq5=equivalence(controlMask,controlAgain);
 rows.push({name:'retire explicit requests, original cutout color restored',graph:g5,equivalence:eq5,status:good(g5,'',false)&&eq5.changed===0?'PASS':'FAIL'});
 window.cameraReceipt={rows,captures,requestLog,backend,nativeWebGPU:!!gpu};
}catch(e){window.cameraError=e.stack||String(e);window.cameraReceipt={rows,captures,failed:true};}finally{builder.renderCamera=orig;clock.end();cutout.dispose();asset.destroy();a.rt.destroy();b.rt.destroy();mesh.destroy();depthMaterial.destroy();depthEffect.destroy();await app.close();window.cameraDone=true;}
