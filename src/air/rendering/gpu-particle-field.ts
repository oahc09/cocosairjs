/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to
 do so, subject to the following conditions:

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
import { particleCompute, particleRender } from './gpu-particle-shaders';
import { assertWebGPUDeviceActive } from './webgpu-resource-lifetime';

const CELL_COUNT = 64 * 64;
const CELL_SLOTS = 32;
const STEP_BYTES = 32;
const VIEW_BYTES = 16;
const deviceFields = new WeakMap<GPUDevice, Set<() => void>>();
function listenForFieldLoss(device: GPUDevice, dispose: () => void): () => void {
    let fields = deviceFields.get(device);
    if (!fields) {
        const active = new Set<() => void>();
        fields = active;
        deviceFields.set(device, active);
        void device.lost.then(() => {
            for (const release of active) release();
            active.clear();
        });
    }
    fields.add(dispose);
    return () => {
        fields!.delete(dispose);
    };
}

export type AirGpuParticleFormat = 'rgba8unorm' | 'bgra8unorm' | 'rgba16float' | 'rgba8unorm-srgb' | 'bgra8unorm-srgb';
export interface AirGpuParticleOptions {
    count: number;
    /** Optional deterministic initial [x, y, vx, vy] data. Home positions are initialized from x/y. */
    initialState?: Float32Array;
    seed?: number;
    format?: AirGpuParticleFormat;
    signal?: AbortSignal;
}
export interface AirGpuParticleStep {
    /** Explicit fixed simulation delta; at most 1/30 second. */
    dt: number;
    /** Simulation-plane coordinates in [-1, 1], not CSS pixels. */
    pointer?: Readonly<{ x: number; y: number; strength: number; radius?: number }>;
    spring?: number;
    drag?: number;
    linkRadius?: number;
}
export interface AirGpuParticleTarget {
    /** A live same-device, single-sampled 2D render attachment matching the field's format. */
    texture: GPUTexture;
    load?: boolean;
    links?: boolean;
    pointSize?: number;
    gain?: number;
}
export interface AirGpuParticleField {
    readonly info: Readonly<{
        count: number;
        gpuBytes: number;
        initialBytes: number;
        stepCount: number;
        disposed: boolean;
    }>;
    /** Compute-only tick; updates links from the same post-integration positions. */
    step(input: AirGpuParticleStep): void;
    /** Draw from existing state; useful while paused. No simulation step. */
    draw(target: AirGpuParticleTarget): void;
    /** Compute then draw in one command submission, without CPU readback. */
    stepAndDraw(input: AirGpuParticleStep, target: AirGpuParticleTarget): void;
    dispose(): void;
}
function fail(code: string, message: string): never {
    throw Object.assign(new Error(`[${code}] ${message}`), { code });
}
function bounded(value: number, minimum: number, maximum: number, name: string): number {
    if (!Number.isFinite(value) || value < minimum || value > maximum)
        fail('AIR_E_GPU_PARTICLE_OPTION', `${name} must be in [${minimum}, ${maximum}]`);
    return value;
}

