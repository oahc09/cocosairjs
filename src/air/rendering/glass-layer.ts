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
import { EffectAsset } from '../../cocos/asset/assets/effect-asset';
import { Material } from '../../cocos/asset/assets/material';
import { createMesh } from '../../cocos/3d/misc';
import { Vec4 } from '../../cocos/core/math';
import { director } from '../../cocos/game/director';
import {
    API,
    BlendFactor,
    Color,
    ColorAttachment,
    DepthStencilAttachment,
    Format,
    InputState,
    LoadOp,
    PipelineState,
    PipelineStateInfo,
    Rect,
    RenderPass,
    RenderPassInfo,
    StoreOp,
} from '../../cocos/gfx';
import { Camera } from '../../cocos/misc/camera-component';
import { SetIndex } from '../../cocos/rendering/define';
import { ForwardPipeline } from '../../cocos/rendering/forward/forward-pipeline';
import { PipelineEventType } from '../../cocos/rendering/pipeline-event';
import { NodeEventType } from '../../cocos/scene-graph/node-event';
import { AIR_GLASS_BODY } from './glass-layer-shader';
import { AirRenderTarget } from './render-target';
import { createAirScreenEffect } from './screen-effect';

export interface AirGlassLayerOptions {
    /** Full-viewport output camera. Schedule the background capture before this camera. */
    camera: Camera;
    /** Borrowed, linear premultiplied scene color. Every surface samples this same target. */
    source: AirRenderTarget;
    /** Output viewport size in CSS pixels. */
    width: number;
    height: number;
}

export interface AirGlassSurfaceOptions {
    /** Top-left position and size, in CSS pixels relative to the output viewport. */
    x: number;
    y: number;
    width: number;
    height: number;
    radius?: number;
    blur?: number;
    refraction?: number;
    thickness?: number;
    dispersion?: number;
    zoom?: number;
    lightAngle?: number;
    highlight?: number;
    fresnel?: number;
    /** Linear RGB tint. */
    tint?: readonly [number, number, number];
    tintStrength?: number;
    opacity?: number;
    /** Fused circle in surface-local CSS pixels; null restores the rounded rectangle. */
    droplet?: AirGlassDroplet | null;
    /** Higher values composite later; equal values use creation order. */
    order?: number;
    visible?: boolean;
}

export interface AirGlassDroplet {
    /** Center measured from the surface's top-left. */
    x: number;
    y: number;
    radius: number;
    /** Width of the smooth distance-field join, in CSS pixels. */
    softness: number;
}

export interface AirGlassSurface {
    readonly disposed: boolean;
    setOptions(options: Partial<AirGlassSurfaceOptions>): void;
    dispose(): void;
}

export interface AirGlassLayer {
    readonly source: AirRenderTarget;
    readonly disposed: boolean;
    readonly surfaceCount: number;
    addSurface(options: AirGlassSurfaceOptions): AirGlassSurface;
    /** Updates CSS coordinates. The caller controls the shared capture size separately. */
    resize(width: number, height: number): void;
    dispose(): void;
}

const defaults = {
    radius: 20,
    blur: 8,
    refraction: 12,
    thickness: 13,
    dispersion: 0,
    zoom: 1.03,
    lightAngle: 123,
    highlight: 0.1,
    fresnel: 0.02,
    tint: [0.014, 0.056, 0.063] as const,
    tintStrength: 0.44,
    opacity: 1,
    droplet: null,
    order: 0,
    visible: true,
};

type SurfaceState = Required<AirGlassSurfaceOptions>;
type SurfaceEntry = {
    state: SurfaceState;
    serial: number;
    variant: number;
    dirty: boolean;
    material: Material;
    unbind: () => void;
};
const owners = new WeakSet<Camera>();
const constants = ['glass0', 'glass1', 'glass2', 'glass3', 'glass4', 'glass5', 'glassRect', 'glassDrop'];
let nextLayer = 0;

function fail(message: string): never {
    throw Object.assign(new Error(`[AIR_E_GLASS_LAYER] ${message}`), { code: 'AIR_E_GLASS_LAYER' });
}

function range(key: string, value: number, min: number, max: number): void {
    if (!Number.isFinite(value) || value < min || value > max) fail(`${key} must be finite in [${min}, ${max}]`);
}

