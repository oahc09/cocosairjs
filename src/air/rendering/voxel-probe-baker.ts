/** Experimental bounded static voxel radiance baker. Each accepted generation is
 * atomically published as a same-device RGBA32F probe texture; no CPU readback. */
import { API } from '../../cocos/gfx';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import { director } from '../../cocos/game/director';
import { Texture2D } from '../../cocos/asset/assets/texture-2d';
import { MaterialInstance } from '../../cocos/render-scene/core/material-instance';
import { builtinResMgr } from '../../cocos/asset/asset-manager/builtin-res-mgr';
import { Vec4 } from '../../cocos/core/math';
import type { AirApp } from '../app';
import { airBootstrapRegistry } from '../app-config';
import {
    assertWebGPUDeviceActive,
    assertWebGPUResourceUsesIdle,
    retireWebGPUResource,
} from './webgpu-resource-lifetime';
import { airVoxelProbeBakeWGSL } from './voxel-probe-shader';

type XYZ = readonly [number, number, number];
/** Occupied voxels contain precomputed outgoing *linear* radiance; empty cells pass through.
 * This is a static first-hit approximation, not a dynamic light solver or multi-bounce GI. */
export interface AirVoxelProbeInput {
    readonly size: XYZ;
    readonly solid: Uint8Array;
    readonly radiance: Float32Array;
    readonly sky: XYZ;
    readonly probeSize: XYZ;
    /** First grid probe in unit-voxel coordinates. Every probe must be in an empty cell. */
    readonly probeOrigin: XYZ;
    readonly probeStep: XYZ;
    readonly worldOrigin?: XYZ;
    readonly voxelSize?: number;
    /** Unit sphere deterministic Fibonacci directions if omitted (default 128). */
    readonly samples?: number;
    readonly directions?: Float32Array;
}
export interface AirVoxelProbeProgress {
    readonly generation: number;
    readonly complete: number;
    readonly total: number;
    readonly ready: boolean;
    readonly disposed: boolean;
}
export interface AirVoxelProbeBaker {
    readonly progress: AirVoxelProbeProgress;
    /** Borrowed texture, null until *the current generation* has fully completed. */
    readonly texture: Texture2D | null;
    start(input: AirVoxelProbeInput): Promise<number>;
    advance(maxProbes?: number): Promise<AirVoxelProbeProgress>;
    /** Experimental forward PBR material created by GLTFLoader's physical material path. */
    attachMaterial(material: MaterialInstance, strength?: number): () => void;
    invalidate(): void;
    dispose(): void;
}
const fail = (code: string, message: string): never => {
    throw Object.assign(new Error('[' + code + '] ' + message), { code });
};
const finite = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const int = (v: number, lo: number, hi: number): boolean => Number.isSafeInteger(v) && v >= lo && v <= hi;
const product = (v: XYZ): number => v[0] * v[1] * v[2];
const checkXYZ = (v: XYZ, check: (x: number) => boolean, label: string): void => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(check)) fail('AIR_E_VOXEL_INPUT', label);
};
const xyz = (a: XYZ): [number, number, number] => [a[0], a[1], a[2]];
const vec = (a: XYZ, w = 0): Vec4 => new Vec4(a[0], a[1], a[2], w);

