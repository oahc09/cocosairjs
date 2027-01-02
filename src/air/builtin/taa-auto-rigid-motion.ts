/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/

import { Mat4, Vec2 } from '../../cocos/core/math';
import { AttributeName, ClearFlagBit, ComparisonFunc, CullMode, Format, FormatFeatureBit, PolygonMode, PrimitiveMode, Texture, TextureInfo, TextureType, TextureUsageBit } from '../../cocos/gfx';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import type { WebGPUInputAssembler } from '../../cocos/gfx/webgpu/webgpu-input-assembler';
import type { WebGPUTexture } from '../../cocos/gfx/webgpu/webgpu-texture';
import type { WebGPUBuffer } from '../../cocos/gfx/webgpu/webgpu-buffer';
import { MeshRenderer } from '../../cocos/3d/framework/mesh-renderer';
import { MorphModel } from '../../cocos/3d/models/morph-model';
import { SkinningModel } from '../../cocos/3d/models/skinning-model';
import { UBOMorphEnum, UBOSkinning, UNIFORM_POSITION_MORPH_TEXTURE_BINDING, UNIFORM_REALTIME_JOINT_TEXTURE_BINDING } from '../../cocos/rendering/define';
import { Model } from '../../cocos/render-scene/scene/model';
import type { Camera } from '../../cocos/render-scene/scene/camera';
import type { Pass } from '../../cocos/render-scene/core/pass';
import { assertWebGPUResourceUsesIdle } from '../rendering/webgpu-resource-lifetime';

// Render exact current native IA position/index buffers. Previous clip position
// is perspective-correct interpolated with the current triangle, then projected
// to stable UV; no object-sized rectangles, CPU geometry or authored vectors.
const WGSL = `struct Uniforms {
 current: mat4x4f, previous: mat4x4f, previousProjectionInverse: mat4x4f,
 offsets: vec4f, extentAndValidity: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
struct Varying { @builtin(position) pos: vec4f, @location(0) prior: vec4f };
@vertex fn vs(@location(0) p: vec3f) -> Varying {
 var out: Varying; out.pos = u.current * vec4f(p, 1); out.prior = u.previous * vec4f(p, 1); return out;
}
@fragment fn fs(v: Varying) -> @location(0) vec4f {
 if (u.extentAndValidity.z < 0.5 || !(v.prior.w > 0.0)) { return vec4f(0,0,0,-1); }
 let ndc = v.prior.xyz / v.prior.w;
 if (!(ndc.z >= 0 && ndc.z <= 1)) { return vec4f(0,0,0,-1); }
 let previousUV = ndc.xy * vec2f(0.5,-0.5) + vec2f(0.5) + u.offsets.zw * 0.5;
 let currentUV = v.pos.xy / u.extentAndValidity.xy + u.offsets.xy * 0.5;
 let view = u.previousProjectionInverse * vec4f(0,0,ndc.z,1);
 let depth = abs(view.z / view.w);
 if (!(depth > 0.0 && depth <= 65504.0)) { return vec4f(0,0,0,-1); }
 return vec4f(previousUV-currentUV, depth, 1);
}`;

// Same GPU POSITION displacement texture as the ordinary rendering pass.
// Morph weights are snapshotted as f32; both poses run the same target loop
// and gl_VertexIndex convention as builtin morph-animation.chunk.
const MORPH_WGSL = WGSL + `
struct MorphUniforms {
 currentWeights: array<vec4f, 15>, previousWeights: array<vec4f, 15>,
 params: vec4u,
};
@group(0) @binding(1) var deltas: texture_2d<f32>;
@group(0) @binding(2) var<uniform> morph: MorphUniforms;
@vertex fn vsMorph(@location(0) p: vec3f, @builtin(vertex_index) vertex: u32) -> Varying {
 var current = vec3f(0); var previous = vec3f(0);
 let width = textureDimensions(deltas, 0).x;
 for (var targetIndex = 0u; targetIndex < morph.params.x; targetIndex += 1u) {
  let i = targetIndex * morph.params.y + vertex;
  let d = textureLoad(deltas, vec2i(i32(i % width), i32(i / width)), 0).xyz;
  current += d * morph.currentWeights[targetIndex / 4u][targetIndex % 4u];
  previous += d * morph.previousWeights[targetIndex / 4u][targetIndex % 4u];
 }
 var out: Varying;
 out.pos = u.current * vec4f(p + current, 1);
 out.prior = u.previous * vec4f(p + previous, 1);
 return out;
}`;

