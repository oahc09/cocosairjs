/*
 Copyright (c) 2024 Xiamen Yaji Software Co., Ltd.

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

import { PipelineState, PipelineStateInfo } from '../base/pipeline-state';
import { IWebGPUGPUInputAssembler, IWebGPUGPUPipelineState } from './webgpu-gpu-objects';
import { WebGPURenderPass } from './webgpu-render-pass';
import { WebGPUShader } from './webgpu-shader';
import { BlendFactor, BlendOp, CullMode, DynamicStateFlagBit, Format, FormatInfos, FormatType, PipelineBindPoint, PrimitiveMode, ShaderStageFlagBit } from '../base/define';
import { reflectWGSLFragmentOutputs } from '../../../air/rendering/shader-output-interface';
import { DescriptorSet } from '../base/descriptor-set';
import { WebGPUDescriptorSet } from './webgpu-descriptor-set';
import { WebGPUDescriptorSetLayout } from './webgpu-descriptor-set-layout';
import { DescriptorSetLayoutBinding, DescriptorSetLayoutInfo, PipelineLayoutInfo, DescriptorSetInfo, ViewDimension, SampleType } from '../base/define';
import { WebGPUPipelineLayout } from './webgpu-pipeline-layout';
import {
    GFXFormatToWGPUFormat,
    WebGPUBlendFactors,
    WebGPUBlendOps,
    WebGPUCompereFunc,
    WebGPUStencilOp,
    GFXFormatToWGPUVertexFormat,
    WebGPUBlendMask,
    SEPARATE_SAMPLER_BINDING_OFFSET,
} from './webgpu-commands';
import { WebGPUDeviceManager } from './define';

const WebPUPrimitives: GPUPrimitiveTopology[] = [
    'point-list',
    'line-list',
    'line-strip',
    'line-strip',   // no line_loop in webgpu
    'line-list',
    'line-strip',
    'line-list',
    'triangle-list',
    'triangle-strip',
    'triangle-strip',
    'triangle-list',
    'triangle-strip',
    'triangle-strip',
    'triangle-strip',    // no quad
];

type RenderIdentity = {
    state: IWebGPUGPUPipelineState;
    device: GPUDevice;
    layout: GPUPipelineLayout | GPUAutoLayoutMode;
    vertex: GPUShaderModule;
    fragment: GPUShaderModule | undefined;
    shape: string;
};
type Preparation = {
    identity: RenderIdentity;
    subscribers: Set<(value?: GPURenderPipeline, error?: unknown) => void>;
    stop: (error: unknown) => void;
};
type DeviceLoss = { lost: boolean; waiters: Set<() => void> };
const preparationLoss = new WeakMap<GPUDevice, DeviceLoss>();

function deviceLoss (device: GPUDevice): DeviceLoss {
    let record = preparationLoss.get(device);
    if (!record) {
        record = { lost: false, waiters: new Set() };
        preparationLoss.set(device, record);
        const loss = record;
        const notify = (): void => {
            loss.lost = true;
            for (const waiter of loss.waiters) waiter();
            loss.waiters.clear();
        };
        void device.lost.then(notify, notify);
    }
    return record;
}

function preparationError (code: string): Error {
    return Object.assign(new Error(code), { code });
}

function abortedPreparation (): Error {
    return Object.assign(preparationError('AIR_E_PIPELINE_PREPARE_ABORTED'), { name: 'AbortError' });
}

function sameIdentity (a: RenderIdentity | undefined, b: RenderIdentity): boolean {
    return !!a && a.state === b.state && a.device === b.device && a.layout === b.layout
        && a.vertex === b.vertex && a.fragment === b.fragment && a.shape === b.shape;
}

export class WebGPUPipelineState extends PipelineState {
    get gpuPipelineState (): IWebGPUGPUPipelineState {
        return this._gpuPipelineState!;
    }

    private _gpuPipelineState: IWebGPUGPUPipelineState | null = null;
    private _projectedSets: WebGPUDescriptorSet[] = [];
    private _shaderSetLayouts: WebGPUDescriptorSetLayout[] = [];
    private _preparation?: Preparation;
    private _nativeIdentity?: RenderIdentity;
    private _nativeAsyncReady = false;
    private _preparationEnabled = false;
    private _ownerDevice?: GPUDevice | null;

    private _invalidatePreparation (): void {
        this._preparation?.stop(preparationError('AIR_E_PIPELINE_PREPARE_STALE'));
        this._nativeIdentity = undefined;
        this._nativeAsyncReady = false;
    }
    public prepareDescriptorSet (set: number, source?: DescriptorSet): WebGPUDescriptorSet {
        const device = WebGPUDeviceManager.instance;
        const owner = this._pipelineLayout as WebGPUPipelineLayout;
        let layout = owner.setLayouts[set];
        const sampleTypes = this._shaderSetLayouts[set].bindings.map((original) => {
            const index = original.binding;
            const present = source?.layout?.bindingIndices[index] !== undefined && source.layout.bindingIndices[index] >= 0;
            const texture = present ? source!.getTexture(index) : null;
            if (texture && (FormatInfos[texture.format].hasDepth
                || ([Format.R32F, Format.RG32F, Format.RGBA32F].includes(texture.format) && !device.floatFilterable))) {
                return SampleType.UNFILTERABLE_FLOAT;
            }
            return original.sampleType;
        });
        if (sampleTypes.some((type, i) => type !== layout.bindings[i].sampleType)) {
            const bindings = this._shaderSetLayouts[set].bindings.map((original, i) => {
                const binding = new DescriptorSetLayoutBinding(); binding.copy(original);
                binding.sampleType = sampleTypes[i]; return binding;
            });
            const previous = layout;
            layout = device.createDescriptorSetLayout(new DescriptorSetLayoutInfo(bindings));
            owner.changeSetLayout(set, layout as WebGPUDescriptorSetLayout);
            this._projectedSets[set]?.destroy(); delete this._projectedSets[set];
            if (previous !== this._shaderSetLayouts[set]) previous.destroy();
            this._gpuPipelineState!.pipelineState!.layout = owner.fetchPipelineLayout();
            this._invalidatePreparation();
            this._gpuPipelineState!.nativePipeline = undefined;
        }
        let target = this._projectedSets[set];
        if (!target) target = this._projectedSets[set] = WebGPUDeviceManager.instance.createDescriptorSet(new DescriptorSetInfo(layout)) as WebGPUDescriptorSet;
        for (const binding of layout.bindings) {
            const index = binding.binding;
            const present = source?.layout?.bindingIndices[index] !== undefined && source.layout.bindingIndices[index] >= 0;
            target.bindBuffer(index, (present ? source!.getBuffer(index) : null)!);
            target.bindTexture(index, (present ? source!.getTexture(index) : null)!);
            target.bindSampler(index, (present ? source!.getSampler(index) : null)!);
        }
        target.prepare();
        return target;
    }

    private _locations: Map<string, number> = new Map<string, number>();
    public initialize (info: Readonly<PipelineStateInfo>): void {
        this._invalidatePreparation();
        this._preparationEnabled = false;
        this._primitive = info.primitive;
        this._shader = info.shader;
        const shader = info.shader as WebGPUShader;
        const device = WebGPUDeviceManager.instance;
        this._ownerDevice = device.nativeDevice;
        const setLayouts: WebGPUDescriptorSetLayout[] = [];
        for (let set = 0; set < 3; set++) {
            const bindings: DescriptorSetLayoutBinding[] = [];
            for (const original of info.pipelineLayout.setLayouts[set]?.bindings || []) {
                const active = shader.gpuShader.bindings.get(set) || [];
                if (!active.includes(original.binding) && !active.includes(original.binding + SEPARATE_SAMPLER_BINDING_OFFSET)) continue;
                if (original.count !== 1) throw new Error('WEBGPU_BINDING_ARRAY_UNSUPPORTED');
                const binding = new DescriptorSetLayoutBinding();
                binding.copy(original);
                binding.stageFlags = 0;
                for (const stage of shader.gpuShader.gpuStages) {
                    if ((stage.bindings[set] || []).some((index) => index === original.binding || index === original.binding + SEPARATE_SAMPLER_BINDING_OFFSET)) binding.stageFlags |= stage.type;
                }
                for (const stage of shader.gpuShader.gpuStages) {
                    const declaration = new RegExp(`@group\\(${set}\\)\\s*@binding\\(${binding.binding}\\)\\s*var(?:<[^>]+>)?\\s+\\w+\\s*:\\s*(\\w+)(?:<([^>]+)>)?`).exec(stage.source);
                    if (!declaration) continue;
                    const nativeType = declaration[1];
                    if (!nativeType.startsWith('texture_')) continue;
                    binding.viewDimension = nativeType.includes('cube_array') ? ViewDimension.TEXCUBE_ARRAY
                        : nativeType.includes('cube') ? ViewDimension.TEXCUBE
                        : nativeType.includes('3d') ? ViewDimension.TEX3D
                        : nativeType.includes('2d_array') ? ViewDimension.TEX2D_ARRAY
                        : nativeType.includes('1d') ? ViewDimension.TEX1D : ViewDimension.TEX2D;
                    if (declaration[2] === 'u32') binding.sampleType = SampleType.UINT;
                    else if (declaration[2] === 'i32') binding.sampleType = SampleType.SINT;
                }
                bindings.push(binding);
            }
            setLayouts.push(device.createDescriptorSetLayout(new DescriptorSetLayoutInfo(bindings)) as WebGPUDescriptorSetLayout);
        }
        this._pipelineLayout = device.createPipelineLayout(new PipelineLayoutInfo(setLayouts));
        this._shaderSetLayouts = setLayouts;
        (this._pipelineLayout as WebGPUPipelineLayout).fetchPipelineLayout();
        this._rs = info.rasterizerState;
        this._dss = info.depthStencilState;
        this._bs = info.blendState;
        this._is = info.inputState;
        this._renderPass = info.renderPass;
        this._dynamicStates = info.dynamicStates;

        const dynamicStates: DynamicStateFlagBit[] = [];
        for (let i = 0; i < 31; i++) {
            if (this._dynamicStates & (1 << i)) {
                dynamicStates.push(1 << i);
            }
        }

        const gpuShader = info.shader as WebGPUShader;
        const pipelineLayoutObj = this._pipelineLayout as WebGPUPipelineLayout;
        const shaderStages = gpuShader.gpuShader.gpuStages;

        if (info.bindPoint === PipelineBindPoint.COMPUTE) {
            // ---- Compute Pipeline ----
            let computeStage: GPUProgrammableStage | undefined;
            const stageSize = shaderStages.length;
            for (let i = 0; i < stageSize; i++) {
                if (shaderStages[i].type === ShaderStageFlagBit.COMPUTE) {
                    computeStage = shaderStages[i].gpuShader!;
                }
            }

            const computeDesc: GPUComputePipelineDescriptor = {
                layout: pipelineLayoutObj.gpuPipelineLayout!.nativePipelineLayout,
                compute: computeStage!,
            };

            this._gpuPipelineState = {
                gpuPrimitive: 'triangle-list' as GPUPrimitiveTopology,
                gpuShader: gpuShader.gpuShader,
                gpuPipelineLayout: pipelineLayoutObj.gpuPipelineLayout,
                rs: info.rasterizerState,
                dss: info.depthStencilState,
                stencilRef: 0,
                bs: info.blendState,
                gpuRenderPass: null,
                dynamicStates,
                pipelineState: computeDesc,
                nativePipeline: undefined,
            };
        } else {
            // ---- Render Pipeline ----
            const constantFactors: BlendFactor[] = [];
            for (const target of this._bs.targets) {
                if (target.blend && target.blendEq !== BlendOp.MIN && target.blendEq !== BlendOp.MAX) {
                    constantFactors.push(target.blendSrc, target.blendDst);
                }
            }
            if (constantFactors.some((factor) => factor === BlendFactor.CONSTANT_ALPHA || factor === BlendFactor.ONE_MINUS_CONSTANT_ALPHA)
                && constantFactors.some((factor) => factor === BlendFactor.CONSTANT_COLOR || factor === BlendFactor.ONE_MINUS_CONSTANT_COLOR)) {
                throw new Error('WEBGPU_MIXED_BLEND_CONSTANT_UNSUPPORTED');
            }
            // colorstates
            const colorAttachments = this._renderPass.colorAttachments;
            const colorDescs: GPUColorTargetState[] = [];
            const colAttachmentSize = colorAttachments.length;
            const fragment = shaderStages.find((stage) => stage.type === ShaderStageFlagBit.FRAGMENT);
            const outputs = fragment ? reflectWGSLFragmentOutputs(fragment.source, fragment.gpuShader?.entryPoint || 'main')
                : { status: 'unknown' as const, reason: 'Fragment stage was not found.' };
            if (colAttachmentSize > 1 && outputs.status === 'unknown') {
                throw Object.assign(new Error(`Cannot determine fragment outputs for MRT: ${outputs.reason}`),
                    { code: 'AIR_E_FRAGMENT_OUTPUTS_UNKNOWN', shader: gpuShader.name, stage: 'fragment' });
            }
            for (let i = 0; i < colAttachmentSize; i++) {
                const target = this._bs.targets[this._bs.isIndepend ? i : 0];
                if (!target) throw new Error(`WEBGPU_BLEND_TARGET_MISSING: ${i}`);
                const writes = outputs.status === 'unknown' || outputs.locations.includes(i);
                const formatType = FormatInfos[colorAttachments[i].format].type;
                const integer = formatType === FormatType.INT || formatType === FormatType.UINT;
                const colDesc: GPUColorTargetState = {
                    format: GFXFormatToWGPUFormat(colorAttachments[i].format),
                    writeMask: writes ? WebGPUBlendMask(target.blendColorMask) : 0,
                };
                if (writes && target.blend && !integer) {
                    const colorMinMax = target.blendEq === BlendOp.MIN || target.blendEq === BlendOp.MAX;
                    const alphaMinMax = target.blendAlphaEq === BlendOp.MIN || target.blendAlphaEq === BlendOp.MAX;
                    colDesc.blend = {
                        color: {
                            dstFactor: colorMinMax ? 'one' : WebGPUBlendFactors[target.blendDst],
                            operation: WebGPUBlendOps[target.blendEq],
                            srcFactor: colorMinMax ? 'one' : WebGPUBlendFactors[target.blendSrc],
                        },
                        alpha: {
                            dstFactor: alphaMinMax ? 'one' : WebGPUBlendFactors[target.blendDstAlpha],
                            operation: WebGPUBlendOps[target.blendAlphaEq],
                            srcFactor: alphaMinMax ? 'one' : WebGPUBlendFactors[target.blendSrcAlpha],
                        },
                    };
                }
                colorDescs.push(colDesc);
            }

            let vertexStage: GPUProgrammableStage;
            let fragmentStage: GPUProgrammableStage;
            const stageSize = shaderStages.length;
            for (let i = 0; i < stageSize; i++) {
                if (shaderStages[i].type === ShaderStageFlagBit.VERTEX) { vertexStage = shaderStages[i].gpuShader!; }
                if (shaderStages[i].type === ShaderStageFlagBit.FRAGMENT) { fragmentStage = shaderStages[i].gpuShader!; }
            }

            const shaderAttrs = gpuShader.attributes;
            const attrsSize = shaderAttrs.length;
            for (let i = 0; i < attrsSize; i++) {
                this._locations.set(shaderAttrs[i].name, shaderAttrs[i].location);
            }
            const stripTopology = (info.primitive === PrimitiveMode.LINE_STRIP || info.primitive === PrimitiveMode.TRIANGLE_STRIP);
            const renderPplDesc: GPURenderPipelineDescriptor = {
                layout: pipelineLayoutObj.gpuPipelineLayout!.nativePipelineLayout,
                vertex: {
                    module: vertexStage!.module,
                    entryPoint: vertexStage!.entryPoint,
                    buffers: [],
                },
                primitive: {
                    topology: WebPUPrimitives[info.primitive],
                    frontFace: this._rs.isFrontFaceCCW ? 'ccw' : 'cw',
                    cullMode: this._rs.cullMode === CullMode.NONE ? 'none' : (this._rs.cullMode === CullMode.FRONT) ? 'front' : 'back',
                },

                fragment: {
                    module: fragmentStage!.module,
                    entryPoint: fragmentStage!.entryPoint,
                    targets: colorDescs,
                },
            };
            if (stripTopology) renderPplDesc.primitive!.stripIndexFormat = 'uint16';

            // depthstencil states
            let stencilRef = 0;
            if (this._renderPass.depthStencilAttachment?.format !== Format.UNKNOWN) {
                const dssDesc = {} as GPUDepthStencilState;
                dssDesc.format = GFXFormatToWGPUFormat(this._renderPass.depthStencilAttachment!.format);
                dssDesc.depthWriteEnabled = this._dss.depthWrite;
                dssDesc.depthCompare = this._dss.depthTest ? WebGPUCompereFunc[this._dss.depthFunc] : 'always';
                let stencilReadMask = 0;
                let stencilWriteMask = 0;

                if (this._dss.stencilTestFront) {
                    dssDesc.stencilFront = {
                        compare: WebGPUCompereFunc[this._dss.stencilFuncFront],
                        depthFailOp: WebGPUStencilOp[this._dss.stencilZFailOpFront],
                        passOp: WebGPUStencilOp[this._dss.stencilPassOpFront],
                        failOp: WebGPUStencilOp[this._dss.stencilFailOpFront],
                    };
                    stencilReadMask |= this._dss.stencilReadMaskFront;
                    stencilWriteMask |= this._dss.stencilWriteMaskFront;
                    stencilRef |= this._dss.stencilRefFront;
                }
                if (this._dss.stencilTestBack) {
                    dssDesc.stencilBack = {
                        compare: WebGPUCompereFunc[this._dss.stencilFuncBack],
                        depthFailOp: WebGPUStencilOp[this._dss.stencilZFailOpBack],
                        passOp: WebGPUStencilOp[this._dss.stencilPassOpBack],
                        failOp: WebGPUStencilOp[this._dss.stencilFailOpBack],
                    };
                    stencilReadMask |= this._dss.stencilReadMaskBack;
                    stencilWriteMask |= this._dss.stencilWriteMaskBack;
                    stencilRef |= this._dss.stencilRefBack;
                }
                dssDesc.stencilReadMask = stencilReadMask;
                dssDesc.stencilWriteMask = stencilWriteMask;
                dssDesc.depthBias = this._rs.depthBias;
                dssDesc.depthBiasSlopeScale = this._rs.depthBiasSlop;
                dssDesc.depthBiasClamp = this._rs.depthBiasClamp;
                renderPplDesc.depthStencil = dssDesc;
            }

            this._gpuPipelineState = {
                gpuPrimitive: WebPUPrimitives[info.primitive],
                gpuShader: gpuShader.gpuShader,
                gpuPipelineLayout: pipelineLayoutObj.gpuPipelineLayout,
                rs: info.rasterizerState,
                dss: info.depthStencilState,
                stencilRef,
                bs: info.blendState,
                gpuRenderPass: (info.renderPass as WebGPURenderPass).gpuRenderPass,
                dynamicStates,
                pipelineState: renderPplDesc,
                nativePipeline: undefined,
            };
        }
    }

    protected _getShaderLocation (name: string): number | undefined {
        return this._locations.get(name);
    }

    public updatePipelineLayout (): void {
        if (this._gpuPipelineState && this._gpuPipelineState.pipelineState) {
            const state = this._gpuPipelineState.pipelineState;
            const layout = (this._pipelineLayout as WebGPUPipelineLayout).gpuPipelineLayout!.nativePipelineLayout;
            if (state.layout !== layout) {
                this._invalidatePreparation();
                // Legacy callers retain their historical behavior; opt-in entries must not
                // survive a change in native pipeline layout.
                if (this._preparationEnabled) this._gpuPipelineState.nativePipeline = undefined;
                state.layout = layout;
            }
        }
    }

    // Exact descriptor construction shared by the synchronous draw and opt-in preparation.
    // Never pass the mutable cached descriptor to an asynchronous driver operation.
    private _renderDescriptor (ia: IWebGPUGPUInputAssembler): GPURenderPipelineDescriptor {
        const pipelineState = this._gpuPipelineState!.pipelineState! as GPURenderPipelineDescriptor;
        // Render pipeline
        const gpuShader = this.shader;
        const shaderAttrs = gpuShader.attributes;
        const vertexAttrs: GPUVertexBufferLayout[] = [];
        const emptyPushAttr: string[] = [];
        const streamCount = ia.gpuVertexBuffers.length;
        for (let i = 0; i < streamCount; i++) {
            const currBufferLayout: GPUVertexBufferLayout = {
                arrayStride: 0,
                attributes: [],
            };
            const currAttrs: GPUVertexAttribute[] = [];
            const shaderAttrSize = shaderAttrs.length;
            for (let j = 0; j < shaderAttrSize; j++) {
                const shaderAttr = shaderAttrs[j];
                let hasAttr = false;
                const gpuAttrSize = ia.gpuAttribs.length;
                for (let k = 0; k < gpuAttrSize; k++) {
                    const gpuAttr = ia.gpuAttribs[k];
                    const attr = ia.attributes[k];
                    if (attr.name === shaderAttr.name) {
                        hasAttr = true;
                        const loc = shaderAttr.location;
                        if (attr.stream === i) {
                            currBufferLayout.arrayStride = gpuAttr.stride;
                            currBufferLayout.stepMode = attr.isInstanced ? 'instance' : 'vertex';
                            const attrLayout: GPUVertexAttribute = {
                                format: GFXFormatToWGPUVertexFormat(attr.format),
                                offset: gpuAttr.offset,
                                shaderLocation: loc,
                            };
                            currAttrs.push(attrLayout);
                        }
                        break;
                    }
                }
                const format = shaderAttr.format;
                if (!hasAttr && !emptyPushAttr.includes(shaderAttr.name)
                    && (FormatInfos[format].size <= ia.gpuVertexBuffers[i].stride)) {
                    emptyPushAttr.push(shaderAttr.name);
                    const attrLayout: GPUVertexAttribute = {
                        format: GFXFormatToWGPUVertexFormat(format),
                        offset: 0,
                        shaderLocation: shaderAttr.location,
                    };
                    currAttrs.push(attrLayout);
                }
            }

            if (currAttrs.length) {
                currBufferLayout.attributes = currAttrs;
                vertexAttrs.push(currBufferLayout);
            }
        }

        return {
            ...pipelineState,
            vertex: { ...pipelineState.vertex, buffers: vertexAttrs },
            primitive: pipelineState.primitive && { ...pipelineState.primitive },
            fragment: pipelineState.fragment && {
                ...pipelineState.fragment,
                targets: Array.from(pipelineState.fragment.targets, (target) => target && ({
                    ...target,
                    blend: target.blend && { color: { ...target.blend.color }, alpha: { ...target.blend.alpha } },
                })),
            },
            depthStencil: pipelineState.depthStencil && {
                ...pipelineState.depthStencil,
                stencilFront: pipelineState.depthStencil.stencilFront && { ...pipelineState.depthStencil.stencilFront },
                stencilBack: pipelineState.depthStencil.stencilBack && { ...pipelineState.depthStencil.stencilBack },
            },
            multisample: { count: ia.samples },
        };
    }

    private _identity (device: GPUDevice, descriptor: GPURenderPipelineDescriptor): RenderIdentity {
        // Native modules/layout are identity objects; the rest is the actual serializable
        // descriptor, not an IA pointer or an unordered/hash-only approximation.
        return {
            state: this._gpuPipelineState!,
            device,
            layout: descriptor.layout,
            vertex: descriptor.vertex.module,
            fragment: descriptor.fragment?.module,
            shape: JSON.stringify({
                ...descriptor, layout: undefined,
                vertex: { ...descriptor.vertex, module: undefined },
                fragment: descriptor.fragment && { ...descriptor.fragment, module: undefined },
            }),
        };
    }

    public prepare (ia: IWebGPUGPUInputAssembler, forceUpdate: boolean = false): void {
        const state = this._gpuPipelineState!;
        // Preserve the existing warm synchronous path for callers that never opt in.
        if (state.nativePipeline && !forceUpdate && !this._preparationEnabled) return;
        const manager = WebGPUDeviceManager.instance;
        const nativeDevice = manager.nativeDevice;
        if (this._preparationEnabled && (!nativeDevice || nativeDevice !== this._ownerDevice || manager.isLost || deviceLoss(nativeDevice).lost)) {
            this._invalidatePreparation();
            state.nativePipeline = undefined;
            throw preparationError('AIR_E_PIPELINE_PREPARE_DEVICE');
        }
        const pipelineState = state.pipelineState!;
        if ('compute' in pipelineState) {
            if (state.nativePipeline && !forceUpdate) return;
            state.nativePipeline = nativeDevice?.createComputePipeline(pipelineState);
            return;
        }
        const descriptor = this._renderDescriptor(ia);
        const key = this._preparationEnabled && nativeDevice ? this._identity(nativeDevice, descriptor) : undefined;
        if (state.nativePipeline && !forceUpdate && key && sameIdentity(this._nativeIdentity, key)) return;
        // The normal draw remains synchronous and independent of a pending opt-in
        // task. An interrupted preparation must not later overwrite this draw's slot.
        this._invalidatePreparation();
        state.pipelineState = descriptor;
        state.nativePipeline = nativeDevice?.createRenderPipeline(descriptor);
        this._nativeIdentity = key;
    }

    /**
     * Opt in to actual asynchronous driver preparation for one concrete render PSO.
     * The caller supplies the same IA (including its actual framebuffer sample count)
     * and all three descriptor sources that normal bindStates will use. No draw,
     * queue submission or simulated readiness is performed. This is NOT a scene or
     * shader-worker service, and does not admit a first frame on its own.
     */
    public async prepareAsync (
        ia: IWebGPUGPUInputAssembler,
        descriptorSets: readonly (DescriptorSet | undefined)[],
        signal?: AbortSignal,
    ): Promise<GPURenderPipeline> {
        if (signal?.aborted) throw abortedPreparation();
        const manager = WebGPUDeviceManager.instance;
        const device = manager.nativeDevice;
        const state = this._gpuPipelineState;
        if (!state?.pipelineState || 'compute' in state.pipelineState || !ia
            || (ia.samples !== 1 && ia.samples !== 4) || descriptorSets.length !== 3) {
            throw preparationError('AIR_E_PIPELINE_PREPARE_DESCRIPTOR');
        }
        if (!device || device !== this._ownerDevice || manager.isLost || deviceLoss(device).lost) {
            this._invalidatePreparation();
            state.nativePipeline = undefined;
            throw preparationError('AIR_E_PIPELINE_PREPARE_DEVICE');
        }
        const loss = deviceLoss(device);
        // Use the normal projection path, including texture sample-type-dependent
        // layout changes. Callers must supply the effective bindings of this draw.
        for (let set = 0; set < 3; set++) this.prepareDescriptorSet(set, descriptorSets[set]);
        const descriptor = this._renderDescriptor(ia);
        const identity = this._identity(device, descriptor);
        this._preparationEnabled = true;
        if (this._nativeAsyncReady && state.nativePipeline && sameIdentity(this._nativeIdentity, identity)) {
            await Promise.resolve();
            if (signal?.aborted) throw abortedPreparation();
            if (loss.lost || manager.isLost) throw preparationError('AIR_E_PIPELINE_PREPARE_DEVICE');
            if (this._gpuPipelineState !== state || WebGPUDeviceManager.instance.nativeDevice !== device
                || !this._nativeAsyncReady || !sameIdentity(this._nativeIdentity, identity)
                || !sameIdentity(identity, this._identity(device, this._renderDescriptor(ia)))) {
                throw preparationError('AIR_E_PIPELINE_PREPARE_STALE');
            }
            return state.nativePipeline as GPURenderPipeline;
        }
        let job = this._preparation;
        if (!job || !sameIdentity(job.identity, identity)) {
            job?.stop(preparationError('AIR_E_PIPELINE_PREPARE_STALE'));
            const subscribers = new Set<(value?: GPURenderPipeline, error?: unknown) => void>();
            const current: Preparation = {
                identity, subscribers,
                stop: (error): void => finish(undefined, error),
            };
            const onLost = (): void => {
                if (this._gpuPipelineState === state) {
                    state.nativePipeline = undefined;
                    this._nativeIdentity = undefined;
                    this._nativeAsyncReady = false;
                }
                finish(undefined, preparationError('AIR_E_PIPELINE_PREPARE_DEVICE'));
            };
            const finish = (value?: GPURenderPipeline, error?: unknown): void => {
                if (this._preparation !== current) return;
                this._preparation = undefined;
                loss.waiters.delete(onLost);
                for (const subscriber of subscribers) subscriber(value, error);
                subscribers.clear();
            };
            this._preparation = job = current;
            loss.waiters.add(onLost);
            // Schedule after registering job and subscribers; consume late native failure
            // even when every subscriber cancelled or the owning state was destroyed.
            void Promise.resolve().then(async () => {
                if (this._preparation !== current) return;
                try {
                    const pipeline = await device.createRenderPipelineAsync(descriptor);
                    if (this._preparation !== current) return;
                    if (loss.lost || manager.isLost || WebGPUDeviceManager.instance.nativeDevice !== device) {
                        finish(undefined, preparationError('AIR_E_PIPELINE_PREPARE_DEVICE'));
                        return;
                    }
                    if (this._gpuPipelineState !== state || state.pipelineState?.layout !== identity.layout
                        || !sameIdentity(identity, this._identity(device, this._renderDescriptor(ia)))) {
                        finish(undefined, preparationError('AIR_E_PIPELINE_PREPARE_STALE'));
                        return;
                    }
                    // The only publication point. Normal prepare() uses this same slot.
                    state.pipelineState = descriptor;
                    state.nativePipeline = pipeline;
                    this._nativeIdentity = identity;
                    this._nativeAsyncReady = true;
                    finish(pipeline);
                } catch (error) {
                    finish(undefined, error);
                }
            });
        }
        const current = job;
        return new Promise<GPURenderPipeline>((resolve, reject) => {
            const settle = (value?: GPURenderPipeline, error?: unknown): void => {
                current.subscribers.delete(settle);
                signal?.removeEventListener('abort', onAbort);
                if (value) resolve(value); else reject(error);
            };
            const onAbort = (): void => {
                const error = abortedPreparation();
                settle(undefined, error);
                // The driver may still finish (WebGPU has no cancellation primitive).
                // With no subscribers, however, this job no longer owns publication.
                // A same-key newcomer gets a fresh native request; do not clear an
                // independently validated existing pipeline in the shared slot.
                if (current.subscribers.size === 0) current.stop(error);
            };
            current.subscribers.add(settle);
            signal?.addEventListener('abort', onAbort, { once: true });
            if (signal?.aborted) onAbort();
        });
    }

    public destroy (): void {
        this._invalidatePreparation();
        for (const set of this._projectedSets) set?.destroy();
        this._projectedSets.length = 0;
        for (const layout of new Set([...(this._pipelineLayout?.setLayouts || []), ...this._shaderSetLayouts])) layout.destroy();
        this._shaderSetLayouts.length = 0;
        this._pipelineLayout?.destroy();
        this._gpuPipelineState = null;
    }
}