function normalize(input: AirVoxelProbeInput) {
    if(!input||typeof input!=='object')fail('AIR_E_VOXEL_INPUT','grid input required');
    if(input.directions!==undefined&&!(input.directions instanceof Float32Array))fail('AIR_E_VOXEL_INPUT','directions must be Float32Array XYZ triples');
    checkXYZ(input.size, n => int(n,1,256), 'size must be 3 integers in [1,256]');
    checkXYZ(input.probeSize, n => int(n,1,4096), 'probeSize must be positive integer XYZ');
    checkXYZ(input.probeOrigin, finite, 'probeOrigin must be finite XYZ');
    checkXYZ(input.probeStep, n=>finite(n)&&n>0, 'probeStep must be positive finite XYZ');
    checkXYZ(input.sky, n=>finite(n)&&n>=0&&n<=65504, 'sky must be finite linear radiance');
    const world = input.worldOrigin ?? [0,0,0]; checkXYZ(world,finite,'worldOrigin must be finite XYZ');
    const voxelSize = input.voxelSize ?? 1;
    if (!finite(voxelSize)||voxelSize<=0) fail('AIR_E_VOXEL_INPUT','voxelSize must be positive finite');
    const cells=product(input.size), count=product(input.probeSize);
    if (cells>1048576||count>4096 || !(input.solid instanceof Uint8Array)||input.solid.length!==cells ||
        !(input.radiance instanceof Float32Array)||input.radiance.length!==cells*3)
        fail('AIR_E_VOXEL_INPUT','bounded grid/texture dimensions and exact input lengths required');
    const packed = new Float32Array(cells*4);
    for(let i=0;i<cells;i++){
        if(input.solid[i]>1) fail('AIR_E_VOXEL_INPUT','solid must be 0/1');
        for(let c=0;c<3;c++){const v=input.radiance[i*3+c];if(!finite(v)||v<0||v>65504)fail('AIR_E_VOXEL_INPUT','invalid linear radiance');packed[i*4+c]=v;}
        packed[i*4+3]=input.solid[i];
    }
    const probes=new Float32Array(count*4);
    for(let i=0;i<count;i++){
        const [nx,ny]=input.probeSize,p=[i%nx,Math.floor(i/nx)%ny,Math.floor(i/(nx*ny))].map((x,a)=>Math.fround(input.probeOrigin[a]+input.probeStep[a]*x));
        if(p.some((x,a)=>x<0||x>=input.size[a]))fail('AIR_E_VOXEL_INPUT','probe lies outside voxel grid');
        const [x,y,z]=p.map(Math.floor);
        if(input.solid[x+input.size[0]*(y+input.size[1]*z)])fail('AIR_E_VOXEL_INPUT','probe lies in occupied voxel');
        probes.set(p,i*4);
    }
    const samples=input.directions ? input.directions.length/3 : input.samples??128;
    if(!int(samples,1,1024)||(!input.directions&&samples<16))fail('AIR_E_VOXEL_INPUT','direction count 1..1024, generated >=16');
    const directions=new Float32Array(samples*4);
    for(let i=0;i<samples;i++){
        let x:number,y:number,z:number;
        if(input.directions){
            x=input.directions[i*3];y=input.directions[i*3+1];z=input.directions[i*3+2];
            const length=Math.hypot(x,y,z);
            if(!finite(length)||length===0)fail('AIR_E_VOXEL_INPUT','direction must be finite and nonzero');
            x/=length;y/=length;z/=length;
        } else {
            z=1-2*(i+.5)/samples;const r=Math.sqrt(1-z*z),a=i*Math.PI*(3-Math.sqrt(5));x=r*Math.cos(a);y=r*Math.sin(a);
        }
        directions.set([x,y,z],i*4);
    }
    const origin=xyz(input.probeOrigin).map((x,i)=>world[i]+x*voxelSize) as [number,number,number];
    const inverse=xyz(input.probeStep).map(x=>1/(x*voxelSize)) as [number,number,number];
    return {packed,probes,directions,count,samples,dims:xyz(input.size),sky:xyz(input.sky),origin,inverse,probeSize:xyz(input.probeSize)};
}