// Exactly the ordinary LBS packed joint palette: three vec4 per joint,
// column vectors with translation in w, as uploadJointDataLBS and the
// builtin skinning-animation-lbs.chunk reconstruct them. The prior palette
// is our owned GPU snapshot, not a second alias of the current UBO.
const SKIN_WGSL = (rows: number): string => WGSL + `
struct Palette { rows: array<vec4f, ${rows}> };
@group(0) @binding(1) var<uniform> currentPalette: Palette;
@group(0) @binding(2) var<uniform> previousPalette: Palette;
fn jointMatrix(joint: u32, prior: bool) -> mat4x4f {
 let offset = joint * 3u;
 var v1 = currentPalette.rows[offset];
 var v2 = currentPalette.rows[offset + 1u];
 var v3 = currentPalette.rows[offset + 2u];
 if (prior) {
  v1 = previousPalette.rows[offset];
  v2 = previousPalette.rows[offset + 1u];
  v3 = previousPalette.rows[offset + 2u];
 }
 return mat4x4f(vec4f(v1.xyz,0),vec4f(v2.xyz,0),vec4f(v3.xyz,0),vec4f(v1.w,v2.w,v3.w,1));
}
fn skinMatrix(joints: vec4u, weights: vec4f, prior: bool) -> mat4x4f {
 return jointMatrix(joints.x,prior)*weights.x + jointMatrix(joints.y,prior)*weights.y
      + jointMatrix(joints.z,prior)*weights.z + jointMatrix(joints.w,prior)*weights.w;
}
@vertex fn vsSkin(@location(0) p: vec3f, @location(1) joints: vec4u, @location(2) weights: vec4f) -> Varying {
 var out: Varying;
 out.pos = u.current * (skinMatrix(joints, weights, false) * vec4f(p,1));
 out.prior = u.previous * (skinMatrix(joints, weights, true) * vec4f(p,1));
 return out;
}`;
// Composition is deliberately morph -> skin, matching the engine
// common-vs vertex input path and glTF POSITION morph-before-skin contract.
// The exact same previous weight snapshot and owned previous GPU joint
// palette are used independently; combining current with previous is invalid.
const COMBINED_WGSL = (rows: number): string => SKIN_WGSL(rows) + `
struct MorphUniforms {
 currentWeights: array<vec4f, 15>, previousWeights: array<vec4f, 15>,
 params: vec4u,
};
@group(0) @binding(3) var deltas: texture_2d<f32>;
@group(0) @binding(4) var<uniform> morph: MorphUniforms;
@vertex fn vsCombined(@location(0) p: vec3f, @location(1) joints: vec4u, @location(2) weights: vec4f,
 @builtin(vertex_index) vertex: u32) -> Varying {
 var current = vec3f(0); var previous = vec3f(0);
 let width = textureDimensions(deltas,0).x;
 for (var targetIndex = 0u; targetIndex < morph.params.x; targetIndex += 1u) {
  let i = targetIndex * morph.params.y + vertex;
  let d = textureLoad(deltas,vec2i(i32(i % width),i32(i / width)),0).xyz;
  current += d * morph.currentWeights[targetIndex / 4u][targetIndex % 4u];
  previous += d * morph.previousWeights[targetIndex / 4u][targetIndex % 4u];
 }
 var out: Varying;
 out.pos = u.current * (skinMatrix(joints,weights,false) * vec4f(p + current,1));
 out.prior = u.previous * (skinMatrix(joints,weights,true) * vec4f(p + previous,1));
 return out;
}`;
// Real-time skin UBO is not COPY_SRC. Read it as a uniform in a tiny compute
// pass *after* the raster and store its exact rows for the next submission.
// The snapshot has UNIFORM|STORAGE usage; no change to ordinary skin resources.
const SKIN_SNAPSHOT_WGSL = (rows: number): string => `
struct Palette { rows: array<vec4f, ${rows}> };
@group(0) @binding(0) var<uniform> sourcePalette: Palette;
@group(0) @binding(1) var<storage, read_write> snapshotPalette: Palette;
@compute @workgroup_size(64) fn snapshot(@builtin(global_invocation_id) id: vec3u) {
 if (id.x < ${rows}u) { snapshotPalette.rows[id.x] = sourcePalette.rows[id.x]; }
}`;

// SkinningModel.RealTimeJointTexture uses one float texel per packed
// matrix row, x=joint and y=row (256x3). The ordinary shader uses nearest
// sampling. Bind that exact current texture; snapshot its actual rows after
// raster into a native owned previous palette, never alias the live texture.
const REALTIME_TEXTURE_JOINTS = 256;
const REALTIME_TEXTURE_ROWS = REALTIME_TEXTURE_JOINTS * 3;
const SKIN_TEXTURE_WGSL = WGSL + `
struct Palette { rows: array<vec4f, ${REALTIME_TEXTURE_ROWS}> };
@group(0) @binding(1) var currentPalette: texture_2d<f32>;
@group(0) @binding(2) var<uniform> previousPalette: Palette;
fn jointMatrix(joint: u32, prior: bool) -> mat4x4f {
 var v1 = textureLoad(currentPalette,vec2i(i32(joint),0),0);
 var v2 = textureLoad(currentPalette,vec2i(i32(joint),1),0);
 var v3 = textureLoad(currentPalette,vec2i(i32(joint),2),0);
 // A new or invalid history does not read uninitialised previous data;
 // fragment validity still marks these pixels invalid.
 if (prior && u.extentAndValidity.z >= 0.5) {
  let offset = joint * 3u;
  v1 = previousPalette.rows[offset];
  v2 = previousPalette.rows[offset + 1u];
  v3 = previousPalette.rows[offset + 2u];
 }
 return mat4x4f(vec4f(v1.xyz,0),vec4f(v2.xyz,0),vec4f(v3.xyz,0),vec4f(v1.w,v2.w,v3.w,1));
}
fn skinMatrix(joints: vec4u, weights: vec4f, prior: bool) -> mat4x4f {
 return jointMatrix(joints.x,prior)*weights.x + jointMatrix(joints.y,prior)*weights.y
      + jointMatrix(joints.z,prior)*weights.z + jointMatrix(joints.w,prior)*weights.w;
}
@vertex fn vsSkin(@location(0) p: vec3f, @location(1) joints: vec4u, @location(2) weights: vec4f) -> Varying {
 var out: Varying;
 out.pos = u.current * (skinMatrix(joints,weights,false)*vec4f(p,1));
 out.prior = u.previous * (skinMatrix(joints,weights,true)*vec4f(p,1));
 return out;
}`;
const SKIN_TEXTURE_SNAPSHOT_WGSL = `
struct Palette { rows: array<vec4f, ${REALTIME_TEXTURE_ROWS}> };
@group(0) @binding(0) var sourcePalette: texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> snapshotPalette: Palette;
@compute @workgroup_size(64) fn snapshot(@builtin(global_invocation_id) id: vec3u) {
 if (id.x < ${REALTIME_TEXTURE_ROWS}u) {
  snapshotPalette.rows[id.x] = textureLoad(sourcePalette,vec2i(i32(id.x/3u),i32(id.x%3u)),0);
 }
}`;

