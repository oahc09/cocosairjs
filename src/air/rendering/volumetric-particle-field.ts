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
import { API } from '../../cocos/gfx';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import { director } from '../../cocos/game/director';
import { Camera } from '../../cocos/misc/camera-component';
import { Mat4 } from '../../cocos/core/math/mat4';
import { borrowAirOpaqueDepth } from './volumetric-opaque-depth';
import type { AirApp } from '../app';
import { airBootstrapRegistry } from '../app-config';
import {
    assertWebGPUDeviceActive,
    assertWebGPUResourceUsesIdle,
    retireWebGPUResource,
} from './webgpu-resource-lifetime';
import { prepareAirVolumePipelines } from './volumetric-particle-pipelines';
import {
    AIR_VOLUME_MAX_PARTICLES,
    makeAirVolumeAtlasLayout,
    validateAirVolumeBounds,
    volumeError,
    volumeNumber,
} from './volumetric-particle-contract';
import type {
    AirVolumeAtlasLayout,
    AirVolumeBounds,
    AirVolumeColorFormat,
    AirVolumeProfile,
} from './volumetric-particle-contract';
export type {
    AirVolumeBounds,
    AirVolumeAtlasLayout,
    AirVolumeColorFormat,
    AirVolumeProfile,
} from './volumetric-particle-contract';

export interface AirVolumetricParticleOptions {
    count: number;
    width: number;
    height: number;
    /** Native output resolution multiplier, [0.25,1]. */
    resolutionScale?: number;
    sliceSize?: number;
    slices?: number;
    seed?: number;
    profile?: AirVolumeProfile;
    outputFormat?: AirVolumeColorFormat;
    /** Optional deterministic [x,y,z,normalizedAge,vx,vy,vz,life] per particle.
     * Positions live in the normalized local volume. All motion remains on GPU after reset. */
    initialState?: Float32Array;
    signal?: AbortSignal;
}
export interface AirVolumetricParticleStep {
    dt: number;
    buoyancy?: number;
    turbulence?: number;
    drag?: number;
}
export interface AirVolumetricParticleDraw {
    /** Live single-sample shader-readable opaque color/depth from the same native device.
     * Color follows linear radiance semantics (sRGB textures decode in hardware). Depth may be
     * a smaller raster of the same full viewport only with explicit sceneDepthRasterUVOffset. */
    sceneColor: GPUTexture;
    sceneDepth: GPUTexture;
    /** Optional resolved-output UV to native opaque-depth raster UV offset. Supplying [0,0]
     * explicitly admits a smaller aligned raster. The inverse view-projection must match that raster. */
    sceneDepthRasterUVOffset?: readonly [number, number];
    /** Separate, same-sized render attachment. May be the final swapchain image. */
    output: GPUTexture;
    /** Column-major inverse view-projection with WebGPU NDC depth [0,1]. */
    inverseViewProjection: ReadonlyArray<number> | Float32Array;
    /** Local AABB in world space. Moving it translates/scales the whole local field. */
    bounds: AirVolumeBounds;
    raySteps?: number;
    shadowSteps?: number;
    /** Average particle extinction per world unit, separate from uniform medium. */
    density?: number;
    emission?: number;
    uniformDensity?: number;
    uniformEmission?: number;
    albedo?: readonly [number, number, number];
    emissionColor?: readonly [number, number, number];
    /** Direction toward a directional light and single-scattering anisotropy. */
    lightDirection?: readonly [number, number, number];
    lightColor?: readonly [number, number, number];
    ambient?: number;
    anisotropy?: number;
}
export interface AirVolumetricParticleField {
    readonly info: Readonly<{
        count: number;
        layout: AirVolumeAtlasLayout;
        disposed: boolean;
        generation: number;
        width: number;
        height: number;
        lowWidth: number;
        lowHeight: number;
        gpuBytes: number;
        stepCount: number;
        atlasBuilds: number;
        drawCount: number;
    }>;
    /** Borrowed GPU-only slice atlas. Do not destroy or write; useful for debug views. */
    readonly atlasTexture: GPUTexture;
    /** Borrowed previous low-resolution premultiplied optical result. Generation changes on resize. */
    readonly volumeTexture: GPUTexture;
    step(input: AirVolumetricParticleStep): void;
    draw(input: AirVolumetricParticleDraw): void;
    stepAndDraw(step: AirVolumetricParticleStep, draw: AirVolumetricParticleDraw): void;
    reset(seed?: number): void;
    resize(width: number, height: number, scale?: number): Promise<void>;
    dispose(): void;
}

