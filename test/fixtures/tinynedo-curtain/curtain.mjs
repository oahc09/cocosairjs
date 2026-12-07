import { TinyNedoWebGPUSolver } from './vendor/engine.mjs';
import { buildClothGrid } from './vendor/mesh.mjs';

export const grid = 33;
export const dimensions = Object.freeze({ width: 1.62, height: 1.48, top: 1.93 });
export const fixedSphere = Object.freeze([0.15, 1.02, -0.12, 0.35]);
export const physicsOptions = Object.freeze({
  dt: 1/60, substeps: 2, iterations: 4, floorY: 0, damping: 0.8,
  enableEE: true, windDrag: 0.45, windLift: 0.45,
});
const tasks = [
  ['physics','physics_grad.wgsl'], ['tet','tet_grad.wgsl'], ['nedo','tiny_nedo_v2.wgsl'],
  ['superV3','tiny_nedo_v3_super.wgsl'], ['dat','planar_dat.wgsl'], ['normals','normals.wgsl'],
];
async function asset(name, signal) {
  const res = await fetch(new URL(name,import.meta.url),{signal});
  if(!res.ok)throw new Error('Missing tinyNeDO asset: '+name);
  return res.text();
}
const fetchAssets = async signal => {
  const list = await Promise.all(tasks.map(async ([k,file])=>[k,await asset('vendor/shaders/'+file,signal)]));
  const [encoded,render,pickShader]=await Promise.all([
    asset('vendor/weights/tiny_nedo_v3_w32.f32.bin.b64',signal),asset('curtain.wgsl',signal),asset('pick.wgsl',signal),
  ]);
  const raw=atob(encoded.trim());
  if(raw.length!==53536)throw new Error('Wrong tinyNeDO v3 FP32 weight length');
  const bytes=Uint8Array.from(raw,x=>x.charCodeAt(0));
  return {shaders:Object.fromEntries(list),weights:bytes.buffer,render,pickShader};
};