interface SkinPoseBinding {
    readonly paletteOffset: number;
    readonly paletteSize: number;
    readonly jointOffset: number;
    readonly weightOffset: number;
    readonly vertexBuffer: GPUBuffer;
    readonly indexBuffer?: GPUBuffer;
    readonly drawSignature: string;
}
type SkinPose = SkinPoseBinding & (
    { readonly palette: GPUBuffer; readonly texture?: never } |
    { readonly texture: GPUTexture; readonly palette?: never }
);
type PreviousSkinPose = SkinPose & { readonly snapshot: GPUBuffer; };
export function matchesSkinMotionPose (previous: SkinPose | undefined, current: SkinPose | undefined): boolean {
    if (!previous || !current) return previous === current;
    return previous.palette === current.palette && previous.texture === current.texture && previous.paletteOffset === current.paletteOffset
        && previous.paletteSize === current.paletteSize && previous.jointOffset === current.jointOffset
        && previous.weightOffset === current.weightOffset && previous.vertexBuffer === current.vertexBuffer
        && previous.indexBuffer === current.indexBuffer && previous.drawSignature === current.drawSignature;
}

interface MorphPose {
    readonly texture: GPUTexture;
    readonly weights: Float32Array;
    readonly vertices: number;
    readonly vertexBuffer: GPUBuffer;
    readonly indexBuffer?: GPUBuffer;
    readonly drawSignature: string;
}
export function matchesMorphMotionPose (previous: MorphPose | undefined, current: MorphPose | undefined): boolean {
    if (!previous || !current) return previous === current;
    return previous.texture === current.texture && previous.vertices === current.vertices
        && previous.weights.length === current.weights.length
        && previous.vertexBuffer === current.vertexBuffer && previous.indexBuffer === current.indexBuffer
        && previous.drawSignature === current.drawSignature;
}

export function matchesDeformationMotionPose (previousMorph: MorphPose | undefined, currentMorph: MorphPose | undefined,
    previousSkin: SkinPose | undefined, currentSkin: SkinPose | undefined): boolean {
    return matchesMorphMotionPose(previousMorph,currentMorph) && matchesSkinMotionPose(previousSkin,currentSkin);
}

interface Draw {
    readonly model: Model;
    readonly ia: WebGPUInputAssembler;
    readonly pass: Pass;
    readonly stream: number;
    readonly stride: number;
    readonly offset: number;
    readonly morph?: MorphPose;
    readonly skin?: SkinPose;
}
interface Previous { world: Mat4; inputs: readonly WebGPUInputAssembler[]; morphs: Map<WebGPUInputAssembler, MorphPose>; skins: Map<WebGPUInputAssembler, PreviousSkinPose>; }
const MAX_DRAWS = 128;

/** Opt-in rigid, GPU POSITION-morph and real-time UBO skin opaque native WebGPU pilot. Unsupported visible renderers
 * invalidate the entire frame rather than silently produce false vectors. */
export class TAAAutoRigidMotion {
    private previous = new Map<Model, Previous>();
    private texture: Texture | undefined;
    private depth: GPUTexture | undefined;
    private module: GPUShaderModule | undefined;
    private layout: GPUBindGroupLayout | undefined;
    private morphModule: GPUShaderModule | undefined;
    private morphLayout: GPUBindGroupLayout | undefined;
    private readonly morphBuffers: GPUBuffer[] = [];
    private skinModule: GPUShaderModule | undefined;
    private skinLayout: GPUBindGroupLayout | undefined;
    private textureSkinModule: GPUShaderModule | undefined;
    private textureSkinLayout: GPUBindGroupLayout | undefined;
    private textureSkinSnapshotLayout: GPUBindGroupLayout | undefined;
    private textureSkinSnapshotPipeline: GPUComputePipeline | undefined;
    private combinedModule: GPUShaderModule | undefined;
    private combinedLayout: GPUBindGroupLayout | undefined;
    private skinSnapshotPipeline: GPUComputePipeline | undefined;
    private skinSnapshotLayout: GPUBindGroupLayout | undefined;
    private readonly skinSnapshots = new Set<GPUBuffer>();
    private skinRows = 0;
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    private readonly buffers: GPUBuffer[] = [];
    private readonly bindGroups: GPUBindGroup[] = [];
    private device: WebGPUDevice | undefined;
    private nativeDevice: GPUDevice | undefined;
    private width = 0;
    private height = 0;
    reason = '';