const formats: readonly AirVolumeColorFormat[] = [
    'rgba8unorm',
    'rgba16float',
    'bgra8unorm',
    'rgba8unorm-srgb',
    'bgra8unorm-srgb',
];
const depthFormats: readonly GPUTextureFormat[] = [
    'depth24plus',
    'depth24plus-stencil8',
    'depth32float',
    'depth32float-stencil8',
];
const profileNumber: Record<AirVolumeProfile, number> = { smoke: 0, fire: 1, fog: 2 };
const VOLUME_SIM_BYTES = 64,
    VOLUME_RAY_BYTES = 192;
const triplet = (
    v: readonly [number, number, number] | undefined,
    fallback: readonly [number, number, number],
    max: number,
    name: string,
): readonly [number, number, number] => {
    const a = v ?? fallback;
    if (!Array.isArray(a) || a.length !== 3) volumeError('AIR_E_VOLUME_OPTION', name + ' must be an XYZ triple');
    a.forEach((x) => volumeNumber(x, 0, max, name));
    return a;
};
/** Explicit capability result: WebGL2 callers are directed to the existing 2D billboard particle
 * system, never told that it implements equivalent optical depth or 3D self-shadowing. */
export function airVolumetricParticleCapability(): Readonly<{
    native: boolean;
    fallback: 'billboard-2d' | null;
    reason: string | null;
}> {
    const device = director.root?.device;
    if (device?.gfxAPI === API.WEBGPU && !(device as WebGPUDevice).isLost && (device as WebGPUDevice).nativeDevice)
        return { native: true, fallback: null, reason: null };
    return {
        native: false,
        fallback: 'billboard-2d',
        reason: 'WebGPU compute/storage texture and sampleable depth are required for native volume rendering',
    };
}
/**
 * Bridge the ordinary Cocos Camera/RenderTexture opaque pass into the same-device
 * native volume chain after its frame has submitted. No duplicate scene rendering.
 * Full viewport, single sample and readable depth are explicit requirements. Stock Custom
 * cameras borrow actually submitted graph depth, including active stock TAAU raster offset.
 * Call after the camera frame submits; reborrow each frame and never destroy borrowed textures.
 */
