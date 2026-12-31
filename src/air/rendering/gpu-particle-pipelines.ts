import { particleCompute, particleRender } from './gpu-particle-shaders';
import type { AirGpuParticleFormat } from './gpu-particle-field';

type Compute = [GPUComputePipeline, GPUComputePipeline, GPUComputePipeline];
type Render = [GPURenderPipeline, GPURenderPipeline];
type Prepared = [...Compute, ...Render];
interface DeviceCache {
    lost: boolean;
    compute?: Promise<Compute>;
    renderModule?: GPUShaderModule;
    render: Map<AirGpuParticleFormat, Promise<Render>>;
    lossWaiters: Set<() => void>;
}
const caches = new WeakMap<GPUDevice, DeviceCache>();
const lost = () =>
    Object.assign(new Error('Particle pipeline device lost during initialization.'), {
        code: 'AIR_E_GPU_PARTICLE_DEVICE',
    });
const cancelled = () => Object.assign(new Error('Particle field initialization aborted.'), { name: 'AbortError' });
function cacheFor(device: GPUDevice): DeviceCache {
    const existing = caches.get(device);
    if (existing) return existing;
    const cache: DeviceCache = { lost: false, render: new Map(), lossWaiters: new Set() };
    caches.set(device, cache);
    const invalidate = () => {
        cache.lost = true;
        cache.compute = undefined;
        cache.renderModule = undefined;
        cache.render.clear();
        for (const notify of cache.lossWaiters) notify();
        cache.lossWaiters.clear();
    };
    void device.lost.then(invalidate, invalidate);
    return cache;
}

/** Code/layout/entry points are fixed for this particle contract. Compute key is
 * device+code; render pipelines additionally depend on the target format.
 * Instance data / seed / count do not influence either kind of pipeline. */
function computePipelines(device: GPUDevice, cache: DeviceCache): Promise<Compute> {
    if (cache.compute) return cache.compute;
    // Store before invoking native compilation (including synchronous failure).
    const task = Promise.resolve().then(async (): Promise<Compute> => {
        if (cache.lost) throw lost();
        const module = device.createShaderModule({ label: 'AIR particle simulation', code: particleCompute });
        const compile = (entryPoint: string) =>
            device.createComputePipelineAsync({
                label: `AIR particles ${entryPoint}`,
                layout: 'auto',
                compute: { module, entryPoint },
            });
        return Promise.all([compile('integrate'), compile('insert'), compile('link')]);
    });
    cache.compute = task;
    void task.catch(() => {
        if (cache.compute === task) cache.compute = undefined;
    });
    return task;
}
function renderPipelines(device: GPUDevice, cache: DeviceCache, format: AirGpuParticleFormat): Promise<Render> {
    const existing = cache.render.get(format);
    if (existing) return existing;
    let module: GPUShaderModule | undefined;
    const task = Promise.resolve().then(async (): Promise<Render> => {
        if (cache.lost) throw lost();
        module = cache.renderModule ??= device.createShaderModule({
            label: 'AIR particle rendering',
            code: particleRender,
        });
        const blend: GPUBlendState = {
            color: { srcFactor: 'one', dstFactor: 'one' },
            alpha: { srcFactor: 'one', dstFactor: 'one' },
        };
        const compile = (vertex: string, fragment: string) =>
            device.createRenderPipelineAsync({
                label: `AIR particles ${vertex}`,
                layout: 'auto',
                vertex: { module: module!, entryPoint: vertex },
                fragment: { module: module!, entryPoint: fragment, targets: [{ format, blend }] },
                primitive: { topology: 'triangle-list' },
            });
        return Promise.all([compile('point', 'dotColor'), compile('edge', 'lineColor')]);
    });
    cache.render.set(format, task);
    void task.catch(() => {
        if (cache.render.get(format) === task) cache.render.delete(format);
        if (cache.renderModule === module) cache.renderModule = undefined;
    });
    return task;
}

/** One native compile may serve multiple callers. Abort/loss settles each caller
 * immediately without cancelling the GPUDevice-owned compile for other callers.
 * No independent caller or signal is retained after its terminal state. */
export function prepareGpuParticlePipelines(
    device: GPUDevice,
    format: AirGpuParticleFormat,
    signal?: AbortSignal,
): Promise<Prepared> {
    const cache = cacheFor(device);
    if (signal?.aborted) return Promise.reject(cancelled());
    if (cache.lost) return Promise.reject(lost());
    const compute = computePipelines(device, cache),
        render = renderPipelines(device, cache, format);
    const shared = Promise.all([compute, render]).then(([c, r]): Prepared => [...c, ...r]);
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (value: Prepared | undefined, error?: unknown) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            cache.lossWaiters.delete(onLost);
            if (value) resolve(value);
            else reject(error);
        };
        const onAbort = () => finish(undefined, cancelled());
        const onLost = () => finish(undefined, lost());
        cache.lossWaiters.add(onLost);
        signal?.addEventListener('abort', onAbort, { once: true });
        // Always consume native completion, including late failures after cancellation.
        void shared.then(
            (v) => finish(v),
            (e) => finish(undefined, e),
        );
        if (signal?.aborted) onAbort();
        else if (cache.lost) onLost();
    });
}