    reset (): void {
        this.previous.clear();
        for (const snapshot of this.skinSnapshots) snapshot.destroy();
        this.skinSnapshots.clear();
    }
    destroy (): void {
        this.reset();
        this.texture?.destroy(); this.texture = undefined;
        this.depth?.destroy(); this.depth = undefined;
        for (const buffer of this.buffers) buffer.destroy();
        for (const buffer of this.morphBuffers) buffer?.destroy();
        this.buffers.length = this.bindGroups.length = this.morphBuffers.length = 0;
        this.module = undefined; this.layout = undefined;
        this.morphModule = undefined; this.morphLayout = undefined;
        this.skinModule = undefined; this.skinLayout = undefined;
        this.combinedModule = undefined; this.combinedLayout = undefined;
        this.textureSkinModule = undefined; this.textureSkinLayout = undefined;
        this.textureSkinSnapshotLayout = undefined; this.textureSkinSnapshotPipeline = undefined;
        this.skinSnapshotPipeline = undefined; this.skinSnapshotLayout = undefined; this.skinRows = 0;
        this.device = undefined; this.nativeDevice = undefined; this.pipelines.clear();
    }

    private collect (camera: Camera): Draw[] | undefined {
        if (camera.clearDepth !== 1 || !(camera.clearFlag & ClearFlagBit.DEPTH)) return undefined;
        const draws: Draw[] = [];
        for (const model of camera.scene?.models || []) {
            if (!model.enabled || !model.node || (((camera.visibility & model.node.layer) !== model.node.layer) && !(camera.visibility & model.visFlags))) continue;
            const renderer = model.node.getComponent(MeshRenderer);
            const mesh = renderer?.mesh;
            const morphModel = Object.getPrototypeOf(model) === MorphModel.prototype;
            const isSkin = Object.getPrototypeOf(model) === SkinningModel.prototype;
            const isMorph = !!mesh?.struct.morph;
            if ((!morphModel && !isSkin && Object.getPrototypeOf(model) !== Model.prototype) || !mesh || mesh.struct.dynamic
                || (morphModel && !isMorph) || (isMorph && !morphModel && !isSkin)) return undefined;
            for (const sub of model.subModels) {
                const pass = sub.passes[0];
                const ia = sub.inputAssembler as WebGPUInputAssembler;
                // Blended color, even when it does not write depth, has no
                // unique visible surface identity. Do not falsely reproject it.
                if (!pass || pass.blendState.targets.some(target => target.blend)) return undefined;
                if (pass.defines.USE_ALPHA_TEST || pass.batchingScheme !== 0 || pass.primitive !== PrimitiveMode.TRIANGLE_LIST
                    || !pass.depthStencilState.depthTest || !pass.depthStencilState.depthWrite
                    || pass.depthStencilState.stencilTestFront || pass.depthStencilState.stencilTestBack
                    || pass.rasterizerState.isDiscard || pass.rasterizerState.depthBiasEnabled
                    || !pass.rasterizerState.isDepthClip || pass.rasterizerState.polygonMode !== PolygonMode.FILL
                    || ![ComparisonFunc.LESS, ComparisonFunc.LESS_EQUAL].includes(pass.depthStencilState.depthFunc)
                    || !/^(builtin-unlit|builtin-standard|air-gltf-standard)\|/.test(pass.program)) return undefined;
                const native = ia.gpuInputAssembler;
                if (!native || native.gpuIndirectBuffer || ia.instanceCount > 1) return undefined;
                const i = native.attributes.findIndex(a => a.name === AttributeName.ATTR_POSITION);
                const pos = native.attributes[i], slot = native.gpuAttribs[i];
                if (!pos || !slot || pos.format !== Format.RGB32F || pos.isInstanced || !native.gpuVertexBuffers[pos.stream]?.gpuBuffer
                    || slot.offset % 4 || slot.stride % 4 || slot.offset + 12 > slot.stride
                    || !(native.gpuVertexBuffers[pos.stream].gpuBuffer!.usage & GPUBufferUsage.VERTEX)
                    || (native.gpuIndexBuffer && !(native.gpuIndexBuffer.gpuBuffer?.usage! & GPUBufferUsage.INDEX))) return undefined;
                let morph: MorphPose | undefined;
                if (isMorph) {
                    const subIndex = sub.subMesh.subMeshIdx;
                    if (subIndex === undefined || sub.subMesh.mesh !== mesh) return undefined;
                    const target = mesh.struct.morph!.subMeshMorphs[subIndex];
                    const patches = model.getMacroPatches(subIndex);
                    // Do not conflate CPU-precomputed, packed-byte or
                    // unknown deformation with native target textures.
                    // Combined skin has to pass the independent checks below.
                    if (!target || !patches?.some(p => p.name === 'CC_MORPH_TARGET_USE_TEXTURE' && p.value)
                        || patches.some(p => p.name === 'CC_MORPH_PRECOMPUTED' && p.value)
                        || !target.attributes.includes(AttributeName.ATTR_POSITION)
                        || !target.targets.length || target.targets.length > UBOMorphEnum.MAX_MORPH_TARGET_COUNT
                        || !patches.some(p => p.name === 'CC_MORPH_TARGET_HAS_POSITION' && p.value)
                        || !patches.some(p => p.name === 'CC_MORPH_TARGET_COUNT' && p.value === target.targets.length)
                        || ia.vertexOffset !== 0 || ia.firstVertex !== 0) return undefined;
                    const primitive = mesh.struct.primitives[subIndex];
                    const vertexCount = primitive && mesh.struct.vertexBundles[primitive.vertexBundelIndices[0]]?.view.count;
                    const tex = sub.descriptorSet.getTexture(UNIFORM_POSITION_MORPH_TEXTURE_BINDING) as WebGPUTexture | undefined;
                    const nativeTexture = tex?.gpuTexture?.gpuTexture;
                    if (!vertexCount || !nativeTexture || tex?.format !== Format.RGBA32F
                        || nativeTexture.format !== 'rgba32float' || nativeTexture.dimension !== '2d'
                        || !(nativeTexture.usage & GPUTextureUsage.TEXTURE_BINDING)
                        || nativeTexture.width * nativeTexture.height < vertexCount * target.targets.length) return undefined;
                    // Actual engine vertex ID is gl_VertexIndex for GLSL4;
                    // reject a legacy emulated attribute rather than guessing.
                    if (sub.shaders[0]?.attributes.some(a => a.name === 'a_vertexId')) return undefined;
                    const weights = new Float32Array(target.targets.length);
                    for (let j = 0; j < weights.length; ++j) weights[j] = renderer!.getWeight(subIndex, j);
                    if (!weights.every(Number.isFinite)) return undefined;
                    const vb = native.gpuVertexBuffers[pos.stream], ib = native.gpuIndexBuffer;
                    morph = { texture: nativeTexture, weights, vertices: vertexCount,
                        vertexBuffer: vb.gpuBuffer!, indexBuffer: ib?.gpuBuffer ?? undefined,
                        drawSignature: `${vb.gpuOffset}/${vb.size}/${ib?.gpuOffset}/${ib?.size}/${native.gpuIndexType}/${slot.stride}/${slot.offset}/${ia.firstIndex}/${ia.indexCount}/${ia.vertexCount}` };
                }
                let skin: SkinPose | undefined;
                if (isSkin) {
                    const subIndex = sub.subMesh.subMeshIdx;
                    if (subIndex === undefined || sub.subMesh.mesh !== mesh) return undefined;
                    const patches = model.getMacroPatches(subIndex);
                    const textureMode = !!patches?.some(p => p.name === 'CC_USE_REAL_TIME_JOINT_TEXTURE' && p.value);
                    if (!patches?.some(p => p.name === 'CC_USE_SKINNING' && p.value)
                        || patches.some(p => p.name === 'CC_USE_BAKED_ANIMATION' && p.value)
                        || (!!patches.some(p => p.name === 'CC_USE_MORPH' && p.value) !== isMorph)
                        || (textureMode && isMorph)) return undefined;
                    // The original input assembler is already joint-map
                    // remapped by SkinningModel. Only the actually confirmed
                    // uint32x4 / float32x4 interleaved layout is admitted.
                    const ji = native.attributes.findIndex(a => a.name === AttributeName.ATTR_JOINTS);
                    const wi = native.attributes.findIndex(a => a.name === AttributeName.ATTR_WEIGHTS);
                    const j = native.attributes[ji], w = native.attributes[wi];
                    const js = native.gpuAttribs[ji], ws = native.gpuAttribs[wi];
                    if (!j || !w || !js || !ws || j.format !== Format.RGBA32UI || w.format !== Format.RGBA32F
                        || j.isInstanced || w.isInstanced || j.stream !== pos.stream || w.stream !== pos.stream
                        || js.stride !== slot.stride || ws.stride !== slot.stride || js.offset % 4 || ws.offset % 4
                        || js.offset + 16 > slot.stride || ws.offset + 16 > slot.stride
                        || ia.vertexOffset !== 0 || ia.firstVertex !== 0) return undefined;
                    const vb = native.gpuVertexBuffers[pos.stream], ib = native.gpuIndexBuffer;
                    const geometry = {jointOffset:js.offset,weightOffset:ws.offset,
                        vertexBuffer:vb.gpuBuffer!,indexBuffer:ib?.gpuBuffer ?? undefined,
                        drawSignature:`${vb.gpuOffset}/${vb.size}/${ib?.gpuOffset}/${ib?.size}/${native.gpuIndexType}/${slot.stride}/${slot.offset}/${ia.firstIndex}/${ia.indexCount}/${ia.vertexCount}`};
                    if (textureMode) {
                        const source = sub.descriptorSet.getTexture(UNIFORM_REALTIME_JOINT_TEXTURE_BINDING) as WebGPUTexture | undefined;
                        const texture = source?.gpuTexture?.gpuTexture;
                        // Only the native real-time FLOAT medium is supported;
                        // packed bytes, baked frames and combined texture skin
                        // need separately verified deformation contracts.
                        if (!texture || source?.format !== Format.RGBA32F || texture.format !== 'rgba32float'
                            || texture.dimension !== '2d' || texture.width !== REALTIME_TEXTURE_JOINTS
                            || texture.height !== 3 || !(texture.usage & GPUTextureUsage.TEXTURE_BINDING)) return undefined;
                        skin = {...geometry,texture,paletteOffset:0,paletteSize:REALTIME_TEXTURE_ROWS*16};
                    } else {
                        const source = sub.descriptorSet.getBuffer(UBOSkinning.BINDING) as WebGPUBuffer | undefined;
                        const nativePalette = source?.gpuBuffer;
                        const palette = nativePalette?.gpuBuffer;
                        if (!palette || !(palette.usage & GPUBufferUsage.UNIFORM) || !UBOSkinning.SIZE
                            || nativePalette.size !== UBOSkinning.SIZE || nativePalette.gpuOffset + nativePalette.size > palette.size) return undefined;
                        skin = {...geometry,palette,paletteOffset:nativePalette.gpuOffset,paletteSize:nativePalette.size};
                    }
                }
                if (draws.length >= MAX_DRAWS) return undefined;
                draws.push({ model, ia, pass, stream: pos.stream, stride: slot.stride, offset: slot.offset, morph, skin });
            }
        }
        return draws;
    }