export async function createAirVoxelProbeBaker(app: AirApp): Promise<AirVoxelProbeBaker> {
    const root=director.root, owner=root?.device as WebGPUDevice|undefined;
    if(owner?.gfxAPI!==API.WEBGPU)fail('AIR_E_VOXEL_BACKEND','native WebGPU required');
    const device=assertWebGPUDeviceActive(owner!);
    const alive=()=>{
        if(disposed || director.root!==root || root!.device!==owner ||
           airBootstrapRegistry().app!==app || app.contextHealth.snapshot().state!=='healthy' ||
           assertWebGPUDeviceActive(owner!)!==device)fail('AIR_E_VOXEL_DISPOSED','baker/session is not live');
        assertWebGPUResourceUsesIdle(owner!);
    };
    let disposed=false, generation=0, current:Job|null=null, creating=false, inFlight=false;
    const bindings=new Map<MaterialInstance,number>();
    const black=builtinResMgr.get('black-texture') as Texture2D;
    const module=device.createShaderModule({label:'AIR progressive voxel L2 SH',code:airVoxelProbeBakeWGSL});
    const diagnostics=(await module.getCompilationInfo()).messages;
    if(diagnostics.some(m=>m.type==='error'))fail('AIR_E_VOXEL_SHADER',diagnostics.map(m=>m.message).join('; '));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'bake'}});
    alive();
    type Input=ReturnType<typeof normalize>;
    type Job={generation:number;input:Input;buffers:GPUBuffer[];uniform:GPUBuffer;coeff:GPUBuffer;group:GPUBindGroup;texture:Texture2D;done:number;ready:boolean;busy:boolean};
    const progress=():AirVoxelProbeProgress=>Object.freeze({generation,complete:current?.done??0,total:current?.input.count??0,ready:current?.ready??false,disposed});
    const refresh=(material:MaterialInstance,strength:number)=>{
        if(!material.isValid){bindings.delete(material);return;}
        const j=current?.ready?current:null;
        material.setProperty('airVoxelProbeTex',j?.texture??black);
        material.setProperty('airVoxelProbeOrigin',j?vec(j.input.origin,strength):new Vec4(0,0,0,0));
        material.setProperty('airVoxelProbeInvStep',j?vec(j.input.inverse):new Vec4(1,1,1,0));
        material.setProperty('airVoxelProbeDims',j?vec(j.input.probeSize):new Vec4(1,1,1,0));
    };
    const clear=()=>{
        const old=current;current=null;
        for(const [m,s] of bindings)refresh(m,s);
        if(old){for(const b of old.buffers)retireWebGPUResource(owner!,b);old.texture.destroy();}
    };
    const invalidate=()=>{++generation;clear();};
    let stopHealth:(()=>void)|undefined, stopScope:(()=>void)|undefined;
    const dispose=()=>{
        if(disposed)return;disposed=true;invalidate();
        for(const m of bindings.keys())if(m.isValid)m.recompileShaders({USE_AIR_VOXEL_PROBES:false});
        bindings.clear();stopHealth?.();stopScope?.();
    };
    stopHealth=app.contextHealth.onChange(state=>{if(state.state!=='healthy')dispose();});
    stopScope=app.session?.own(dispose,'AIR static voxel probe baker');
    const start=async(input:AirVoxelProbeInput):Promise<number>=>{
        alive();if(creating||inFlight)fail('AIR_E_VOXEL_BUSY','await previous start');
        const i=normalize(input); // invalid input leaves current generation untouched.
        if(i.count>device.limits.maxTextureDimension2D||[i.packed.byteLength,i.probes.byteLength,i.directions.byteLength,i.count*256].some(n=>n>device.limits.maxBufferSize||n>device.limits.maxStorageBufferBindingSize))
            fail('AIR_E_VOXEL_LIMIT','native storage/texture limits');
        invalidate();const g=generation;creating=true;
        const buffers:GPUBuffer[]=[];let texture:Texture2D|undefined;
        const make=(size:number,usage:GPUBufferUsageFlags,data?:Float32Array)=>{
            const b=device.createBuffer({size,usage});buffers.push(b);if(data)device.queue.writeBuffer(b,0,data);return b;
        };
        device.pushErrorScope('validation');let scopeOpen=true;
        try{
            const uniform=make(48,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
            const voxels=make(i.packed.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,i.packed);
            const probes=make(i.probes.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,i.probes);
            const rays=make(i.directions.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,i.directions);
            const coeff=make(i.count*256,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
            texture=new Texture2D();texture.name='AIR voxel SH generation '+g;
            texture.setFilters(Texture2D.Filter.NEAREST,Texture2D.Filter.NEAREST);texture.setMipFilter(Texture2D.Filter.NONE);
            texture.reset({width:16,height:i.count,format:Texture2D.PixelFormat.RGBA32F,mipmapLevel:1});
            const native=texture.getGFXTexture()?.getTextureHandle() as GPUTexture|undefined;
            if(!native||native.format!=='rgba32float'||!(native.usage&GPUTextureUsage.COPY_DST))fail('AIR_E_VOXEL_TEXTURE','native coefficient atlas must be RGBA32F copy destination');
            const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[uniform,voxels,probes,rays,coeff].map((buffer,binding)=>({binding,resource:{buffer}}))});
            scopeOpen=false;const error=await device.popErrorScope();if(error)fail('AIR_E_VOXEL_GPU',error.message);
            alive();if(g!==generation)fail('AIR_E_VOXEL_CANCELED','generation canceled while allocating');
            current={generation:g,input:i,buffers,uniform,coeff,group,texture,done:0,ready:false,busy:false};
            return g;
        }catch(e){
            for(const b of buffers)retireWebGPUResource(owner!,b);texture?.destroy();throw e;
        }finally{if(scopeOpen)await device.popErrorScope().catch(()=>null);creating=false;}
    };
    const advance=async(maxProbes=16):Promise<AirVoxelProbeProgress>=>{
        alive();const j=current;if(!j)fail('AIR_E_VOXEL_NO_JOB','start a generation first');
        if(j!.busy||inFlight||creating)fail('AIR_E_VOXEL_BUSY','await previous batch');if(j!.ready)return progress();
        if(!int(maxProbes,1,64))fail('AIR_E_VOXEL_INPUT','batch budget must be 1..64 probes');
        const job=j!,next=Math.min(job.input.count,job.done+maxProbes),batch=next-job.done;
        job.busy=true;inFlight=true;
        device.pushErrorScope('validation');let scopeOpen=true;
        try{
            const params=new ArrayBuffer(48);
            new Uint32Array(params,0,4).set([...job.input.dims,job.input.samples]);
            new Float32Array(params,16,4).set(job.input.sky);
            new Uint32Array(params,32,4).set([job.input.count,job.done,batch,0]);
            device.queue.writeBuffer(job.uniform,0,params);
            const enc=device.createCommandEncoder({label:'AIR voxel bake batch '+job.generation});
            const pass=enc.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,job.group);pass.dispatchWorkgroups(Math.ceil(batch/32));pass.end();
            if(next===job.input.count)enc.copyBufferToTexture({buffer:job.coeff,bytesPerRow:256}, {texture:job.texture.getGFXTexture()!.getTextureHandle() as GPUTexture}, [16,job.input.count]);
            device.queue.submit([enc.finish()]);
            await device.queue.onSubmittedWorkDone();
            scopeOpen=false;const error=await device.popErrorScope();if(error)fail('AIR_E_VOXEL_GPU',error.message);
            alive();if(current!==job)fail('AIR_E_VOXEL_CANCELED','old generation may not publish');
            job.done=next;
            if(next===job.input.count){job.ready=true;for(const [m,s] of bindings)refresh(m,s);}
            return progress();
        }finally{if(scopeOpen)await device.popErrorScope().catch(()=>null);job.busy=false;inFlight=false;}
    };
    return {
        get progress(){return progress();},get texture(){return current?.ready?current.texture:null;},start,advance,invalidate,dispose,
        attachMaterial(material,strength=1){
            alive();if(!(material instanceof MaterialInstance)||!material.isValid||material.effectAsset?.name!=='air-gltf-physical'||material.passes[0]?.defines.AIR_GLTF_OPAQUE!==true||!finite(strength)||strength<0||strength>1)
                fail('AIR_E_VOXEL_MATERIAL','use renderer.getMaterialInstance(slot) for a live opaque physical glTF material, strength [0,1]');
            if(bindings.has(material))fail('AIR_E_VOXEL_MATERIAL','already attached');
            bindings.set(material,strength);refresh(material,strength);material.recompileShaders({USE_AIR_VOXEL_PROBES:true});
            return ()=>{if(!bindings.delete(material)||!material.isValid)return;refresh(material,0);material.recompileShaders({USE_AIR_VOXEL_PROBES:false});material.setProperty('airVoxelProbeTex',black);};
        },
    };
}
