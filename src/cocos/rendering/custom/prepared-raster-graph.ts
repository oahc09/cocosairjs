/** The first opt-in actual-graph readiness scope is deliberately restricted to
 * one managed offscreen raster pass, one ordinary scene queue, no graph resource
 * reads/resolve/dispatch or runtime graph expansion. Unknown work is not ready. */
import { Mat4 } from '../../core/math/mat4';
import { Format, FormatInfos, LoadOp, SampleCount, StoreOp } from '../../gfx';
import type { DescriptorSet, Framebuffer, InputAssembler, Shader } from '../../gfx';
import type { Pass } from '../../render-scene/core/pass';
import type { WebGPUFramebuffer } from '../../gfx/webgpu/webgpu-framebuffer';
import type { WebGPUInputAssembler } from '../../gfx/webgpu/webgpu-input-assembler';
import type { WebGPUTexture } from '../../gfx/webgpu/webgpu-texture';
import type { WebGPUBuffer } from '../../gfx/webgpu/webgpu-buffer';
import {
    CullingFlags, RasterPass, RenderData, RenderGraph, RenderGraphValue, RenderQueue, ResourceGraph, ResourceGraphValue, SceneData,
} from './render-graph';
import { AccessType, AttachmentType, ResourceDimension, ResourceFlags, ResourceResidency, SceneFlags } from './types';
import type { RenderQueue as ActualRenderQueue } from './web-pipeline-types';

export interface SingleRasterRecipe {
    rasterID: number;
    queueID: number;
    sceneID: number;
    pass: RasterPass;
    queue: RenderQueue;
    scene: SceneData;
}

export interface PreparedRasterPacket {
    pass: Pass;
    shader: Shader;
    ia: InputAssembler;
    global: DescriptorSet;
    local: DescriptorSet;
    framebuffer: Framebuffer;
}

export function preparedRasterError (detail: string, code = 'AIR_E_GRAPH_PREPARE_UNSUPPORTED'): Error {
    return Object.assign(new Error(`${code}: ${detail}`), { code });
}

export function validateSingleRasterRecipe (rg: RenderGraph, resources: ResourceGraph, explicitManagedTerminal = false): SingleRasterRecipe {
    const unsupported = (reason: string): never => { throw preparedRasterError(reason); };
    if (rg.nv() !== 3) unsupported('expected exactly one RasterPass, one Queue and one Scene');
    let rasterID = -1, queueID = -1, sceneID = -1;
    for (let id = 0; id < rg.nv(); id++) {
        if (!explicitManagedTerminal && !rg.getValid(id)) unsupported('inactive/unknown graph vertex');
        if (rg.h(RenderGraphValue.RasterPass, id)) rasterID = id;
        else if (rg.h(RenderGraphValue.Queue, id)) queueID = id;
        else if (rg.h(RenderGraphValue.Scene, id)) sceneID = id;
        else unsupported('non-raster/ordinary scene vertex');
    }
    if (rasterID < 0 || queueID < 0 || sceneID < 0
        || rg.getParent(rasterID) !== rg.N || rg.getParent(queueID) !== rasterID || rg.getParent(sceneID) !== queueID
        || rg.numChildren(rasterID) !== 1 || rg.numChildren(queueID) !== 1 || rg.numChildren(sceneID) !== 0) {
        unsupported('unexpected raster/queue/scene topology');
    }
    const pass = rg.j<RasterPass>(rasterID);
    const queue = rg.j<RenderQueue>(queueID);
    const scene = rg.j<SceneData>(sceneID);
    if (pass.computeViews.size || pass.textures.size || pass.subpassGraph.nv() || pass.showStatistics
        || !pass.rasterViews.size || pass.count !== 1) {
        unsupported('dynamic resource reads, subpasses or unsupported raster recipe');
    }
    let colors = 0, depths = 0;
    for (const [name, view] of pass.rasterViews) {
        if (view.attachmentType === AttachmentType.RENDER_TARGET) colors++;
        else if (view.attachmentType === AttachmentType.DEPTH_STENCIL) depths++;
        else unsupported('unknown attachment');
        if (view.loadOp !== LoadOp.CLEAR || view.storeOp !== StoreOp.STORE || view.accessType !== AccessType.WRITE) {
            unsupported('cold graph requires explicit full attachment clear and stored output');
        }
        const id = resources.find(name);
        if (id === resources.N || !resources.h(ResourceGraphValue.Managed, id)
            || resources.getTraits(id).residency !== ResourceResidency.MANAGED) {
            unsupported('non-managed/offscreen attachment');
        }
        const desc = resources.getDesc(id);
        const isColor = view.attachmentType === AttachmentType.RENDER_TARGET;
        const requiredUsage = isColor ? ResourceFlags.COLOR_ATTACHMENT : ResourceFlags.DEPTH_STENCIL_ATTACHMENT;
        const permittedUsage = requiredUsage | ResourceFlags.SAMPLED | ResourceFlags.TRANSFER_SRC | ResourceFlags.TRANSFER_DST;
        if (desc.dimension !== ResourceDimension.TEXTURE2D || desc.sampleCount !== SampleCount.X1
            || desc.depthOrArraySize !== 1 || desc.mipLevels !== 1 || !Number.isInteger(desc.width) || desc.width <= 0
            || !Number.isInteger(desc.height) || desc.height <= 0 || !(desc.flags & requiredUsage)
            || (desc.flags & ~permittedUsage) || desc.format === Format.UNKNOWN || !FormatInfos[desc.format]
            || Boolean(FormatInfos[desc.format].hasDepth) === isColor) {
            unsupported('unknown or incompatible managed native attachment descriptor');
        }
        if (pass.viewport.left !== 0 || pass.viewport.top !== 0
            || (pass.viewport.width !== 0 && pass.viewport.width !== desc.width)
            || (pass.viewport.height !== 0 && pass.viewport.height !== desc.height)) {
            unsupported('partial clear would add an unprepared native utility draw');
        }
    }
    if (!colors || depths > 1) unsupported('unknown color/depth attachment set');
    if (rg.globalRenderData.custom || [rasterID, queueID, sceneID].some((id) => rg.getData(id).custom)) {
        unsupported('custom render callback');
    }
    const knownFlags = SceneFlags.OPAQUE | SceneFlags.MASK | SceneFlags.BLEND;
    if (!scene.scene || !scene.camera || scene.camera.scene !== scene.scene
        || !(scene.flags & knownFlags) || (scene.flags & ~knownFlags)
        || (scene.cullingFlags & ~CullingFlags.CAMERA_FRUSTUM)
        || scene.light.light || scene.light.probe || scene.shadingLight) {
        unsupported('unknown, lit, probe, shadow or nonordinary scene queue');
    }
    return { rasterID, queueID, sceneID, pass, queue, scene };
}