function normalize(options: Partial<AirGlassSurfaceOptions>, current?: SurfaceState): SurfaceState {
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('provide surface options');
    for (const key of Object.keys(options))
        if (
            key !== 'x' &&
            key !== 'y' &&
            key !== 'width' &&
            key !== 'height' &&
            !Object.prototype.hasOwnProperty.call(defaults, key)
        )
            fail(`unknown surface option: ${key}`);
    const next = { ...defaults, ...current, ...options } as SurfaceState;
    range('x', next.x, -1e6, 1e6);
    range('y', next.y, -1e6, 1e6);
    range('width', next.width, 0.01, 1e6);
    range('height', next.height, 0.01, 1e6);
    range('radius', next.radius, 0, 1e6);
    range('blur', next.blur, 0, 64);
    range('refraction', next.refraction, -128, 128);
    range('thickness', next.thickness, 0.5, 512);
    range('dispersion', next.dispersion, 0, 8);
    range('zoom', next.zoom, 0.125, 8);
    range('lightAngle', next.lightAngle, -3600, 3600);
    range('highlight', next.highlight, 0, 1);
    range('fresnel', next.fresnel, 0, 1);
    range('tintStrength', next.tintStrength, 0, 1);
    range('opacity', next.opacity, 0, 1);
    if (!Number.isSafeInteger(next.order)) fail('order must be a safe integer');
    if (typeof next.visible !== 'boolean') fail('visible must be a boolean');
    if (!Array.isArray(next.tint) || next.tint.length !== 3) fail('tint must be a linear RGB triplet');
    next.tint = [next.tint[0], next.tint[1], next.tint[2]];
    for (const channel of next.tint) range('tint channel', channel, 0, 1);
    if (next.droplet !== null) {
        if (!next.droplet || typeof next.droplet !== 'object' || Array.isArray(next.droplet))
            fail('droplet must be a circle or null');
        const { x, y, radius, softness } = next.droplet;
        range('droplet x', x, -1e6, 1e6);
        range('droplet y', y, -1e6, 1e6);
        range('droplet radius', radius, 0.01, 4096);
        range('droplet softness', softness, 0, 512);
        next.droplet = { x, y, radius, softness };
    }
    return next;
}

function variantFor(state: SurfaceState): number {
    return (state.blur > 0 ? 1 : 0) + (state.dispersion > 0 ? 2 : 0) + (state.droplet ? 4 : 0);
}

function fullViewport(camera: Camera): boolean {
    const rect = camera.rect;
    return rect.x === 0 && rect.y === 0 && rect.width === 1 && rect.height === 1;
}