    private pipeline (native: GPUDevice, draw: Draw): GPURenderPipeline {
        const rs = draw.pass.rasterizerState;
        const depthCompare = draw.pass.depthStencilState.depthFunc === ComparisonFunc.LESS ? 'less' : 'less-equal';
        const cullMode = rs.cullMode === CullMode.NONE ? 'none' : rs.cullMode === CullMode.FRONT ? 'front' : 'back';
        const frontFace = rs.isFrontFaceCCW ? 'ccw' : 'cw';
        const key = `${draw.skin?.texture ? 'texture-skin' : draw.skin && draw.morph ? 'combined' : draw.skin ? 'skin' : draw.morph ? 'morph' : 'rigid'}/${draw.stride}/${draw.offset}/${draw.skin?.jointOffset}/${draw.skin?.weightOffset}/${frontFace}/${cullMode}/${depthCompare}`;
        let pipeline = this.pipelines.get(key);
        if (!pipeline) {
            if (this.pipelines.size >= 64) this.pipelines.clear();
            const combined = !!(draw.skin && draw.morph);
            const shader = draw.skin?.texture ? this.textureSkinModule! : combined ? this.combinedModule! : draw.skin ? this.skinModule! : draw.morph ? this.morphModule! : this.module!;
            const attributes: GPUVertexAttribute[] = [{ shaderLocation: 0, format: 'float32x3', offset: draw.offset }];
            if (draw.skin) attributes.push({ shaderLocation: 1, format: 'uint32x4', offset: draw.skin.jointOffset },
                { shaderLocation: 2, format: 'float32x4', offset: draw.skin.weightOffset });
            pipeline = native.createRenderPipeline({ layout: native.createPipelineLayout({ bindGroupLayouts:[draw.skin?.texture ? this.textureSkinLayout! : combined ? this.combinedLayout! : draw.skin ? this.skinLayout! : draw.morph ? this.morphLayout! : this.layout!] }),
                vertex: { module:shader,entryPoint:combined ? 'vsCombined' : draw.skin ? 'vsSkin' : draw.morph ? 'vsMorph' : 'vs',buffers:[{ arrayStride:draw.stride,attributes }] },
                fragment: { module:shader,entryPoint:'fs',targets:[{ format:'rgba16float' }] },
                primitive: { topology: 'triangle-list', frontFace, cullMode },
                depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare } });
            this.pipelines.set(key, pipeline);
        }
        return pipeline;
    }

    prepare (device: WebGPUDevice, camera: Camera, width: number, height: number, valid: boolean,
        previousViewProj: Mat4, previousProjectionInverse: Mat4, currentOffset: Vec2, previousOffset: Vec2): Texture | undefined {
        const native = device.isLost ? null : device.nativeDevice;
        const features = FormatFeatureBit.RENDER_TARGET | FormatFeatureBit.SAMPLED_TEXTURE;
        const draws = native && (device.getFormatFeatures(Format.RGBA16F) & features) === features && this.collect(camera);
        if (!draws || !native || width <= 0 || height <= 0) {
            this.reason = 'unsupported-visible-geometry-or-device'; this.reset(); return undefined;
        }
        // Immediate queue work must precede the graph's native submissions; do
        // not write into a resource while a GFX encoder still owns it.
        try { assertWebGPUResourceUsesIdle(native); } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message !== 'WEBGPU_BUFFER_COPY_PENDING_USE' && message !== 'WEBGPU_DEVICE_LOST') throw error;
            this.reason = message; this.reset(); return undefined;
        }
        const rows = UBOSkinning.COUNT / 4;
        if (draws.some(d => d.skin && ((!d.skin.texture && (!rows || !Number.isInteger(rows)))
            || d.skin.paletteOffset % native.limits.minUniformBufferOffsetAlignment
            || d.skin.paletteSize > native.limits.maxUniformBufferBindingSize
            || d.skin.paletteSize > native.limits.maxStorageBufferBindingSize))) {
            this.reason = 'unsupported-visible-geometry-or-device'; this.reset(); return undefined;
        }
        if (this.device !== device || this.nativeDevice !== native || (this.skinRows && this.skinRows !== rows)) {
            this.destroy(); this.device = device; this.nativeDevice = native;
        }
        if (!this.module) {
            this.module = native.createShaderModule({ code: WGSL, label: 'AIR rigid per-pixel motion' });
            this.layout = native.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
        }
        if (draws.some(d => d.morph) && !this.morphModule) {
            this.morphModule = native.createShaderModule({ code: MORPH_WGSL, label: 'AIR morph per-pixel motion' });
            this.morphLayout = native.createBindGroupLayout({ entries: [
                { binding: 0, visibility: GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'unfilterable-float' } },
                { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
            ] });
        }
        if (draws.some(d => d.skin && !d.skin.texture) && !this.skinModule) {
            this.skinRows = rows;
            this.skinModule = native.createShaderModule({ code:SKIN_WGSL(rows), label:'AIR skin per-pixel motion' });
            this.skinLayout = native.createBindGroupLayout({ entries:[
                { binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:'uniform'} },
                { binding:1,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'} },
                { binding:2,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'} },
            ] });
            this.skinSnapshotLayout = native.createBindGroupLayout({ entries:[
                { binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'} },
                { binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'} },
            ] });
            const snapshotModule = native.createShaderModule({ code:SKIN_SNAPSHOT_WGSL(rows),label:'AIR real-time skin palette snapshot' });
            this.skinSnapshotPipeline = native.createComputePipeline({ layout:native.createPipelineLayout({bindGroupLayouts:[this.skinSnapshotLayout]}),
                compute:{module:snapshotModule,entryPoint:'snapshot'} });
        }
        if (draws.some(d => d.skin?.texture) && !this.textureSkinModule) {
            this.textureSkinModule = native.createShaderModule({code:SKIN_TEXTURE_WGSL,label:'AIR float joint texture per-pixel motion'});
            this.textureSkinLayout = native.createBindGroupLayout({entries:[
                {binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}},
                {binding:1,visibility:GPUShaderStage.VERTEX,texture:{sampleType:'unfilterable-float'}},
                {binding:2,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}},
            ]});
            this.textureSkinSnapshotLayout = native.createBindGroupLayout({entries:[
                {binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},
                {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
            ]});
            const module = native.createShaderModule({code:SKIN_TEXTURE_SNAPSHOT_WGSL,label:'AIR float joint texture palette snapshot'});
            this.textureSkinSnapshotPipeline = native.createComputePipeline({layout:native.createPipelineLayout({bindGroupLayouts:[this.textureSkinSnapshotLayout]}),
                compute:{module,entryPoint:'snapshot'}});
        }
        if (draws.some(d => d.skin && d.morph) && !this.combinedModule) {
            this.combinedModule = native.createShaderModule({code:COMBINED_WGSL(rows),label:'AIR combined morph and skin per-pixel motion'});
            this.combinedLayout = native.createBindGroupLayout({entries:[
                {binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}},
                {binding:1,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}},
                {binding:2,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}},
                {binding:3,visibility:GPUShaderStage.VERTEX,texture:{sampleType:'unfilterable-float'}},
                {binding:4,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}},
            ]});
        }
        if (!this.texture || this.width !== width || this.height !== height) {
            this.texture?.destroy(); this.depth?.destroy();
            this.texture = device.createTexture(new TextureInfo(TextureType.TEX2D, TextureUsageBit.COLOR_ATTACHMENT|TextureUsageBit.SAMPLED|TextureUsageBit.TRANSFER_SRC, Format.RGBA16F, width, height));
            this.depth = native.createTexture({ size: [width,height], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
            this.width = width; this.height = height; this.reset(); valid = false;
        }
        const encoder = native.createCommandEncoder({ label: 'AIR rigid vectors before temporal resolve' });
        const raster = encoder.beginRenderPass({ colorAttachments: [{ view: (this.texture as WebGPUTexture).gpuTexture.gpuTexture!.createView(), clearValue: { r: 0,g: 0,b: 0,a: 0 }, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: this.depth!.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } });
        const next = new Map<Model, Previous>();
        const liveSnapshots = new Set<GPUBuffer>();
        const snapshotJobs: PreviousSkinPose[] = [];
        const currentMVP = new Mat4(), previousMVP = new Mat4();
        const uniform = new Float32Array(56);
        for (let i = 0; i < draws.length; i++) {
            const draw = draws[i], { model, ia } = draw;
            const inputs = model.subModels.map(sub => sub.inputAssembler as WebGPUInputAssembler);
            const world = model.transform.worldMatrix;
            const prior = this.previous.get(model);
            const priorMorph = prior?.morphs.get(ia);
            const priorSkin = prior?.skins.get(ia);
            const matched = valid && !!prior && inputs.length === prior.inputs.length
                && inputs.every((input,j) => input === prior.inputs[j])
                && matchesDeformationMotionPose(priorMorph,draw.morph,priorSkin,draw.skin);
            if (!next.has(model)) next.set(model,{ world: world.clone(),inputs,morphs:new Map(),skins:new Map() });
            if (draw.morph) next.get(model)!.morphs.set(ia, draw.morph);
            Mat4.multiply(currentMVP,camera.matViewProj,world);
            Mat4.multiply(previousMVP,previousViewProj,matched ? prior.world : world);
            Mat4.toArray(uniform,currentMVP,0); Mat4.toArray(uniform,previousMVP,16); Mat4.toArray(uniform,previousProjectionInverse,32);
            uniform.set([currentOffset.x,currentOffset.y,previousOffset.x,previousOffset.y,width,height,matched?1:0,0],48);
            if (!this.buffers[i]) {
                this.buffers[i] = native.createBuffer({ size: uniform.byteLength, usage: GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST });
                this.bindGroups[i] = native.createBindGroup({ layout: this.layout!, entries: [{ binding:0,resource:{buffer:this.buffers[i]} }] });
            }
            native.queue.writeBuffer(this.buffers[i],0,uniform);
            raster.setPipeline(this.pipeline(native,draw));
            const deformationEntries: GPUBindGroupEntry[] = [{binding:0,resource:{buffer:this.buffers[i]}}];
            if (draw.morph) {
                const m = draw.morph;
                // 60 current + 60 previous f32 weights followed by four u32
                // (WGSL uniform array<vec4f,15> alignment is 16 bytes).
                const data = new Float32Array(124);
                data.set(m.weights, 0);
                data.set(matched ? priorMorph!.weights : m.weights, 60);
                new Uint32Array(data.buffer).set([m.weights.length,m.vertices,0,0],120);
                this.morphBuffers[i] ??= native.createBuffer({ size:data.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST });
                native.queue.writeBuffer(this.morphBuffers[i],0,data);
                deformationEntries.push({binding:draw.skin ? 3 : 1,resource:m.texture.createView()},
                    {binding:draw.skin ? 4 : 2,resource:{buffer:this.morphBuffers[i]}});
            }
            if (draw.skin) {
                const k = draw.skin;
                const snapshot = matched ? priorSkin!.snapshot
                    : native.createBuffer({size:k.paletteSize,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.STORAGE});
                this.skinSnapshots.add(snapshot); liveSnapshots.add(snapshot);
                const pose = {...k,snapshot};
                next.get(model)!.skins.set(ia,pose); snapshotJobs.push(pose);
                const paletteBinding = k.texture ? k.texture.createView() : {buffer:k.palette,offset:k.paletteOffset,size:k.paletteSize};
                // Texture shader explicitly uses current values on invalid
                // history; its owned previous uniform never aliases the live
                // texture. UBO invalid history can bind the current UBO.
                deformationEntries.push({binding:1,resource:paletteBinding},
                    {binding:2,resource:k.texture || matched ? {buffer:snapshot,size:k.paletteSize} : paletteBinding});
            }
            if (draw.morph || draw.skin) {
                raster.setBindGroup(0,native.createBindGroup({layout:draw.skin?.texture ? this.textureSkinLayout! : draw.morph && draw.skin ? this.combinedLayout!
                    : draw.morph ? this.morphLayout! : this.skinLayout!,entries:deformationEntries}));
            } else raster.setBindGroup(0,this.bindGroups[i]);
            const gpuIA=ia.gpuInputAssembler, vb=gpuIA.gpuVertexBuffers[draw.stream];
            raster.setVertexBuffer(0,vb.gpuBuffer!,vb.gpuOffset);
            if (gpuIA.gpuIndexBuffer && ia.indexCount) {
                const ib=gpuIA.gpuIndexBuffer; raster.setIndexBuffer(ib.gpuBuffer!,gpuIA.gpuIndexType,ib.gpuOffset,ib.size);
                raster.drawIndexed(ia.indexCount,1,ia.firstIndex,ia.vertexOffset,0);
            } else raster.draw(ia.vertexCount,1,ia.firstVertex,0);
        }
        raster.end();
        if (snapshotJobs.length) {
            const copy = encoder.beginComputePass({label:'AIR capture actual current skin palette after motion raster'});
            for (const pose of snapshotJobs) {
                copy.setPipeline(pose.texture ? this.textureSkinSnapshotPipeline! : this.skinSnapshotPipeline!);
                copy.setBindGroup(0,native.createBindGroup({layout:pose.texture ? this.textureSkinSnapshotLayout! : this.skinSnapshotLayout!,entries:[
                    {binding:0,resource:pose.texture ? pose.texture.createView() : {buffer:pose.palette,offset:pose.paletteOffset,size:pose.paletteSize}},
                    {binding:1,resource:{buffer:pose.snapshot,size:pose.paletteSize}},
                ]}));
                copy.dispatchWorkgroups(Math.ceil((pose.texture ? REALTIME_TEXTURE_ROWS : rows)/64));
            }
            copy.end();
        }
        native.queue.submit([encoder.finish()]); this.previous = next;
        // Stale snapshots were not used by this raster; their previous native
        // submissions retain their resources until completed.
        for (const snapshot of this.skinSnapshots) if (!liveSnapshots.has(snapshot)) {
            snapshot.destroy(); this.skinSnapshots.delete(snapshot);
        }
        const hasMorph = draws.some(d => d.morph), hasSkin = snapshotJobs.length > 0;
        this.reason = draws.some(d => d.skin?.texture) ? 'native texture skin raster'
            : draws.some(d => d.skin && d.morph) ? 'native combined morph and skin raster'
            : hasSkin ? (hasMorph ? 'native skin and morph raster' : 'native skin raster')
                : hasMorph ? 'native morph raster' : 'native rigid raster';
        return this.texture;
    }
}