/** Uses the current AIR WebGPU device. Caller owns the handle and its frame cadence. */
export async function createAirGpuParticleField(options: AirGpuParticleOptions): Promise<AirGpuParticleField> {
    const root = director.root;
    if (!root?.device || root.device.gfxAPI !== API.WEBGPU)
        fail('AIR_E_GPU_PARTICLE_DEVICE', 'initialize createAirApp with renderer: webgpu');
    const owner = root.device as WebGPUDevice;
    const device = assertWebGPUDeviceActive(owner);
    const count = bounded(options?.count, 1, 65536, 'count');
    if (!Number.isInteger(count)) fail('AIR_E_GPU_PARTICLE_OPTION', 'count must be an integer');
    const format = options.format ?? 'bgra8unorm';
    if (!['rgba8unorm', 'bgra8unorm', 'rgba16float', 'rgba8unorm-srgb', 'bgra8unorm-srgb'].includes(format))
        fail('AIR_E_GPU_PARTICLE_OPTION', 'unsupported target format');
    const seed = bounded(options.seed ?? 101, 0, 0xffffffff, 'seed');
    if (!Number.isInteger(seed)) fail('AIR_E_GPU_PARTICLE_OPTION', 'seed must be an integer');
    const initial = options.initialState;
    if (initial !== undefined && (!(initial instanceof Float32Array) || initial.length !== count * 4))
        fail('AIR_E_GPU_PARTICLE_OPTION', 'initialState must have four Float32 values per particle');
    const { signal } = options;
    const abort = (): void => {
        if (signal?.aborted)
            throw Object.assign(new Error('Particle field initialization aborted.'), { name: 'AbortError' });
    };
    abort();
    const sizes = [count * 32, CELL_COUNT * 4, CELL_COUNT * CELL_SLOTS * 4, count * 4];
    if (
        sizes.some((size) => size > device.limits.maxBufferSize || size > device.limits.maxStorageBufferBindingSize) ||
        Math.ceil(count / 64) > device.limits.maxComputeWorkgroupsPerDimension
    )
        fail('AIR_E_GPU_PARTICLE_LIMIT', 'device cannot allocate or dispatch this particle field');
    const data = new Float32Array(count * 8);
    let cursor = seed >>> 0;
    const random = (): number => {
        cursor = (Math.imul(cursor, 1664525) + 1013904223) >>> 0;
        return cursor / 4294967296;
    };
    for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * (i % 48)) / 48 + (random() - 0.5) * 0.16;
        const radius = 0.66 + (random() - 0.5) * 0.21;
        const x = bounded(initial?.[i * 4] ?? radius * Math.cos(angle), -0.999, 0.999, 'position');
        const y = bounded(initial?.[i * 4 + 1] ?? radius * Math.sin(angle), -0.999, 0.999, 'position');
        const vx = bounded(initial?.[i * 4 + 2] ?? -0.1 * Math.sin(angle), -2, 2, 'velocity');
        const vy = bounded(initial?.[i * 4 + 3] ?? 0.1 * Math.cos(angle), -2, 2, 'velocity');
        data.set([x, y, vx, vy, x, y, 0, 0], i * 8);
    }
    const compute = device.createShaderModule({ label: 'AIR particle simulation', code: particleCompute });
    const render = device.createShaderModule({ label: 'AIR particle rendering', code: particleRender });
    const makeCompute = (entryPoint: string): Promise<GPUComputePipeline> =>
        device.createComputePipelineAsync({
            label: `AIR particles ${entryPoint}`,
            layout: 'auto',
            compute: { module: compute, entryPoint },
        });
    const blend: GPUBlendState = {
        color: { srcFactor: 'one', dstFactor: 'one' },
        alpha: { srcFactor: 'one', dstFactor: 'one' },
    };
    const makeRender = (vertex: string, fragment: string): Promise<GPURenderPipeline> =>
        device.createRenderPipelineAsync({
            label: `AIR particles ${vertex}`,
            layout: 'auto',
            vertex: { module: render, entryPoint: vertex },
            fragment: { module: render, entryPoint: fragment, targets: [{ format, blend }] },
            primitive: { topology: 'triangle-list' },
        });
    const [integrate, insert, link, points, edges] = await Promise.all([
        makeCompute('integrate'),
        makeCompute('insert'),
        makeCompute('link'),
        makeRender('point', 'dotColor'),
        makeRender('edge', 'lineColor'),
    ]);
    abort();
    assertWebGPUDeviceActive(owner);
    if (director.root !== root || owner.nativeDevice !== device)
        fail('AIR_E_GPU_PARTICLE_DEVICE', 'AIR device changed while preparing the field');
    const buffers: GPUBuffer[] = [];
    const usage = GPUBufferUsage;
    let disposed = false;
    let stepCount = 0;
    let unregisterLoss: (() => void) | undefined;
    const make = (label: string, size: number, flags: GPUBufferUsageFlags): GPUBuffer => {
        const buffer = device.createBuffer({ label: `AIR particle ${label}`, size, usage: flags });
        buffers.push(buffer);
        return buffer;
    };
    const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        signal?.removeEventListener('abort', dispose);
        unregisterLoss?.();
        unregisterLoss = undefined;
        for (const b of buffers) b.destroy();
    };
    try {
        const state = make('state', sizes[0], usage.STORAGE | usage.COPY_DST | usage.COPY_SRC);
        const counts = make('counts', sizes[1], usage.STORAGE | usage.COPY_DST);
        const slots = make('slots', sizes[2], usage.STORAGE);
        const links = make('links', sizes[3], usage.STORAGE | usage.COPY_DST | usage.COPY_SRC);
        const stepUniform = make('step', STEP_BYTES, usage.UNIFORM | usage.COPY_DST);
        const viewUniform = make('view', VIEW_BYTES, usage.UNIFORM | usage.COPY_DST);
        const noLinks = new Uint32Array(count).fill(0xffffffff);
        device.queue.writeBuffer(state, 0, data);
        device.queue.writeBuffer(links, 0, noLinks);
        const initialBytes = data.byteLength + noLinks.byteLength;
        type Binding = readonly [number, GPUBuffer];
        const bind = (pipeline: GPUComputePipeline | GPURenderPipeline, entries: Binding[]): GPUBindGroup =>
            device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: entries.map(([binding, buffer]) => ({ binding, resource: { buffer } })),
            });
        const drawPoints = bind(points, [
            [0, state],
            [2, viewUniform],
        ]);
        const drawEdges = bind(edges, [
            [0, state],
            [1, links],
            [2, viewUniform],
        ]);
        const bindings = [
            bind(integrate, [
                [0, state],
                [1, stepUniform],
            ]),
            bind(insert, [
                [0, state],
                [2, counts],
                [3, slots],
            ]),
            bind(link, [
                [0, state],
                [1, stepUniform],
                [2, counts],
                [3, slots],
                [4, links],
            ]),
        ];
        const workgroups = Math.ceil(count / 64);
        const stepFloats = new Float32Array(8);
        const viewFloats = new Float32Array(4);
        const alive = (): void => {
            assertWebGPUDeviceActive(owner);
            if (disposed) fail('AIR_E_GPU_PARTICLE_DISPOSED', 'particle field has been disposed');
        };
        const packStep = (input: AirGpuParticleStep): void => {
            const dt = bounded(input?.dt, Number.MIN_VALUE, 1 / 30, 'dt');
            const pointer = input.pointer;
            stepFloats[0] = bounded(pointer?.x ?? 0, -1, 1, 'pointer.x');
            stepFloats[1] = bounded(pointer?.y ?? 0, -1, 1, 'pointer.y');
            stepFloats[2] = bounded(pointer?.strength ?? 0, -32, 32, 'pointer.strength');
            stepFloats[3] = bounded(pointer?.radius ?? 0.2, 0.001, 2, 'pointer.radius');
            stepFloats[4] = dt;
            stepFloats[5] = bounded(input.spring ?? 3, 0, 30, 'spring');
            stepFloats[6] = bounded(input.drag ?? 1.3, 0, 30, 'drag');
            stepFloats[7] = bounded(input.linkRadius ?? 0.022, 0, 2 / 64, 'linkRadius');
        };
        const packView = (target: AirGpuParticleTarget): void => {
            const texture = target?.texture;
            if (
                !texture ||
                texture.format !== format ||
                texture.sampleCount !== 1 ||
                texture.dimension !== '2d' ||
                texture.depthOrArrayLayers !== 1 ||
                !(texture.usage & GPUTextureUsage.RENDER_ATTACHMENT)
            )
                fail('AIR_E_GPU_PARTICLE_TARGET', 'expected matching single-sampled 2D render attachment');
            viewFloats[0] = texture.width;
            viewFloats[1] = texture.height;
            viewFloats[2] = bounded(target.pointSize ?? 1.35, 0.25, 24, 'pointSize');
            viewFloats[3] = bounded(target.gain ?? 0.65, 0, 8, 'gain');
        };
        const submit = (input?: AirGpuParticleStep, target?: AirGpuParticleTarget): void => {
            alive();
            if (input) packStep(input);
            if (target) packView(target);
            const encoder = device.createCommandEncoder({ label: 'AIR particle frame' });
            if (input) {
                device.queue.writeBuffer(stepUniform, 0, stepFloats);
                encoder.clearBuffer(counts);
                for (const [i, pipeline] of [integrate, insert, link].entries()) {
                    const pass = encoder.beginComputePass();
                    pass.setPipeline(pipeline);
                    pass.setBindGroup(0, bindings[i]);
                    pass.dispatchWorkgroups(workgroups);
                    pass.end();
                }
            }
            if (target) {
                device.queue.writeBuffer(viewUniform, 0, viewFloats);
                const pass = encoder.beginRenderPass({
                    colorAttachments: [
                        {
                            view: target.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
                            clearValue: { r: 0.014, g: 0.022, b: 0.043, a: 1 },
                            loadOp: target.load ? 'load' : 'clear',
                            storeOp: 'store',
                        },
                    ],
                });
                if (target.links !== false) {
                    pass.setPipeline(edges);
                    pass.setBindGroup(0, drawEdges);
                    pass.draw(6, count);
                }
                pass.setPipeline(points);
                pass.setBindGroup(0, drawPoints);
                pass.draw(6, count);
                pass.end();
            }
            device.queue.submit([encoder.finish()]);
            if (input) stepCount++;
        };
        signal?.addEventListener('abort', dispose, { once: true });
        unregisterLoss = listenForFieldLoss(device, dispose);
        return Object.freeze({
            get info() {
                return Object.freeze({
                    count,
                    gpuBytes: disposed ? 0 : buffers.reduce((n, b) => n + b.size, 0),
                    initialBytes,
                    stepCount,
                    disposed,
                });
            },
            step: (input: AirGpuParticleStep) => {
                if (!input) fail('AIR_E_GPU_PARTICLE_OPTION', 'step is required');
                submit(input);
            },
            draw: (target: AirGpuParticleTarget) => {
                if (!target) fail('AIR_E_GPU_PARTICLE_TARGET', 'target is required');
                submit(undefined, target);
            },
            stepAndDraw: (input: AirGpuParticleStep, target: AirGpuParticleTarget) => {
                if (!input || !target) fail('AIR_E_GPU_PARTICLE_OPTION', 'step and target are required');
                submit(input, target);
            },
            dispose,
        });
    } catch (error) {
        dispose();
        throw error;
    }
}
