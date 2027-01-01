/*
 Copyright (c) 2020-2023 Xiamen Yaji Software Co., Ltd.

 https://www.cocos.com/

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights to
 use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to do so,
 subject to the following conditions:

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

import {
    API, Format, DescriptorType, Shader, RenderPass, Framebuffer, DescriptorSet, InputAssembler, Device, PipelineState,
    InputState, PipelineStateInfo, PipelineBindPoint,
} from '../gfx';
import type { WebGPUFramebuffer } from '../gfx/webgpu/webgpu-framebuffer';
import type { WebGPUInputAssembler } from '../gfx/webgpu/webgpu-input-assembler';
import type { WebGPUPipelineState } from '../gfx/webgpu/webgpu-pipeline-state';
import type { WebGPUShader } from '../gfx/webgpu/webgpu-shader';
import { SEPARATE_SAMPLER_BINDING_OFFSET } from '../gfx/webgpu/webgpu-commands';
import { Pass } from '../render-scene/core/pass';

type ShaderPipelines = Map<number, PipelineState>;
type InputPipelines = Map<number, ShaderPipelines>;
type RenderPassPipelines = Map<number, InputPipelines>;

// An explicit cold packet may not predict missing late-bound camera/shadow
// resources. Snapshot only the shader's active real projected bindings.
// The normal WebGPU descriptor projection remains authoritative.
function concreteBindings (pass: Pass, shader: Shader, sets: readonly DescriptorSet[]): unknown[] {
    const activeSets = (shader as WebGPUShader).gpuShader?.bindings;
    if (!activeSets) throw new Error('AIR_E_PIPELINE_PREPARE_PACKET');
    const snapshot: unknown[] = [];
    for (const [group, active] of activeSets) {
        if ((group < 0 || group >= 3) && active.length) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
    }
    for (let set = 0; set < 3; set++) {
        const source = sets[set], layout = source?.layout;
        if (!layout) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
        snapshot.push(source, layout);
        const active = activeSets.get(set) || [];
        const resolved = new Set<number>();
        for (const binding of pass.pipelineLayout.setLayouts[set]?.bindings || []) {
            const index = binding.binding;
            const base = active.includes(index);
            const sampler = active.includes(index + SEPARATE_SAMPLER_BINDING_OFFSET);
            if (!base && !sampler) continue;
            if (binding.count !== 1 || layout.bindingIndices[index] === undefined || layout.bindingIndices[index] < 0) {
                throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
            }
            const type = binding.descriptorType;
            const sourceBinding = layout.bindings[layout.bindingIndices[index]];
            if (!sourceBinding || sourceBinding.descriptorType !== type) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
            const need = (resource: unknown): void => {
                if (!resource) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
                snapshot.push(resource);
            };
            if (type === DescriptorType.SAMPLER_TEXTURE) {
                if (base) {
                    const texture = source.getTexture(index);
                    need(texture); snapshot.push(texture?.format);
                    resolved.add(index);
                }
                if (sampler) {
                    need(source.getSampler(index));
                    resolved.add(index + SEPARATE_SAMPLER_BINDING_OFFSET);
                }
            } else if (type === DescriptorType.SAMPLER) {
                if (!base) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
                need(source.getSampler(index)); resolved.add(index);
            } else if (type === DescriptorType.TEXTURE || type === DescriptorType.STORAGE_IMAGE || type === DescriptorType.INPUT_ATTACHMENT) {
                if (!base) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
                const texture = source.getTexture(index);
                need(texture); snapshot.push(texture?.format); resolved.add(index);
            } else if (type === DescriptorType.UNIFORM_BUFFER || type === DescriptorType.DYNAMIC_UNIFORM_BUFFER
                || type === DescriptorType.STORAGE_BUFFER || type === DescriptorType.DYNAMIC_STORAGE_BUFFER) {
                if (!base) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
                need(source.getBuffer(index)); resolved.add(index);
            } else throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
        }
        if (active.some((binding) => !resolved.has(binding))) throw new Error('AIR_E_PIPELINE_PREPARE_BINDINGS');
    }
    return snapshot;
}

export class PipelineStateManager {
    private constructor () {}

    private static _PSOHashMap: Map<number, RenderPassPipelines> = new Map();

    private static _computePSOHashMap: Map<number, ShaderPipelines> = new Map();

    // pass is only needed on TS.
    static getOrCreatePipelineState (device: Device, pass: Pass, shader: Shader, renderPass: RenderPass, ia: InputAssembler): PipelineState {
        const hash1 = pass.hash;
        const hash2 = renderPass.hash;
        const hash3 = ia.attributesHash;
        const hash4 = shader.typedID;

        // Preserve every component and its position: XOR loses both, so different
        // shader/state tuples can otherwise reuse the first tuple's pipeline.
        // Nested numeric maps allocate only on misses, never on a warmed draw path.
        let renderPasses = this._PSOHashMap.get(hash1);
        if (!renderPasses) { this._PSOHashMap.set(hash1, renderPasses = new Map()); }
        let inputs = renderPasses.get(hash2);
        if (!inputs) { renderPasses.set(hash2, inputs = new Map()); }
        let shaders = inputs.get(hash3);
        if (!shaders) { inputs.set(hash3, shaders = new Map()); }
        let pso = shaders.get(hash4);
        if (!pso) {
            const pipelineLayout = pass.pipelineLayout;
            const inputState = new InputState(ia.attributes);
            const psoInfo = new PipelineStateInfo(
                shader,
                pipelineLayout,
                renderPass,
                inputState,
                pass.rasterizerState,
                pass.depthStencilState,
                pass.blendState,
                pass.primitive,
                pass.dynamicStates,
            );
            pso = device.createPipelineState(psoInfo);
            shaders.set(hash4, pso);
        }

        return pso;
    }

    /**
     * Explicit opt-in preparation for a concrete, known offscreen WebGPU draw packet.
     * Supply the actual framebuffer and the global/local descriptor sets that the
     * ordinary queue will bind. The material bindings are the real Pass descriptor
     * set, not an independently assembled placeholder. Unknown/dynamic graph
     * coverage is not implied. This operation does not render or submit a frame.
     */
    static async prepareRenderPipelineStateAsync (
        device: Device,
        pass: Pass,
        shader: Shader,
        framebuffer: Framebuffer,
        ia: InputAssembler,
        globalSet: DescriptorSet,
        localSet: DescriptorSet,
        signal?: AbortSignal,
    ): Promise<PipelineState> {
        if (signal?.aborted) {
            throw Object.assign(new Error('AIR_E_PIPELINE_PREPARE_ABORTED'), { name: 'AbortError', code: 'AIR_E_PIPELINE_PREPARE_ABORTED' });
        }
        if (device.gfxAPI !== API.WEBGPU) throw new Error('AIR_E_PIPELINE_PREPARE_BACKEND');
        const gpuFramebuffer = (framebuffer as WebGPUFramebuffer)?.gpuFramebuffer;
        const gpuIA = (ia as WebGPUInputAssembler)?.gpuInputAssembler;
        const renderPass = framebuffer?.renderPass;
        if (!pass || !shader || !gpuIA || !renderPass || !gpuFramebuffer?.isOffscreen
            || !globalSet || !localSet || !pass.descriptorSet) {
            throw new Error('AIR_E_PIPELINE_PREPARE_PACKET');
        }

        // This deliberately covers concrete complete offscreen targets, not arbitrary
        // swapchain, subpass or unknown compatibility recipes. The actual normal
        // WebGPU beginRenderPass selects samples from color resolve attachments;
        // verify declared render pass and native framebuffer agree before warming.
        const colors = gpuFramebuffer.gpuColorTextures;
        const attachments = renderPass.colorAttachments;
        if (!attachments.length || colors.length !== attachments.length || renderPass.subPasses.length) {
            throw new Error('AIR_E_PIPELINE_PREPARE_TARGET');
        }
        let samples = 1;
        for (const color of colors) {
            if (color.resolveTex) samples = color.samples > 1 ? 4 : 1;
        }
        const depth = gpuFramebuffer.gpuDepthStencilTexture;
        const depthAttachment = renderPass.depthStencilAttachment?.format !== Format.UNKNOWN
            ? renderPass.depthStencilAttachment : null;
        if (attachments.some((attachment, index) => {
            const color = colors[index];
            return !color?.gpuTexture || color.format !== attachment.format || color.samples !== samples
                || (samples > 1 && !color.resolveTex?.gpuTexture)
                || attachment.sampleCount !== samples;
        }) || (!!depth !== !!depthAttachment)
            || (depth && depthAttachment && (!depth.gpuTexture || depth.format !== depthAttachment.format
                || depth.samples !== samples || depthAttachment.sampleCount !== samples))) {
            throw new Error('AIR_E_PIPELINE_PREPARE_TARGET');
        }

        const sets = [globalSet, pass.descriptorSet, localSet];
        const bindings = concreteBindings(pass, shader, sets);
        const views = colors.map((color) => ({
            color: color.gpuTexture, resolve: color.resolveTex?.gpuTexture,
            format: color.format, samples: color.samples,
        }));
        const depthView = depth?.gpuTexture, depthFormat = depth?.format, depthSamples = depth?.samples;
        const hash = renderPass.hash, passHash = pass.hash, shaderID = shader.typedID, iaHash = ia.attributesHash;
        // Use the normal ordered four-component map, not a disconnected warming cache.
        const pso = this.getOrCreatePipelineState(device, pass, shader, renderPass, ia) as WebGPUPipelineState;
        if (typeof pso.prepareAsync !== 'function') throw new Error('AIR_E_PIPELINE_PREPARE_BACKEND');
        // The normal bindStates sets samples on the shared GPU IA. Do not mutate the
        // caller's live IA while an independent preparation is running.
        await pso.prepareAsync({ ...gpuIA, samples }, sets, signal);
        const currentFramebuffer = (framebuffer as WebGPUFramebuffer).gpuFramebuffer;
        const currentColors = currentFramebuffer?.gpuColorTextures;
        const currentDepth = currentFramebuffer?.gpuDepthStencilTexture;
        if (framebuffer.renderPass !== renderPass || renderPass.hash !== hash
            || currentFramebuffer !== gpuFramebuffer || !currentFramebuffer?.isOffscreen
            || currentColors.length !== views.length || currentColors.some((color, index) => {
                const view = views[index];
                return color.gpuTexture !== view.color || color.resolveTex?.gpuTexture !== view.resolve
                    || color.format !== view.format || color.samples !== view.samples;
            }) || currentDepth?.gpuTexture !== depthView || currentDepth?.format !== depthFormat
            || currentDepth?.samples !== depthSamples || pass.hash !== passHash || pass.descriptorSet !== sets[1]
            || shader.typedID !== shaderID || ia.attributesHash !== iaHash
            || (ia as WebGPUInputAssembler).gpuInputAssembler !== gpuIA) {
            throw new Error('AIR_E_PIPELINE_PREPARE_PACKET_STALE');
        }
        const current = concreteBindings(pass, shader, sets);
        if (bindings.length !== current.length || bindings.some((value, index) => value !== current[index])) {
            throw new Error('AIR_E_PIPELINE_PREPARE_PACKET_STALE');
        }
        return pso;
    }

    /**
     * @en Get or create a compute pipeline state.
     * A compute pipeline only depends on the shader variant and the pipeline layout,
     * both carried by the pass. Keep pass.hash and shader.typedID as independent
     * keys, without the graphics-side renderPass/inputState factors.
     * @zh 获取或创建计算管线状态。
     * 计算管线仅依赖于着色器变体与管线布局（均由 pass 携带），
     * 因此分别按 pass.hash 和 shader.typedID 缓存，不包含 renderPass/顶点布局因子。
     */
    static getOrCreateComputePipelineState (device: Device, pass: Pass, shader: Shader): PipelineState {
        const hash1 = pass.hash;
        const hash2 = shader.typedID;

        let shaders = this._computePSOHashMap.get(hash1);
        if (!shaders) { this._computePSOHashMap.set(hash1, shaders = new Map()); }
        let pso = shaders.get(hash2);
        if (!pso) {
            const pipelineLayout = pass.pipelineLayout;
            const psoInfo = new PipelineStateInfo(
                shader,
                pipelineLayout,
            );
            psoInfo.bindPoint = PipelineBindPoint.COMPUTE;
            pso = device.createPipelineState(psoInfo);
            shaders.set(hash2, pso);
        }

        return pso;
    }
}