export function getAirVolumetricOpaqueAttachments(
    camera: Camera,
): Pick<AirVolumetricParticleDraw, 'sceneColor' | 'sceneDepth' | 'inverseViewProjection' | 'sceneDepthRasterUVOffset'> {
    const owner = director.root?.device;
    if (
        owner?.gfxAPI !== API.WEBGPU ||
        !(camera instanceof Camera) ||
        !camera.isValid ||
        !camera.camera ||
        camera.rect.x !== 0 ||
        camera.rect.y !== 0 ||
        camera.rect.width !== 1 ||
        camera.rect.height !== 1
    )
        volumeError('AIR_E_VOLUME_CAMERA', 'use a live full-viewport WebGPU camera');
    const native = assertWebGPUDeviceActive(owner as WebGPUDevice);
    assertWebGPUResourceUsesIdle(native);
    const target = camera.targetTexture;
    const color = target?.getGFXTexture()?.getTextureHandle();
    const custom = director.root!.usesCustomPipeline;
    const capture = custom
        ? borrowAirOpaqueDepth(director.root!.pipeline, camera.camera!, director.getTotalFrames())
        : null;
    if (custom && !capture)
        volumeError('AIR_E_VOLUME_CAMERA', 'no uniquely owned completed Custom depth (unsupported jitter or shared windows)');
    const depth = custom
        ? capture!.texture.getTextureHandle()
        : target?.window?.framebuffer.depthStencilTexture?.getTextureHandle();
    if (!color || !depth || typeof color !== 'object' || typeof depth !== 'object')
        volumeError('AIR_E_VOLUME_CAMERA', 'camera must render into a native readable color/depth RenderTexture');
    const c = color as GPUTexture,
        d = depth as GPUTexture;
    if (
        c.sampleCount !== 1 ||
        d.sampleCount !== 1 ||
        (!custom && (c.width !== d.width || c.height !== d.height)) ||
        d.width > c.width || d.height > c.height ||
        !(c.usage & GPUTextureUsage.TEXTURE_BINDING) ||
        !(d.usage & GPUTextureUsage.TEXTURE_BINDING) ||
        !formats.includes(c.format as AirVolumeColorFormat) ||
        !depthFormats.includes(d.format)
    )
        volumeError(
            'AIR_E_VOLUME_CAMERA',
            'the opaque capture must have single-sample aligned shader-visible color/depth',
        );
    return {
        sceneColor: c,
        sceneDepth: d,
        ...(capture ? { sceneDepthRasterUVOffset: capture.rasterUVOffset } : {}),
        inverseViewProjection: capture?.inverseViewProjection ?? Mat4.toArray(new Float32Array(16), camera.camera.matViewProjInv),
    };
}
type FrameTargets = {
    width: number;
    height: number;
    scale: number;
    lowWidth: number;
    lowHeight: number;
    generation: number;
    volume: GPUTexture;
    depth: GPUTexture;
    volumeView: GPUTextureView;
    depthView: GPUTextureView;
};
const volumeFail = (message: string): never => volumeError('AIR_E_VOLUME_DEVICE', message);

/** One independent local slice atlas and particle state on the active AIR device.
 * Reuses the native render-target contract; caller supplies the already-rendered opaque attachments.
 * No steady-state CPU readback; a true 2D fallback is a separate, explicitly incompatible path. */