/** Inspect the actual engine culling queue that recordCommands will use. Never
 * count predicted passes from a material catalog, or silently drop instancing. */
export function collectPreparedRasterPackets (
    queue: ActualRenderQueue,
    flags: SceneFlags,
    framebuffer: Framebuffer,
    global: DescriptorSet,
): PreparedRasterPacket[] {
    if (!global || !queue.opaqueInstancingQueue.empty() || !queue.transparentInstancingQueue.empty()
        || queue.lightByteOffset !== 0xFFFFFFFF) {
        throw preparedRasterError('instanced, additional-light or incomplete queue');
    }
    const packets: PreparedRasterPacket[] = [];
    const append = (instances: ActualRenderQueue['opaqueQueue']['instances']): void => {
        for (const instance of instances) {
            const subModel = instance.subModel;
            const pass = subModel?.passes[instance.passIndex];
            const shader = subModel?.shaders[instance.passIndex];
            const ia = subModel?.inputAssembler;
            const local = subModel?.descriptorSet;
            if (!pass || !shader || !ia || !local || pass.defines.USE_AIR_TRANSMISSION) {
                throw preparedRasterError('dynamic or incomplete actual draw packet');
            }
            packets.push({ pass, shader, ia, local, framebuffer, global });
        }
    };
    if (flags & (SceneFlags.OPAQUE | SceneFlags.MASK)) append(queue.opaqueQueue.instances);
    if (flags & SceneFlags.BLEND) append(queue.transparentQueue.instances);
    if (!packets.length) throw preparedRasterError('no concrete draw packets');
    return packets;
}

