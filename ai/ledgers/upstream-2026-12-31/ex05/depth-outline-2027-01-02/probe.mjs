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
const builder = cc.rendering.getCustomPipeline('Custom'),
    g = cc.gfx,
    scene = new cc.Scene('EX05 native color/depth/shadow morphology');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const width=256,height=256;
const cameraNode=new cc.Node('camera');scene.addChild(cameraNode);cameraNode.setPosition(0,0,3);cameraNode.lookAt(cc.Vec3.ZERO);
const camera=cameraNode.addComponent(cc.Camera);camera.projection=cc.Camera.ProjectionType.ORTHO;camera.orthoHeight=1;camera.near=.1;camera.far=10;camera.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;camera.clearColor=new cc.Color(10,20,30,255);camera.visibility=cc.Layers.Enum.DEFAULT;camera.usePostProcess=true;
const target=new cc.RenderTexture();target.initialize({width,height});camera.targetTexture=target;const pp=cameraNode.addComponent(cc.postProcess.PostProcess);pp.global=false;camera.postProcess=pp;
const lightNode=new cc.Node('orthographic directional shadow');scene.addChild(lightNode);lightNode.setPosition(0,0,3);lightNode.lookAt(cc.Vec3.ZERO);const light=lightNode.addComponent(cc.DirectionalLight);light.shadowEnabled=true;light.shadowFixedArea=true;light.shadowOrthoSize=1;light.shadowNear=.1;light.shadowFar=10;light.shadowPcf=0;light.illuminance=10000;scene.globals.shadows.type=1;scene.globals.shadows.shadowMapSize=width;scene.globals.shadows.enabled=true;
// Independently authored quad with genuine two-joint glTF skin, original alpha-mask texture.
const basePositions=[[-.5,-.25,0],[.5,-.25,0],[.5,.25,0],[-.5,.25,0]],uvs=[[0,0],[1,0],[1,1],[0,1]],triangles=[[0,1,2],[0,2,3]];
const moving=[false,true,true,false],translation=[.25,.125,.2];
function doc(mask){
 const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
 const arrays=[new Float32Array(basePositions.flat()),new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),new Float32Array(uvs.flat()),new Uint16Array(moving.flatMap(x=>[+x,0,0,0])),new Float32Array(moving.flatMap(()=>[1,0,0,0])),new Float32Array([...identity,...identity]),new Uint16Array(triangles.flat())];
 let n=0;const views=arrays.map(a=>{const r={buffer:0,byteOffset:n,byteLength:a.byteLength};n+=a.byteLength;return r;});const bytes=new Uint8Array(n);arrays.forEach((a,i)=>bytes.set(new Uint8Array(a.buffer),views[i].byteOffset));
 const accessors=arrays.map((a,i)=>({bufferView:i,componentType:i===3||i===6?5123:5126,count:i===5?2:i===6?6:4,type:i===5?'MAT4':i===6?'SCALAR':i===2?'VEC2':i===3||i===4?'VEC4':'VEC3'}));accessors[0].min=[-.5,-.25,0];accessors[0].max=[.5,.25,0];
 const canvas=document.createElement('canvas');canvas.width=canvas.height=4;const ctx=canvas.getContext('2d'),im=ctx.createImageData(4,4);for(let y=0;y<4;y++)for(let x=0;x<4;x++)im.data.set([32,240,32,x>=2?0:255],(y*4+x)*4);ctx.putImageData(im,0,0);
 return JSON.stringify({asset:{version:'2.0',generator:'Air independently authored U06 skin/shadow fixture'},buffers:[{byteLength:bytes.length,uri:'data:application/octet-stream;base64,'+btoa(String.fromCharCode(...bytes))}],bufferViews:views,accessors,images:[{uri:canvas.toDataURL('image/png')}],samplers:[{magFilter:9728,minFilter:9728,wrapS:33071,wrapT:33071}],textures:[{sampler:0,source:0}],materials:[{alphaMode:mask?'MASK':'OPAQUE',alphaCutoff:.5,emissiveFactor:[0,.8,0],pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:1}}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,JOINTS_0:3,WEIGHTS_0:4},indices:6,material:0}]}],nodes:[{name:'Skin quad',mesh:0,skin:0},{name:'Base joint',children:[2]},{name:'Moving joint'}],skins:[{joints:[1,2],inverseBindMatrices:5,skeleton:1}],scenes:[{nodes:[0,1]}],scene:0});
}
const assets=[],instances=[];for(const i of [0,1]){assets[i]=await new cc.GLTFLoader().parseAsync(doc(!!i));instances[i]=assets[i].instantiate();scene.addChild(instances[i].root);instances[i].root.walk(n=>n.layer=cc.Layers.Enum.DEFAULT);}
const renderers=instances.map(i=>i.root.getComponentInChildren(cc.SkinnedMeshRenderer));if(renderers.some(x=>!x))throw Error('actual native skinned renderer missing');for(const r of renderers)r.shadowCastingMode=cc.MeshRenderer.ShadowCastingMode.ON;
const joints=instances.map(i=>i.root.getChildByName('Base joint__1')?.getChildByName('Moving joint__2'));if(joints.some(x=>!x))throw Error('actual glTF moving joint not found');instances[1].root.active=false;
// P2 user-authored outline prototype: ordinary color + explicit camera depth inputs.
// Reuses the stock DeferredTAA0 *layout*; no temporal processing, history write, or engine patch.
const template=data.find(x=>x.name==='pipeline/post-process/taa'),effect=new cc.EffectAsset();
effect.name='air-test-depth-outline-composite';
const tech=JSON.parse(JSON.stringify(template.techniques[0]));tech.passes=tech.passes.slice(0,1);
const shader=JSON.parse(JSON.stringify(template.shaders.find(x=>x.name===tech.passes[0].program)));
shader.name=effect.name+'|outline';shader.hash=(shader.hash^0x2e18053f)>>>0;tech.passes[0].program=shader.name;
const main=`void main () {
  ivec2 hi=textureSize(depthTex,0)-ivec2(1);
  ivec2 p=clamp(ivec2(v_uv*vec2(hi+ivec2(1))),ivec2(0),hi);
  bool occupied=texelFetch(depthTex,p,0).r<0.9999;
  bool border=false;
  for (int k=0;k<4;k++) {
    ivec2 o=k==0?ivec2(-1,0):k==1?ivec2(1,0):k==2?ivec2(0,-1):ivec2(0,1);
    border=border || texelFetch(depthTex,clamp(p+o,ivec2(0),hi),0).r<0.9999;
  }
  vec4 base=texture(inputTexture,v_uv);
  fragColor=(!occupied&&border)?vec4(1.0,0.125,0.0,1.0):base;
}`;
for(const lang of ['glsl3','glsl4']){
 const i=shader[lang].frag.lastIndexOf('void main () {');
 if(i<0)throw Error('stock layout shader entry missing');
 shader[lang].frag=shader[lang].frag.slice(0,i)+main;
}
delete shader.wgsl;
effect.shaders=[shader];effect.techniques=[tech];effect.onLoaded();
const material=new cc.Material();material.initialize({effectAsset:effect});
let mode='color',resources=[];
class DepthOutline extends cc.postProcess.BasePass{
 constructor(){super();this.name='AIRDepthOuterOutline';this.outputNames=['AIRDepthOutlineColor'];}
 checkEnable(c){return c===camera.camera&&mode==='outline';}
 render(c,ppl){
   const ctx=this.context,source=ctx.depthSlotName,input=this.lastPass?.slotName(c);
   if(!source||!input||!ppl.containsResource(source)||!ppl.containsResource(input))throw Error('AIR_OUTLINE_MISSING_INPUT '+source+' '+input);
   resources.push({mode,source,input,output:this.slotName(c)});
   ctx.clearBlack();ctx.material=material;ctx.addRenderPass('DeferredTAA0',this.name+this.getCameraUniqueID(c))
     .setPassInput(input,'inputTexture').setPassInput(source,'depthTex').addRasterView(this.slotName(c),g.Format.RGBA8).blitScreen(0).version();
 }
}
builder.insertPass(new DepthOutline(),cc.postProcess.ForwardTransparencyPass,'forward');
builder.insertPass(new DepthOutline(),cc.postProcess.ForwardTransparencySimplePass,'default');
app.run(scene);const clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();const gpu=backend==='webgpu'?cc.director.root.device.nativeDevice:null;
async function read(){if(!gpu)return target.readPixels();const bpr=Math.ceil(width*4/256)*256,b=gpu.createBuffer({size:bpr*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});try{const e=gpu.createCommandEncoder();e.copyTextureToBuffer({texture:target.getGFXTexture().gpuTexture.gpuTexture},{buffer:b,bytesPerRow:bpr,rowsPerImage:height},{width,height,depthOrArrayLayers:1});gpu.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);const r=new Uint8Array(b.getMappedRange()),out=new Uint8Array(width*height*4);for(let y=0;y<height;y++)out.set(r.subarray((height-1-y)*bpr,(height-1-y)*bpr+width*4),y*width*4);return out;}finally{b.destroy();}}
function bitmap(px,kind){const out=new Uint8Array(width*height);for(let i=0;i<out.length;i++)out[i]=kind==='color'?+(px[4*i+1]>70&&px[4*i+1]>2*px[4*i]):+(px[4*i]>127);return out;}
function bounds(b){let x0=width,x1=-1,y0=height,y1=-1,count=0;for(let i=0;i<b.length;i++)if(b[i]){const x=i%width,y=Math.floor(i/width);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);count++;}return{x0,x1,y0,y1,count};}
function diff(a,b){let changed=0,outside1=0;for(let i=0;i<a.length;i++){if(a[i]===b[i])continue;changed++;const x=i%width,y=Math.floor(i/width);let match=false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(x+dx>=0&&x+dx<width&&y+dy>=0&&y+dy<height&&b[(y+dy)*width+x+dx]===a[i])match=true;}if(!match)outside1++;}return{changed,outside1};}
const captures={},rows=[];
function png(px){const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d'),im=ctx.createImageData(width,height);for(let y=0;y<height;y++)im.data.set(px.subarray((height-1-y)*width*4,(height-y)*width*4),y*width*4);ctx.putImageData(im,0,0);return c.toDataURL('image/png').split(',')[1];}
function oracle(pose,angled,shadow,alphaMask){
 const verts=basePositions.map((p,j)=>p.map((v,k)=>v+(moving[j]?pose*translation[k]:0))).map(([x,y,z])=>[shadow&&angled ? .8*x-.6*z : x,y]);
 function inside(x,y){for(const idx of triangles){const [a,b,c]=idx.map(i=>verts[i]);const den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/den,v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/den,w=1-u-v;if(Math.min(u,v,w)>=-1e-7){const texU=u*uvs[idx[0]][0]+v*uvs[idx[1]][0]+w*uvs[idx[2]][0];return !alphaMask||texU<.5;}}return false;}
 const b=new Uint8Array(width*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++)b[y*width+x]=+inside((x+.5)*2/width-1,(y+.5)*2/height-1);return b;
}

function outer(mask){
 const out=new Uint8Array(mask.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*width+x;if(mask[i])continue;
  out[i]=+[[x-1,y],[x+1,y],[x,y-1],[x,y+1]].some(([u,v])=>u>=0&&u<width&&v>=0&&v<height&&mask[v*width+u]);
 }return out;
}
try{
 lightNode.setPosition(1.8,0,2.4);lightNode.lookAt(cc.Vec3.ZERO);
 for(const i of [0,1]){instances[1-i].root.active=false;instances[i].root.active=true;
  const label=i?'MASK':'OPAQUE';
  for(const [phase,pose] of [['rest',0],['deform',1],['reset',0]]){
   joints[i].setPosition(...translation.map(v=>pose*v));
   mode='color';await clock.step(1/60);const original=await read(),baseline=bitmap(original,'color');
   mode='outline';await clock.step(1/60);const px=await read(),error=cc.director.root.device.gl.getError();if(error)throw Error('native outline '+error);
   const wanted=outer(oracle(pose,false,false,!!i)),observed=new Uint8Array(wanted.length);let changedOuter=0,changedOther=0,maxOther=0;
   for(let j=0;j<wanted.length;j++){observed[j]=+(px[4*j]>200&&px[4*j+1]<130&&px[4*j+2]<70);let d=0;for(let k=0;k<4;k++)d=Math.max(d,Math.abs(px[4*j+k]-original[4*j+k]));if(d){if(wanted[j])changedOuter++;else{changedOther++;maxOther=Math.max(maxOther,d);}}}
   const a=diff(observed,wanted),b=diff(wanted,observed);
   captures[label+'-'+phase+'-color']=png(original);captures[label+'-'+phase+'-outline']=png(px);
   rows.push({label,phase,pose,joint:[joints[i].worldPosition.x,joints[i].worldPosition.y,joints[i].worldPosition.z],base:bounds(baseline),expected:bounds(wanted),actual:bounds(observed),delta:a,reverse:b,changedOuter,changedOther,maxOther,status:!a.changed&&!b.changed&&!changedOther&&changedOuter===bounds(wanted).count?'PASS':'FAIL'});
  }
 }
 window.cameraReceipt={rows,resources,captures,pass:rows.every(x=>x.status==='PASS')};
}catch(e){window.cameraError=e.stack||String(e);}finally{try{await clock.end();instances.forEach(i=>i.dispose());assets.forEach(a=>a.destroy());camera.targetTexture=null;target.destroy();material.destroy();const close=await app.close();window.cameraReceipt&&(window.cameraReceipt.closed=close.status);}catch(e){window.cameraError??=e.stack||String(e);}window.cameraDone=true;}