export async function createAirVolumetricParticleField(
    app: AirApp,
    options: AirVolumetricParticleOptions,
): Promise<AirVolumetricParticleField> {
    const root = director.root;
    if (root?.device?.gfxAPI !== API.WEBGPU) volumeFail('Native volume requires WebGPU; use the billboard-2d fallback');
    const owner = root!.device as WebGPUDevice,
        device = assertWebGPUDeviceActive(owner);
    const { signal } = options ?? {};
    const checkOwner = () => {
        const reg = airBootstrapRegistry();
        if (
            reg.app !== app ||
            reg.status !== 'ready' ||
            director.root !== root ||
            root!.device !== owner ||
            assertWebGPUDeviceActive(owner) !== device ||
            app.contextHealth.snapshot().state !== 'healthy'
        )
            volumeFail('The AIR device/session is no longer active');
        if (signal?.aborted) throw Object.assign(new Error('Volume initialization cancelled'), { name: 'AbortError' });
    };
    checkOwner();
    const count = volumeNumber(options?.count, 1, AIR_VOLUME_MAX_PARTICLES, 'count', true);
    let seed = volumeNumber(options.seed ?? 101, 0, 0xffffffff, 'seed', true);
    const profile = options.profile ?? 'smoke';
    if (!Object.prototype.hasOwnProperty.call(profileNumber, profile))
        volumeError('AIR_E_VOLUME_OPTION', 'unknown volume profile');
    const layout = makeAirVolumeAtlasLayout(options.sliceSize ?? 32, options.slices ?? 24);
    const format = options.outputFormat ?? 'rgba16float';
    if (!formats.includes(format)) volumeError('AIR_E_VOLUME_OPTION', 'unsupported output format');
    const sizeCheck = (width: number, height: number, scale: number) => {
        const max = device.limits.maxTextureDimension2D;
        volumeNumber(width, 1, max, 'width', true);
        volumeNumber(height, 1, max, 'height', true);
        volumeNumber(scale, 0.25, 1, 'resolutionScale');
    };
    sizeCheck(options.width, options.height, options.resolutionScale ?? 0.5);
    if (
        layout.width > device.limits.maxTextureDimension2D ||
        layout.height > device.limits.maxTextureDimension2D ||
        [count * 32, layout.accumulatorBytes].some(
            (n) => n > device.limits.maxBufferSize || n > device.limits.maxStorageBufferBindingSize,
        ) ||
        Math.ceil(count / 64) > device.limits.maxComputeWorkgroupsPerDimension ||
        Math.max(Math.ceil(layout.width / 8), Math.ceil(layout.height / 8)) >
            device.limits.maxComputeWorkgroupsPerDimension
    )
        volumeError('AIR_E_VOLUME_LIMIT', 'device cannot allocate/dispatch these local slices and particles');
    // Each particle contributes at most QUANTA + four rounding quanta to any accumulator;
    // count <= 50k is below the u32 limit even if every particle occupies one sample.
    let initial: Float32Array | undefined;
    if (options.initialState !== undefined) {
        const data = options.initialState;
        if (!(data instanceof Float32Array) || data.length !== count * 8)
            volumeError('AIR_E_VOLUME_OPTION', 'initialState requires eight floats per particle');
        for (let i = 0; i < data.length; i += 8) {
            for (let j = 0; j < 4; j++) volumeNumber(data[i + j], 0, 1, 'position/age');
            for (let j = 4; j < 7; j++) volumeNumber(data[i + j], -2, 2, 'velocity');
            volumeNumber(data[i + 7], 0.001, 20, 'particle life');
        }
        initial = data.slice();
    }
    const pipeline = await prepareAirVolumePipelines(device, format, signal);
    checkOwner();
    const resources: (GPUBuffer | GPUTexture)[] = [];
    let frame: FrameTargets | null = null,
        disposed = false,
        resizing = false,
        stepCount = 0,
        atlasBuilds = 0,
        drawCount = 0,
        dirty = true;
    let stopHealth: (() => void) | undefined, stopScope: (() => void) | undefined;
    const retireFrame = (f: FrameTargets | null) => {
        if (f) {
            retireWebGPUResource(owner, f.volume);
            retireWebGPUResource(owner, f.depth);
        }
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        signal?.removeEventListener('abort', dispose);
        stopHealth?.();
        stopScope?.();
        for (const resource of resources) retireWebGPUResource(owner, resource);
        retireFrame(frame);
        frame = null;
        initial = undefined;
        bindings = null;
    };
    const alive = () => {
        if (disposed) volumeError('AIR_E_VOLUME_DISPOSED', 'Volume field was disposed');
        checkOwner();
        assertWebGPUResourceUsesIdle(owner);
    };
    type DrawBindings = {
        color: GPUTexture;
        depth: GPUTexture;
        generation: number;
        ray: GPUBindGroup;
        composite: GPUBindGroup;
    };
    let bindings: DrawBindings | null = null;
    const resize = async (width: number, height: number, scale = frame?.scale ?? 0.5): Promise<void> => {
        alive();
        sizeCheck(width, height, scale);
        if (resizing) volumeError('AIR_E_VOLUME_BUSY', 'await the previous volume resize');
        if (frame?.width === width && frame.height === height && frame.scale === scale) return;
        resizing = true;
        const temporary: GPUTexture[] = [];
        try {
            const lowWidth = Math.max(1, Math.floor(width * scale)),
                lowHeight = Math.max(1, Math.floor(height * scale));
            device.pushErrorScope('out-of-memory');
            device.pushErrorScope('validation');
            let next: FrameTargets | undefined, thrown: unknown;
            try {
                const make = (format: GPUTextureFormat, label: string) => {
                    const result = device.createTexture({
                        label,
                        size: [lowWidth, lowHeight],
                        format,
                        usage:
                            GPUTextureUsage.RENDER_ATTACHMENT |
                            GPUTextureUsage.TEXTURE_BINDING |
                            GPUTextureUsage.COPY_SRC,
                    });
                    temporary.push(result);
                    return result;
                };
                const volume = make('rgba16float', 'AIR optical result'),
                    depth = make('r32float', 'AIR optical depth guide');
                next = {
                    width,
                    height,
                    scale,
                    lowWidth,
                    lowHeight,
                    generation: (frame?.generation ?? 0) + 1,
                    volume,
                    depth,
                    volumeView: volume.createView(),
                    depthView: depth.createView(),
                };
            } catch (e) {
                thrown = e;
            }
            const validation = device.popErrorScope(),
                memory = device.popErrorScope();
            const [ve, me] = await Promise.all([validation, memory]);
            if (thrown) throw thrown;
            if (!next || ve || me)
                volumeError(
                    'AIR_E_VOLUME_ALLOCATION',
                    ve?.message ?? me?.message ?? 'volume attachment allocation failed',
                );
            alive();
            const old = frame;
            frame = next;
            temporary.length = 0;
            bindings = null;
            retireFrame(old);
        } finally {
            temporary.forEach((t) => t.destroy());
            resizing = false;
        }
    };
    try {
        stopHealth = app.contextHealth.onChange((state) => {
            if (state.state !== 'healthy') dispose();
        });
        stopScope = app.session?.own(dispose, 'AIR local volumetric particles');
        signal?.addEventListener('abort', dispose, { once: true });
        const buffer = (label: string, size: number, usage: GPUBufferUsageFlags) => {
            const b = device.createBuffer({ label, size, usage });
            resources.push(b);
            return b;
        };
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');
        let stateBuffer!: GPUBuffer,
            sumBuffer!: GPUBuffer,
            simBuffer!: GPUBuffer,
            rayBuffer!: GPUBuffer,
            atlas!: GPUTexture;
        let thrown: unknown;
        try {
            stateBuffer = buffer(
                'AIR local particle state',
                count * 32,
                GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
            );
            sumBuffer = buffer(
                'AIR local slice accumulation',
                layout.accumulatorBytes,
                GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
            );
            simBuffer = buffer('AIR volume step', VOLUME_SIM_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
            rayBuffer = buffer('AIR volume view', VOLUME_RAY_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
            atlas = device.createTexture({
                label: 'AIR local density/emission slices',
                size: [layout.width, layout.height],
                format: 'rgba16float',
                usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
            });
            resources.push(atlas);
        } catch (e) {
            thrown = e;
        }
        const validation = device.popErrorScope(),
            memory = device.popErrorScope();
        const [ve, me] = await Promise.all([validation, memory]);
        if (thrown) throw thrown;
        if (ve || me)
            volumeError('AIR_E_VOLUME_ALLOCATION', ve?.message ?? me?.message ?? 'volume storage allocation failed');
        alive();
        const atlasView = atlas.createView(),
            atlasSampler = device.createSampler({
                minFilter: 'linear',
                magFilter: 'linear',
                mipmapFilter: 'nearest',
                addressModeU: 'clamp-to-edge',
                addressModeV: 'clamp-to-edge',
            });
        const [resetPipeline, integrate, deposit, resolve] = pipeline.compute;
        const group = (p: GPUComputePipeline, items: GPUBindGroupEntry[]) =>
            device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: items });
        const common = [
            { binding: 0, resource: { buffer: stateBuffer } },
            { binding: 1, resource: { buffer: simBuffer } },
        ];
        const resetGroup = group(resetPipeline, common),
            stepGroup = group(integrate, common),
            depositGroup = group(deposit, [...common, { binding: 2, resource: { buffer: sumBuffer } }]),
            resolveGroup = group(resolve, [
                { binding: 1, resource: { buffer: simBuffer } },
                { binding: 2, resource: { buffer: sumBuffer } },
                { binding: 3, resource: atlasView },
            ]);
        const simBytes = new ArrayBuffer(VOLUME_SIM_BYTES),
            simF = new Float32Array(simBytes),
            simU = new Uint32Array(simBytes);
        const rayBytes = new ArrayBuffer(VOLUME_RAY_BYTES),
            rayF = new Float32Array(rayBytes),
            rayU = new Uint32Array(rayBytes);
        simU.set([count, layout.size, layout.slices, layout.columns], 0);
        simU.set([seed, 0, profileNumber[profile], 0], 4);
        simF.set([0, 0.08, 0.06, 0.7], 8);
        simF.set([0.8, profile === 'fire' ? 2 : 0, 0, 0], 12);
        const dispatch = (encoder: GPUCommandEncoder, p: GPUComputePipeline, b: GPUBindGroup, x: number, y = 1) => {
            const pass = encoder.beginComputePass();
            pass.setPipeline(p);
            pass.setBindGroup(0, b);
            pass.dispatchWorkgroups(x, y);
            pass.end();
        };
        const particleGroups = Math.ceil(count / 64);
        const reset = (newSeed = seed) => {
            alive();
            seed = volumeNumber(newSeed, 0, 0xffffffff, 'seed', true);
            stepCount = 0;
            simU[4] = seed;
            simU[5] = 0;
            if (initial) device.queue.writeBuffer(stateBuffer, 0, initial);
            else {
                device.queue.writeBuffer(simBuffer, 0, simBytes);
                const encoder = device.createCommandEncoder({ label: 'AIR volume reset' });
                dispatch(encoder, resetPipeline, resetGroup, particleGroups);
                device.queue.submit([encoder.finish()]);
            }
            dirty = true;
        };
        const packStep = (step: AirVolumetricParticleStep) => {
            if (!step) volumeError('AIR_E_VOLUME_OPTION', 'step is required');
            simF[8] = volumeNumber(step.dt, Number.MIN_VALUE, 1 / 30, 'dt');
            simF[9] = volumeNumber(step.buoyancy ?? 0.08, -1, 1, 'buoyancy');
            simF[10] = volumeNumber(step.turbulence ?? 0.06, 0, 1, 'turbulence');
            simF[11] = volumeNumber(step.drag ?? 0.7, 0, 10, 'drag');
            simU[5] = (stepCount + 1) >>> 0;
        };
        function packDraw(draw: AirVolumetricParticleDraw): void {
            if (!draw || !frame || resizing) volumeError('AIR_E_VOLUME_TARGET', 'provide ready volume attachments');
            const { sceneColor, sceneDepth, output } = draw;
            const offset = draw.sceneDepthRasterUVOffset;
            if (offset !== undefined && (!Array.isArray(offset) || offset.length !== 2 ||
                !offset.every((value) => Number.isFinite(value) && Math.abs(value) <= 1))) {
                volumeError('AIR_E_VOLUME_TARGET', 'invalid resolved-to-depth UV offset');
            }
            const valid = (t: GPUTexture | undefined, usage: number) =>
                !!t &&
                t.width === frame!.width &&
                t.height === frame!.height &&
                t.dimension === '2d' &&
                t.depthOrArrayLayers === 1 &&
                t.sampleCount === 1 &&
                (t.usage & usage) !== 0;
            if (
                !valid(sceneColor, GPUTextureUsage.TEXTURE_BINDING) ||
                !formats.includes(sceneColor.format as AirVolumeColorFormat) ||
                !sceneDepth ||
                sceneDepth.width < 1 || sceneDepth.height < 1 ||
                (!offset && (sceneDepth.width !== frame.width || sceneDepth.height !== frame.height)) ||
                sceneDepth.width > frame.width || sceneDepth.height > frame.height ||
                sceneDepth.dimension !== '2d' || sceneDepth.depthOrArrayLayers !== 1 ||
                sceneDepth.sampleCount !== 1 || !(sceneDepth.usage & GPUTextureUsage.TEXTURE_BINDING) ||
                !depthFormats.includes(sceneDepth.format) ||
                !valid(output, GPUTextureUsage.RENDER_ATTACHMENT) ||
                output.format !== format ||
                sceneColor === output ||
                sceneDepth === output
            )
                volumeError(
                    'AIR_E_VOLUME_TARGET',
                    'expected distinct aligned live single-sample linear scene color/depth and matching output',
                );
            const bound = validateAirVolumeBounds(draw.bounds),
                matrix = draw.inverseViewProjection;
            if (
                !matrix ||
                matrix.length !== 16 ||
                !Array.from(matrix).every((v) => Number.isFinite(v) && Math.abs(v) <= 1e12)
            )
                volumeError('AIR_E_VOLUME_OPTION', 'expected finite column-major inverseViewProjection');
            const mass = [
                volumeNumber(draw.density ?? 0.8, 0, 16, 'density'),
                volumeNumber(draw.emission ?? (profile === 'fire' ? 2 : 0), 0, 16, 'emission'),
                volumeNumber(draw.uniformDensity ?? 0, 0, 16, 'uniformDensity'),
                volumeNumber(draw.uniformEmission ?? 0, 0, 16, 'uniformEmission'),
            ];
            const light = draw.lightDirection ?? [0.6, 0.7, 0.4];
            if (
                !Array.isArray(light) ||
                light.length !== 3 ||
                !light.every(Number.isFinite) ||
                Math.hypot(...light) < 1e-6
            )
                volumeError('AIR_E_VOLUME_OPTION', 'lightDirection must be a finite nonzero XYZ vector');
            const len = Math.hypot(...light);
            const lightColor = triplet(draw.lightColor, [0.85, 0.85, 0.85], 16, 'lightColor');
            const scatter = triplet(draw.albedo, [0.65, 0.7, 0.8], 1, 'albedo');
            const emission = triplet(draw.emissionColor, [1, 0.24, 0.035], 16, 'emissionColor');
            const steps = volumeNumber(draw.raySteps ?? 48, 1, 128, 'raySteps', true),
                shadowSteps = volumeNumber(draw.shadowSteps ?? 4, 0, 8, 'shadowSteps', true);
            const g = volumeNumber(draw.anisotropy ?? 0, -0.9, 0.9, 'anisotropy'),
                ambient = volumeNumber(draw.ambient ?? 0.2, 0, 16, 'ambient');
            for (let i = 0; i < 4; i++) if (simF[12 + i] !== Math.fround(mass[i])) dirty = true;
            simF.set(mass, 12);
            rayF.set(matrix, 0);
            rayF.set(bound.min, 16);
            rayF.set(bound.max, 20);
            rayF[19] = offset?.[0] ?? 0;
            rayF[23] = offset?.[1] ?? 0;
            rayF.set([frame.lowWidth, frame.lowHeight, steps, shadowSteps], 24);
            rayF.set([light[0] / len, light[1] / len, light[2] / len, g], 28);
            rayF.set([...lightColor, ambient], 32);
            rayF.set(scatter, 36);
            rayF.set(emission, 40);
            rayU.set([layout.size, layout.slices, layout.columns, layout.rows], 44);
            if (
                !bindings ||
                bindings.color !== sceneColor ||
                bindings.depth !== sceneDepth ||
                bindings.generation !== frame.generation
            ) {
                const dep = sceneDepth.createView({ aspect: 'depth-only', baseMipLevel: 0, mipLevelCount: 1 });
                const col = sceneColor.createView({ baseMipLevel: 0, mipLevelCount: 1 });
                const rg = device.createBindGroup({
                    layout: pipeline.ray.getBindGroupLayout(0),
                    entries: [
                        { binding: 0, resource: { buffer: rayBuffer } },
                        { binding: 1, resource: atlasView },
                        { binding: 2, resource: atlasSampler },
                        { binding: 3, resource: dep },
                    ],
                });
                const cg = device.createBindGroup({
                    layout: pipeline.composite.getBindGroupLayout(0),
                    entries: [
                        { binding: 0, resource: col },
                        { binding: 1, resource: frame.volumeView },
                        { binding: 2, resource: frame.depthView },
                        { binding: 3, resource: dep },
                        { binding: 4, resource: { buffer: rayBuffer } },
                    ],
                });
                bindings = {
                    color: sceneColor,
                    depth: sceneDepth,
                    generation: frame.generation,
                    ray: rg,
                    composite: cg,
                };
            }
        }
        const submit = (step?: AirVolumetricParticleStep, draw?: AirVolumetricParticleDraw) => {
            alive();
            if (resizing) volumeError('AIR_E_VOLUME_BUSY', 'await resize before drawing');
            // Complete option admission before any queue mutation.
            if (step) packStep(step);
            if (draw) packDraw(draw);
            const encoder = device.createCommandEncoder({ label: 'AIR local volumetric frame' });
            if (step || (draw && dirty)) device.queue.writeBuffer(simBuffer, 0, simBytes);
            if (step) {
                dispatch(encoder, integrate, stepGroup, particleGroups);
                dirty = true;
            }
            if (draw) {
                if (dirty) {
                    encoder.clearBuffer(sumBuffer);
                    dispatch(encoder, deposit, depositGroup, particleGroups);
                    dispatch(encoder, resolve, resolveGroup, Math.ceil(layout.width / 8), Math.ceil(layout.height / 8));
                    dirty = false;
                    atlasBuilds++;
                }
                device.queue.writeBuffer(rayBuffer, 0, rayBytes);
                const march = encoder.beginRenderPass({
                    colorAttachments: [
                        { view: frame!.volumeView, loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' },
                        { view: frame!.depthView, loadOp: 'clear', clearValue: [1, 0, 0, 0], storeOp: 'store' },
                    ],
                });
                march.setPipeline(pipeline.ray);
                march.setBindGroup(0, bindings!.ray);
                march.draw(3);
                march.end();
                const output = encoder.beginRenderPass({
                    colorAttachments: [
                        {
                            view: draw.output.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
                            loadOp: 'clear',
                            clearValue: [0, 0, 0, 0],
                            storeOp: 'store',
                        },
                    ],
                });
                output.setPipeline(pipeline.composite);
                output.setBindGroup(0, bindings!.composite);
                output.draw(3);
                output.end();
            }
            device.queue.submit([encoder.finish()]);
            if (step) stepCount++;
            if (draw) drawCount++;
        };
        await resize(options.width, options.height, options.resolutionScale ?? 0.5);
        reset();
        return Object.freeze({
            get info() {
                const f = frame;
                return Object.freeze({
                    count,
                    layout,
                    disposed,
                    generation: f?.generation ?? 0,
                    width: f?.width ?? 0,
                    height: f?.height ?? 0,
                    lowWidth: f?.lowWidth ?? 0,
                    lowHeight: f?.lowHeight ?? 0,
                    gpuBytes: disposed
                        ? 0
                        : count * 32 +
                          layout.accumulatorBytes +
                          layout.atlasBytes +
                          VOLUME_SIM_BYTES +
                          VOLUME_RAY_BYTES +
                          (f ? f.lowWidth * f.lowHeight * 12 : 0),
                    stepCount,
                    atlasBuilds,
                    drawCount,
                });
            },
            get atlasTexture() {
                alive();
                return atlas;
            },
            get volumeTexture() {
                alive();
                return frame!.volume;
            },
            step(input: AirVolumetricParticleStep) {
                if (!input) volumeError('AIR_E_VOLUME_OPTION', 'step is required');
                submit(input);
            },
            draw(input: AirVolumetricParticleDraw) {
                if (!input) volumeError('AIR_E_VOLUME_OPTION', 'draw is required');
                submit(undefined, input);
            },
            stepAndDraw(step: AirVolumetricParticleStep, draw: AirVolumetricParticleDraw) {
                if (!step || !draw) volumeError('AIR_E_VOLUME_OPTION', 'step and draw required');
                submit(step, draw);
            },
            reset,
            resize,
            dispose,
        });
    } catch (e) {
        dispose();
        throw e;
    }
}