/** Composite ordered screen-space glass over a completed default Forward camera pass. */
export function createAirGlassLayer(options: AirGlassLayerOptions): AirGlassLayer {
    if (!options || typeof options !== 'object') fail('provide layer options');
    const { camera, source } = options;
    if (!(camera instanceof Camera) || !camera.isValid || !camera.node || !fullViewport(camera))
        fail('camera must be a live, full-viewport Camera');
    if (!(source instanceof AirRenderTarget) || source.info.disposed || camera.targetTexture === source.renderTexture)
        fail('source must be a live AirRenderTarget distinct from the output');
    if (!['rgba8', 'rgba16f', 'rgba32f'].includes(source.info.effective.colorFormat))
        fail('source must provide linear RGBA8, RGBA16F or RGBA32F color');
    range('viewport width', options.width, 1, 1e6);
    range('viewport height', options.height, 1, 1e6);
    if (owners.has(camera)) fail('camera already owns a glass layer');
    const root = director.root;
    if (!root || root.device.gfxAPI !== API.WEBGL2 || !(root.pipeline instanceof ForwardPipeline))
        fail('glass requires initialized WebGL2 default Forward rendering');
    const { device, pipeline, pipelineEvent: events } = root;
    const surfaces: SurfaceEntry[] = [];
    const pipelines = new Map<number, PipelineState>();
    const quad = createMesh({
        positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
        uvs: [0, 0, 1, 0, 0, 1, 1, 1],
        indices: [0, 1, 2, 1, 3, 2],
    });
    let effect: EffectAsset;
    let ia: ReturnType<typeof device.createInputAssembler> | undefined;
    try {
        quad.initialize();
        ia = device.createInputAssembler(quad.renderingSubMeshes[0].iaInfo);
        effect = createAirScreenEffect({
            name: `air-glass-layer-${++nextLayer}`,
            body: AIR_GLASS_BODY,
            constants,
            samplers: ['childTexture'],
            defines: ['USE_BLUR', 'USE_ABERRATION', 'USE_DROPLET'],
        });
    } catch (error) {
        ia?.destroy();
        quad.destroy();
        throw error;
    }
    const assembler = ia;
    let viewportWidth = options.width;
    let viewportHeight = options.height;
    let backingWidth = 0;
    let backingHeight = 0;
    let outputPass: RenderPass | null = null;
    let outputHash: number | undefined;
    let disposed = false;
    let sort = false;
    let serial = 0;
    const area = new Rect();
    const clip = new Rect();
    const value = new Vec4();
    const clear = [new Color(0, 0, 0, 0)];
    const alive = () => {
        if (disposed) fail('layer has been disposed');
    };
    const makeMaterial = (variant: number) => {
        const material = new Material();
        try {
            material.initialize({
                effectAsset: effect,
                defines: { USE_BLUR: !!(variant & 1), USE_ABERRATION: !!(variant & 2), USE_DROPLET: !!(variant & 4) },
                states: {
                    blendState: {
                        targets: [
                            {
                                blend: true,
                                blendSrc: BlendFactor.SRC_ALPHA,
                                blendDst: BlendFactor.ONE_MINUS_SRC_ALPHA,
                                blendSrcAlpha: BlendFactor.ONE,
                                blendDstAlpha: BlendFactor.ONE_MINUS_SRC_ALPHA,
                            },
                        ],
                    },
                },
            });
            return { material, unbind: source.bindColor(material, 'childTexture') };
        } catch (error) {
            material.destroy();
            throw error;
        }
    };
    const retire = ({ unbind, material }: SurfaceEntry) => {
        unbind();
        material.destroy();
    };
    const sortSurfaces = (a: SurfaceEntry, b: SurfaceEntry) => a.state.order - b.state.order || a.serial - b.serial;
    const render = (native: unknown) => {
        if (
            native !== camera.camera ||
            !camera.isValid ||
            !fullViewport(camera) ||
            source.info.disposed ||
            camera.targetTexture === source.renderTexture
        )
            return;
        const window = camera.targetTexture ? camera.targetTexture.window : root.mainWindow;
        if (!window || !window.width || !window.height || !surfaces.length) return;
        if (sort) {
            surfaces.sort(sortSurfaces);
            sort = false;
        }
        const framebuffer = window.framebuffer;
        const original = framebuffer.renderPass;
        if (original.colorAttachments.length !== 1) return;
        const changedOutput =
            backingWidth !== window.width || backingHeight !== window.height || outputHash !== original.hash;
        if (changedOutput) {
            backingWidth = window.width;
            backingHeight = window.height;
            for (const surface of surfaces) surface.dirty = true;
        }
        if (!outputPass || outputHash !== original.hash) {
            for (const pso of pipelines.values()) pso.destroy();
            pipelines.clear();
            outputPass?.destroy();
            const colors = original.colorAttachments.map((item) => new ColorAttachment().copy(item));
            for (const item of colors) {
                item.loadOp = LoadOp.LOAD;
                item.storeOp = StoreOp.STORE;
            }
            const depth = original.depthStencilAttachment
                ? new DepthStencilAttachment().copy(original.depthStencilAttachment)
                : undefined;
            if (depth) {
                depth.depthLoadOp = depth.stencilLoadOp = LoadOp.LOAD;
                depth.depthStoreOp = depth.stencilStoreOp = StoreOp.STORE;
            }
            outputPass = device.createRenderPass(new RenderPassInfo(colors, depth));
            outputHash = original.hash;
        }
        area.width = window.width;
        area.height = window.height;
        const scaleX = window.width / viewportWidth;
        const scaleY = window.height / viewportHeight;
        const hardwareSRGB = outputPass.colorAttachments[0].format === Format.SRGB8_A8;
        const commands = pipeline.commandBuffers[0];
        let begun = false;
        try {
            for (const entry of surfaces) {
                const { state: s, material, variant } = entry;
                if (!s.visible || !s.opacity) continue;
                const bottom = viewportHeight - s.y - s.height;
                const drop = s.droplet;
                const reach = drop ? drop.radius + drop.softness * 0.25 : 0;
                const pad = drop ? drop.softness * 0.25 : 0;
                const left = Math.max(0, Math.floor((s.x + (drop ? Math.min(-pad, drop.x - reach) : 0)) * scaleX));
                const right = Math.min(
                    window.width,
                    Math.ceil((s.x + (drop ? Math.max(s.width + pad, drop.x + reach) : s.width)) * scaleX),
                );
                const low = Math.max(
                    0,
                    Math.floor((bottom + (drop ? Math.min(-pad, s.height - drop.y - reach) : 0)) * scaleY),
                );
                const high = Math.min(
                    window.height,
                    Math.ceil(
                        (bottom + (drop ? Math.max(s.height + pad, s.height - drop.y + reach) : s.height)) * scaleY,
                    ),
                );
                if (left >= right || low >= high) continue;
                if (entry.dirty) {
                    material.setProperty('glass0', value.set(s.width, s.height, s.refraction, s.thickness));
                    material.setProperty(
                        'glass1',
                        value.set(s.blur, s.dispersion, s.zoom, Math.min(s.radius, s.width / 2, s.height / 2)),
                    );
                    material.setProperty('glass2', value.set(s.lightAngle, s.highlight, 0.45, s.fresnel));
                    material.setProperty('glass3', value.set(4, s.tintStrength, 0, 0));
                    material.setProperty('glass4', value.set(s.tint[0], s.tint[1], s.tint[2], hardwareSRGB ? 1 : 0));
                    material.setProperty(
                        'glass5',
                        value.set(window.width, window.height, viewportWidth, viewportHeight),
                    );
                    material.setProperty('glassRect', value.set(s.x, bottom, s.opacity, 0));
                    if (drop)
                        material.setProperty(
                            'glassDrop',
                            value.set(drop.x - s.width * 0.5, s.height * 0.5 - drop.y, drop.radius, drop.softness),
                        );
                    entry.dirty = false;
                }
                const pass = material.passes[0];
                pass.update();
                let pso = pipelines.get(variant);
                if (!pso) {
                    pso = device.createPipelineState(
                        new PipelineStateInfo(
                            pass.getShaderVariant()!,
                            pass.pipelineLayout,
                            outputPass,
                            new InputState(assembler.attributes),
                            pass.rasterizerState,
                            pass.depthStencilState,
                            pass.blendState,
                            pass.primitive,
                            pass.dynamicStates,
                        ),
                    );
                    pipelines.set(variant, pso);
                }
                if (!begun) {
                    commands.beginRenderPass(outputPass, framebuffer, area, clear, 1, 0);
                    begun = true;
                }
                clip.x = left;
                clip.y = low;
                clip.width = right - left;
                clip.height = high - low;
                commands.setScissor(clip);
                commands.bindPipelineState(pso);
                commands.bindDescriptorSet(SetIndex.GLOBAL, pipeline.descriptorSet);
                commands.bindDescriptorSet(SetIndex.MATERIAL, pass.descriptorSet);
                commands.bindInputAssembler(assembler);
                commands.draw(assembler);
            }
        } finally {
            if (begun) {
                commands.setScissor(area);
                commands.endRenderPass();
            }
        }
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        events.off(PipelineEventType.RENDER_CAMERA_END, render);
        camera.node.off(NodeEventType.NODE_DESTROYED, dispose);
        owners.delete(camera);
        for (const entry of surfaces.splice(0)) retire(entry);
        for (const pso of pipelines.values()) pso.destroy();
        pipelines.clear();
        outputPass?.destroy();
        assembler.destroy();
        quad.destroy();
        effect.destroy();
    };
    owners.add(camera);
    events.on(PipelineEventType.RENDER_CAMERA_END, render);
    camera.node.on(NodeEventType.NODE_DESTROYED, dispose);
    return {
        source,
        get disposed() {
            return disposed;
        },
        get surfaceCount() {
            return surfaces.length;
        },
        resize(width, height) {
            alive();
            range('viewport width', width, 1, 1e6);
            range('viewport height', height, 1, 1e6);
            if (viewportWidth !== width || viewportHeight !== height) {
                viewportWidth = width;
                viewportHeight = height;
                for (const surface of surfaces) surface.dirty = true;
            }
        },
        addSurface(options) {
            alive();
            const state = normalize(options);
            const variant = variantFor(state);
            const entry = { state, serial: ++serial, variant, dirty: true, ...makeMaterial(variant) };
            surfaces.push(entry);
            sort = true;
            let removed = false;
            return {
                get disposed() {
                    return removed || disposed;
                },
                setOptions(options) {
                    alive();
                    if (removed) fail('surface has been disposed');
                    const next = normalize(options, entry.state);
                    const variant = variantFor(next);
                    if (variant !== entry.variant) {
                        const binding = makeMaterial(variant);
                        retire(entry);
                        Object.assign(entry, binding, { variant });
                    }
                    if (next.order !== entry.state.order) sort = true;
                    entry.state = next;
                    entry.dirty = true;
                },
                dispose() {
                    if (removed || disposed) return;
                    removed = true;
                    surfaces.splice(surfaces.indexOf(entry), 1);
                    retire(entry);
                },
            };
        },
        dispose,
    };
}