const deviceSessions=new WeakMap();
function watchLoss(device,dispose){
  let sessions=deviceSessions.get(device);
  if(!sessions){
    sessions=new Set();deviceSessions.set(device,sessions);
    void device.lost.then(()=>{for(const release of sessions)release();sessions.clear();});
  }
  sessions.add(dispose);return ()=>sessions.delete(dispose);
}
export async function createCurtain(owner,{format,signal}={}) {
  const gpu=owner?.nativeDevice;
  if(!gpu || typeof gpu.createComputePipeline!=='function')throw new Error('AIR WebGPU required (no fallback)');
  const {shaders,weights,render,pickShader}=await fetchAssets(signal);
  signal?.throwIfAborted();
  if(owner.nativeDevice!==gpu)throw new Error('AIR WebGPU device changed during initialization');
  const mesh=buildClothGrid(grid,grid,dimensions.width,dimensions.height,{
    origin:[0,dimensions.top,0],pinMask:(_x,_y,_z,i)=>i<grid,
  });
  const resources=new Set();
  let lastSphere=fixedSphere, depth=null, destroyed=false, frameCount=0, renderFrames=0;
  const track=b=>resources.add(b);
  const make=(size,usage,label)=>{const b=gpu.createBuffer({size,usage,label});track(b);return b;};
  const dispose=()=>{
    if(destroyed)return;
    destroyed=true;signal?.removeEventListener('abort',dispose);
    unwatch?.();
    for(const r of resources)r.destroy();
    resources.clear();depth=null;
  };
  const active=()=>{
    if(destroyed || owner.nativeDevice!==gpu)throw new Error('AIR cloth is disposed or device unavailable');
  };
  let api, err, unwatch;
  gpu.pushErrorScope('validation');
  try{
    const solver=new TinyNedoWebGPUSolver(gpu,mesh,weights,shaders,{hasF16:false,hasSubgroups:false,trackBuffer:track});
    if(!solver.isV3)throw new Error('Required v3 solver unavailable');
    const bytes=grid*grid*16, U=GPUBufferUsage;
    const norms=make(bytes,U.STORAGE|U.VERTEX|U.COPY_SRC,'AIR cloth normals');
    const accum=make(bytes,U.STORAGE,'AIR normal accumulators');
    const normParams=make(16,U.UNIFORM|U.COPY_DST,'AIR normal parameters');
    gpu.queue.writeBuffer(normParams,0,new Uint32Array([solver.numVerts,solver.numFaces,0,0]));
    const normalModule=gpu.createShaderModule({code:shaders.normals});
    const normals=['clear_normals','accum_normals','finalize_normals'].map((entryPoint,i)=>{
      const pipeline=gpu.createComputePipeline({layout:'auto',compute:{module:normalModule,entryPoint}});
      const bindings=i===0?[[0,normParams],[3,accum]]:i===1?[[0,normParams],[1,solver.posCurrBuf],[2,solver.facesBuf],[3,accum]]:[[0,normParams],[3,accum],[4,norms]];
      const group=gpu.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:bindings.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      return {pipeline,group,count:Math.ceil((i===1?solver.numFaces:solver.numVerts)/64)};
    });
    const indices=new Uint32Array(solver.numFaces*3);
    for(let i=0;i<solver.numFaces;i++)indices.set(mesh.faces.subarray(i*4,i*4+3),i*3);
    const indexBuf=make(indices.byteLength,U.INDEX|U.COPY_DST|U.STORAGE,'AIR cloth indices');
    gpu.queue.writeBuffer(indexBuf,0,indices);
    const pickQuery=make(32,U.UNIFORM|U.COPY_DST,'AIR cloth pointer query');
    const pickResult=make(16,U.STORAGE|U.COPY_SRC,'AIR cloth pointer result');
    const pickPipe=gpu.createComputePipeline({layout:'auto',compute:{
      module:gpu.createShaderModule({code:pickShader}),entryPoint:'pick',
    }});
    const pickGroup=gpu.createBindGroup({layout:pickPipe.getBindGroupLayout(0),
      entries:[pickQuery,solver.posCurrBuf,indexBuf,pickResult].map((buffer,binding)=>({binding,resource:{buffer}}))});
    async function pick(x,y){
      active();
      if(!Number.isFinite(x)||!Number.isFinite(y))return null;
      const staging=make(16,U.MAP_READ|U.COPY_DST,'AIR cloth on-press readback');
      try{
        gpu.queue.writeBuffer(pickQuery,0,new Float32Array([x,y,indices.length,grid,...lastSphere]));
        const enc=gpu.createCommandEncoder(), pass=enc.beginComputePass();
        pass.setPipeline(pickPipe);pass.setBindGroup(0,pickGroup);pass.dispatchWorkgroups(1);pass.end();
        enc.copyBufferToBuffer(pickResult,0,staging,0,16);
        gpu.queue.submit([enc.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        active();
        const mapped=staging.getMappedRange();
        const index=new Uint32Array(mapped)[0], pos=new Float32Array(mapped);
        return index===0xffffffff ? null : {index,position:[pos[1],pos[2],pos[3]]};
      }finally{
        if(staging.mapState==='mapped')staging.unmap();
        staging.destroy();resources.delete(staging);
      }
    }
    const globals=make(48,U.UNIFORM|U.COPY_DST,'AIR cloth view');
    const drawModule=gpu.createShaderModule({code:render});
    const attr=shaderLocation=>({arrayStride:16,attributes:[{shaderLocation,offset:0,format:'float32x4'}]});
    const draw=(vertex,fragment,buffers=[])=>{
      const pipeline=gpu.createRenderPipeline({
        layout:'auto',vertex:{module:drawModule,entryPoint:vertex,buffers},fragment:{module:drawModule,entryPoint:fragment,targets:[{format}]},
        primitive:{topology:'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      });
      const group=gpu.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:globals}}]});
      return {pipeline,group};
    };
    const sphereDraw=draw('sphereVertex','sphereFragment');
    const clothDraw=draw('clothVertex','clothFragment',[attr(0),attr(1)]);
    function frame(target,{step=true,wind=0.8,sphere=fixedSphere,pull=null}={}) {
      active();
      if(!target||target.format!==format||target.sampleCount!==1||target.dimension!=='2d'||target.depthOrArrayLayers!==1)throw new Error('Expected a same-device 2D color target');
      if(!depth||depth.width!==target.width||depth.height!==target.height){
        if(depth){depth.destroy();resources.delete(depth);}
        depth=gpu.createTexture({size:[target.width,target.height],format:'depth24plus',usage:GPUTextureUsage.RENDER_ATTACHMENT});track(depth);
      }
      const aspect=target.width/target.height;
      gpu.queue.writeBuffer(globals,0,new Float32Array([2.18*Math.max(aspect,1),2.18*Math.max(1/aspect,1),0.985,0,...sphere,grid,0,0,0]));
      const encoder=gpu.createCommandEncoder({label:'AIR tinyNeDO compute → normals → draw'});
      if(step)solver.encodeStep(encoder,{...physicsOptions,spherePos:sphere,wind:[0.65*wind,0,2.5*wind],
        pullVertex:pull?.index??0,pullTarget:pull?.target??[0,0,0],pullStiffness:pull?380:0,pinchRadius:0.055});
      const compute=encoder.beginComputePass({label:'Normals from latest solver positions'});
      for(const {pipeline,group,count} of normals){compute.setPipeline(pipeline);compute.setBindGroup(0,group);compute.dispatchWorkgroups(count);}
      compute.end();
      const pass=encoder.beginRenderPass({colorAttachments:[{view:target.createView(),loadOp:'clear',storeOp:'store',clearValue:{r:0.032,g:0.046,b:0.063,a:1}}],
        depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthStoreOp:'discard',depthClearValue:1}});
      pass.setPipeline(sphereDraw.pipeline);pass.setBindGroup(0,sphereDraw.group);pass.draw(40*24*6);
      pass.setPipeline(clothDraw.pipeline);pass.setBindGroup(0,clothDraw.group);
      pass.setVertexBuffer(0,solver.posCurrBuf);pass.setVertexBuffer(1,norms);pass.setIndexBuffer(indexBuf,'uint32');
      pass.drawIndexed(indices.length);pass.end();
      gpu.queue.submit([encoder.finish()]);
      lastSphere=[...sphere];
      if(step)frameCount++;renderFrames++;
    }
    api={frame,pick,dispose,get info(){return {frameCount,renderFrames,vertices:solver.numVerts,triangles:solver.numFaces,liveResources:resources.size,destroyed};},
      // Probe only; the interactive path never maps either GPU buffer.
      probe:()=>{active();return {positions:solver.posCurrBuf,normals:norms,rest:mesh.positions.slice()};}};
  }catch(e){err=e;}
  const gpuError=await gpu.popErrorScope().catch(e=>e);
  if(err||gpuError||signal?.aborted||owner.nativeDevice!==gpu){
    dispose();throw err??(gpuError?new Error(gpuError.message,{cause:gpuError}):new Error('AIR cloth initialization cancelled'));
  }
  signal?.addEventListener('abort',dispose,{once:true});
  unwatch=watchLoss(gpu,dispose);
  return api;
}
