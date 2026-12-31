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
import { MeshRenderer } from '../../cocos/3d/framework/mesh-renderer';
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

interface Draw {
    readonly model: Model;
    readonly ia: WebGPUInputAssembler;
    readonly pass: Pass;
    readonly stream: number;
    readonly stride: number;
    readonly offset: number;
}
interface Previous { world: Mat4; inputs: readonly WebGPUInputAssembler[]; }
const MAX_DRAWS = 128;

/** Opt-in rigid opaque native WebGPU pilot. Unsupported visible renderers
 * invalidate the entire frame rather than silently produce false vectors. */
export class TAAAutoRigidMotion {
    private previous = new Map<Model, Previous>();
    private texture: Texture | undefined;
    private depth: GPUTexture | undefined;
    private module: GPUShaderModule | undefined;
    private layout: GPUBindGroupLayout | undefined;
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    private readonly buffers: GPUBuffer[] = [];
    private readonly bindGroups: GPUBindGroup[] = [];
    private device: WebGPUDevice | undefined;
    private width = 0;
    private height = 0;
    reason = '';

    reset (): void { this.previous.clear(); }
    destroy (): void {
        this.reset();
        this.texture?.destroy(); this.texture = undefined;
        this.depth?.destroy(); this.depth = undefined;
        for (const buffer of this.buffers) buffer.destroy();
        this.buffers.length = this.bindGroups.length = 0;
        this.module = undefined; this.layout = undefined; this.device = undefined; this.pipelines.clear();
    }

    private collect (camera: Camera): Draw[] | undefined {
        if (camera.clearDepth !== 1 || !(camera.clearFlag & ClearFlagBit.DEPTH)) return undefined;
        const draws: Draw[] = [];
        for (const model of camera.scene?.models || []) {
            if (!model.enabled || !model.node || (((camera.visibility & model.node.layer) !== model.node.layer) && !(camera.visibility & model.visFlags))) continue;
            const mesh = model.node.getComponent(MeshRenderer)?.mesh;
            if (model.constructor !== Model || !mesh || mesh.struct.dynamic || mesh.struct.morph) return undefined;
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
                if (draws.length >= MAX_DRAWS) return undefined;
                draws.push({ model, ia, pass, stream: pos.stream, stride: slot.stride, offset: slot.offset });
            }
        }
        return draws;
    }

    private pipeline (native: GPUDevice, draw: Draw): GPURenderPipeline {
        const rs = draw.pass.rasterizerState;
        const depthCompare = draw.pass.depthStencilState.depthFunc === ComparisonFunc.LESS ? 'less' : 'less-equal';
        const cullMode = rs.cullMode === CullMode.NONE ? 'none' : rs.cullMode === CullMode.FRONT ? 'front' : 'back';
        const frontFace = rs.isFrontFaceCCW ? 'ccw' : 'cw';
        const key = `${draw.stride}/${draw.offset}/${frontFace}/${cullMode}/${depthCompare}`;
        let pipeline = this.pipelines.get(key);
        if (!pipeline) {
            if (this.pipelines.size >= 64) this.pipelines.clear();
            pipeline = native.createRenderPipeline({ layout: native.createPipelineLayout({ bindGroupLayouts: [this.layout!] }),
                vertex: { module: this.module!, entryPoint: 'vs', buffers: [{ arrayStride: draw.stride, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: draw.offset }] }] },
                fragment: { module: this.module!, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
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
        if (this.device !== device) { this.destroy(); this.device = device; }
        if (!this.module) {
            this.module = native.createShaderModule({ code: WGSL, label: 'AIR rigid per-pixel motion' });
            this.layout = native.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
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
        const currentMVP = new Mat4(), previousMVP = new Mat4();
        const uniform = new Float32Array(56);
        for (let i = 0; i < draws.length; i++) {
            const draw = draws[i], { model, ia } = draw;
            const inputs = model.subModels.map(sub => sub.inputAssembler as WebGPUInputAssembler);
            const world = model.transform.worldMatrix;
            const prior = this.previous.get(model);
            const matched = valid && !!prior && inputs.length === prior.inputs.length && inputs.every((input,j) => input === prior.inputs[j]);
            if (!next.has(model)) next.set(model,{ world: world.clone(),inputs });
            Mat4.multiply(currentMVP,camera.matViewProj,world);
            Mat4.multiply(previousMVP,previousViewProj,matched ? prior.world : world);
            Mat4.toArray(uniform,currentMVP,0); Mat4.toArray(uniform,previousMVP,16); Mat4.toArray(uniform,previousProjectionInverse,32);
            uniform.set([currentOffset.x,currentOffset.y,previousOffset.x,previousOffset.y,width,height,matched?1:0,0],48);
            if (!this.buffers[i]) {
                this.buffers[i] = native.createBuffer({ size: uniform.byteLength, usage: GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST });
                this.bindGroups[i] = native.createBindGroup({ layout: this.layout!, entries: [{ binding:0,resource:{buffer:this.buffers[i]} }] });
            }
            native.queue.writeBuffer(this.buffers[i],0,uniform);
            raster.setPipeline(this.pipeline(native,draw)); raster.setBindGroup(0,this.bindGroups[i]);
            const gpuIA=ia.gpuInputAssembler, vb=gpuIA.gpuVertexBuffers[draw.stream];
            raster.setVertexBuffer(0,vb.gpuBuffer!,vb.gpuOffset);
            if (gpuIA.gpuIndexBuffer && ia.indexCount) {
                const ib=gpuIA.gpuIndexBuffer; raster.setIndexBuffer(ib.gpuBuffer!,gpuIA.gpuIndexType,ib.gpuOffset,ib.size);
                raster.drawIndexed(ia.indexCount,1,ia.firstIndex,ia.vertexOffset,0);
            } else raster.draw(ia.vertexCount,1,ia.firstVertex,0);
        }
        raster.end(); native.queue.submit([encoder.finish()]); this.previous = next;
        this.reason = ''; return this.texture;
    }
}
