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
import { airVolumeCompute, airVolumeRay, airVolumeComposite } from './volumetric-particle-shaders';
import type { AirVolumeColorFormat } from './volumetric-particle-contract';
type Compute = readonly [GPUComputePipeline, GPUComputePipeline, GPUComputePipeline, GPUComputePipeline];
export interface AirVolumePipelines {
    readonly compute: Compute;
    readonly ray: GPURenderPipeline;
    readonly composite: GPURenderPipeline;
}
interface Shared {
    lost: boolean;
    compute?: Promise<Compute>;
    ray?: Promise<GPURenderPipeline>;
    composite: Map<AirVolumeColorFormat, Promise<GPURenderPipeline>>;
    waiters: Set<() => void>;
}
const cache = new WeakMap<GPUDevice, Shared>();
const aborted = () => Object.assign(new Error('Volume pipeline preparation cancelled'), { name: 'AbortError' });
const lost = () => Object.assign(new Error('Volume pipeline device lost'), { code: 'AIR_E_VOLUME_DEVICE' });
async function checkedModule(device: GPUDevice, label: string, code: string): Promise<GPUShaderModule> {
    const module = device.createShaderModule({ label, code });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter((m) => m.type === 'error');
    if (errors.length)
        throw Object.assign(
            new Error(label + ': ' + errors.map((m) => m.lineNum + ':' + m.linePos + ' ' + m.message).join('; ')),
            { code: 'AIR_E_VOLUME_SHADER' },
        );
    return module;
}
function getShared(device: GPUDevice): Shared {
    let s = cache.get(device);
    if (s) return s;
    s = { lost: false, composite: new Map(), waiters: new Set() };
    cache.set(device, s);
    const entry = s;
    const invalidate = () => {
        entry.lost = true;
        entry.compute = undefined;
        entry.ray = undefined;
        entry.composite.clear();
        for (const waiter of entry.waiters) waiter();
        entry.waiters.clear();
    };
    void device.lost.then(invalidate, invalidate);
    return entry;
}
function prepare(device: GPUDevice, s: Shared, format: AirVolumeColorFormat): Promise<AirVolumePipelines> {
    if (!s.compute) {
        const task = Promise.resolve().then(async (): Promise<Compute> => {
            if (s.lost) throw lost();
            const module = await checkedModule(device, 'AIR volume local atlas', airVolumeCompute);
            const get = (entryPoint: string) =>
                device.createComputePipelineAsync({
                    label: 'AIR volume ' + entryPoint,
                    layout: 'auto',
                    compute: { module, entryPoint },
                });
            return Promise.all([get('reset'), get('integrate'), get('deposit'), get('resolveAtlas')]);
        });
        s.compute = task;
        void task.catch(() => {
            if (s.compute === task) s.compute = undefined;
        });
    }
    if (!s.ray) {
        const task = Promise.resolve().then(async () => {
            if (s.lost) throw lost();
            const module = await checkedModule(device, 'AIR volume ray march', airVolumeRay);
            return device.createRenderPipelineAsync({
                label: 'AIR optical volume',
                layout: 'auto',
                vertex: { module, entryPoint: 'fullScreen' },
                fragment: { module, entryPoint: 'march', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] },
                primitive: { topology: 'triangle-list' },
            });
        });
        s.ray = task;
        void task.catch(() => {
            if (s.ray === task) s.ray = undefined;
        });
    }
    let composite = s.composite.get(format);
    if (!composite) {
        const task = Promise.resolve().then(async () => {
            if (s.lost) throw lost();
            const module = await checkedModule(device, 'AIR depth-aware volume composite', airVolumeComposite);
            const bindings = device.createBindGroupLayout({
                entries: [
                    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
                    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
                    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
                    { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
                    { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
                ],
            });
            const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
            return device.createRenderPipelineAsync({
                label: 'AIR volume composite',
                layout,
                vertex: { module, entryPoint: 'fullScreen' },
                fragment: { module, entryPoint: 'combine', targets: [{ format }] },
                primitive: { topology: 'triangle-list' },
            });
        });
        composite = task;
        s.composite.set(format, task);
        void task.catch(() => {
            if (s.composite.get(format) === task) s.composite.delete(format);
        });
    }
    return Promise.all([s.compute, s.ray, composite]).then(([compute, ray, composite]) => ({
        compute,
        ray,
        composite,
    }));
}
/** One shared immutable pipeline task per device/code/target format; callers own their terminal
 * state, signal and resource lifetime. Failures evict, device loss immediately settles waiters. */
export function prepareAirVolumePipelines(
    device: GPUDevice,
    format: AirVolumeColorFormat,
    signal?: AbortSignal,
): Promise<AirVolumePipelines> {
    const s = getShared(device);
    if (signal?.aborted) return Promise.reject(aborted());
    if (s.lost) return Promise.reject(lost());
    const task = prepare(device, s, format);
    return new Promise((resolve, reject) => {
        let done = false;
        const finish = (value: AirVolumePipelines | undefined, error?: unknown) => {
            if (done) return;
            done = true;
            signal?.removeEventListener('abort', onAbort);
            s.waiters.delete(onLoss);
            if (value) resolve(value);
            else reject(error);
        };
        const onAbort = () => finish(undefined, aborted()),
            onLoss = () => finish(undefined, lost());
        signal?.addEventListener('abort', onAbort, { once: true });
        s.waiters.add(onLoss);
        void task.then(
            (v) => finish(v),
            (e) => finish(undefined, e),
        );
        if (signal?.aborted) onAbort();
        else if (s.lost) onLoss();
    });
}