// Stamps use identity references plus copies of mutable scalar state (not a
// hash-only test, and not a reference to a mutable array or graph map).
export function samePreparedStamp (a: readonly unknown[], b: readonly unknown[]): boolean {
    return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function appendRenderData (stamp: unknown[], data: RenderData): void {
    stamp.push(data, data.custom, data.constants.size, data.buffers.size, data.textures.size, data.samplers.size);
    for (const [key, value] of data.constants) stamp.push(key, value.length, ...value);
    for (const [key, value] of data.buffers) stamp.push(key, value, value.size, value.stride);
    for (const [key, value] of data.textures) stamp.push(key, value, value.format, value.width, value.height);
    for (const [key, value] of data.samplers) stamp.push(key, value);
}

export function capturePreparedGraphStamp (rg: RenderGraph, resources: ResourceGraph): readonly unknown[] {
    const r = validateSingleRasterRecipe(rg, resources);
    const stamp: unknown[] = [rg, r.pass, r.queue, r.scene, r.pass.hashValue, r.pass.width, r.pass.height,
        r.pass.count, r.pass.quality, r.pass.version, r.pass.versionName, r.queue.hint, r.queue.phaseID,
        r.queue.passLayoutID, r.scene.flags, r.scene.cullingFlags, r.scene.scene, r.scene.camera];
    for (const viewport of [r.pass.viewport, r.queue.viewport]) {
        stamp.push(viewport?.left, viewport?.top, viewport?.width, viewport?.height, viewport?.minDepth, viewport?.maxDepth);
    }
    for (const id of [r.rasterID, r.queueID, r.sceneID]) {
        stamp.push(id, rg.getName(id), rg.getLayout(id), rg.getParent(id), rg.getValid(id));
        appendRenderData(stamp, rg.getData(id));
    }
    appendRenderData(stamp, rg.globalRenderData);
    for (const [name, view] of r.pass.rasterViews) {
        const id = resources.find(name);
        const desc = resources.getDesc(id);
        stamp.push(name, id, view.slotName, view.slotName1, view.attachmentType, view.loadOp, view.storeOp, view.accessType,
            view.clearFlags, view.clearColor.x, view.clearColor.y, view.clearColor.z, view.clearColor.w,
            desc.format, desc.sampleCount, desc.width, desc.height, desc.depthOrArraySize, desc.mipLevels,
            desc.dimension, desc.flags, desc.textureFlags, desc.viewType,
            resources.object(id));
    }
    const camera = r.scene.camera!;
    stamp.push(camera.visibility, ...Mat4.toArray([], camera.matViewProj));
    if (camera.node) stamp.push(...Mat4.toArray([], camera.node.worldMatrix));
    // Detect render-scene membership, component transforms and current material
    // variants even if the caller mutates them while a device job is pending.
    const models = r.scene.scene!.models;
    stamp.push(models.length);
    for (const model of models) {
        stamp.push(model, model.enabled, model.node, model.node?.activeInHierarchy, model.subModels.length);
        if (model.node) stamp.push(...Mat4.toArray([], model.node.worldMatrix));
        for (const sub of model.subModels) {
            stamp.push(sub, sub.inputAssembler, sub.descriptorSet, sub.passes.length, sub.shaders.length);
            for (const pass of sub.passes) stamp.push(pass, pass.hash, pass.descriptorSet);
            for (const shader of sub.shaders) stamp.push(shader, shader.typedID);
        }
    }
    return stamp;
}

function appendSet (stamp: unknown[], source: DescriptorSet): void {
    const layout = source.layout;
    stamp.push(source, layout, layout.bindings.length);
    for (const binding of layout.bindings) {
        const index = binding.binding;
        const texture = source.getTexture(index), buffer = source.getBuffer(index), sampler = source.getSampler(index);
        stamp.push(index, binding.descriptorType, binding.count, binding.sampleType,
            texture, texture?.format, texture?.width, texture?.height,
            (texture as WebGPUTexture | undefined)?.gpuTexture?.gpuTexture,
            buffer, buffer?.size, buffer?.stride,
            (buffer as WebGPUBuffer | undefined)?.gpuBuffer?.gpuBuffer,
            (buffer as WebGPUBuffer | undefined)?.gpuBuffer?.gpuOffset, sampler);
    }
}

export function capturePreparedPacketStamp (packets: readonly PreparedRasterPacket[]): readonly unknown[] {
    const stamp: unknown[] = [packets.length];
    for (const p of packets) {
        const { pass, shader, ia, framebuffer, global, local } = p;
        stamp.push(pass, pass.hash, pass.pipelineLayout, pass.rootBufferDirty,
            JSON.stringify(Object.entries(pass.defines).sort()), JSON.stringify(pass.rasterizerState),
            JSON.stringify(pass.depthStencilState), JSON.stringify(pass.blendState), pass.primitive, pass.dynamicStates,
            shader, shader.typedID, ia, ia.attributesHash,
            framebuffer, framebuffer.renderPass, framebuffer.renderPass.hash);
        for (const block of pass.blocksInt) {
            if (block) stamp.push(block.length, ...block); else stamp.push(null);
        }
        const gpuIA = (ia as WebGPUInputAssembler).gpuInputAssembler;
        stamp.push(gpuIA, gpuIA?.attributes.length, gpuIA?.gpuAttribs.length);
        for (const attribute of gpuIA?.gpuAttribs || []) stamp.push(attribute.gpuBuffer, attribute.offset, attribute.stride);
        for (const buffer of gpuIA?.gpuVertexBuffers || []) stamp.push(buffer.gpuBuffer, buffer.stride, buffer.gpuOffset);
        stamp.push(gpuIA?.gpuIndexBuffer?.gpuBuffer, gpuIA?.gpuIndexType);
        const target = (framebuffer as WebGPUFramebuffer).gpuFramebuffer;
        stamp.push(target, target.isOffscreen, target.gpuColorTextures.length);
        for (const color of target.gpuColorTextures) {
            stamp.push(color.gpuTexture, color.resolveTex?.gpuTexture, color.format, color.samples);
        }
        const depth = target.gpuDepthStencilTexture;
        stamp.push(depth?.gpuTexture, depth?.format, depth?.samples);
        appendSet(stamp, global);
        appendSet(stamp, pass.descriptorSet);
        appendSet(stamp, local);
    }
    return stamp;
}
