import { WebGPUPipelineState } from '../../src/cocos/gfx/webgpu/webgpu-pipeline-state';
import { WebGPUDeviceManager } from '../../src/cocos/gfx/webgpu/define';
import type { WebGPUDevice } from '../../src/cocos/gfx/webgpu/webgpu-device';
import type { IWebGPUGPUInputAssembler } from '../../src/cocos/gfx/webgpu/webgpu-gpu-objects';
import {
    Attribute,
    BlendFactor,
    CullMode,
    DescriptorType,
    DescriptorSetLayoutBinding,
    Format,
    InputState,
    PipelineBindPoint,
    SampleType,
    ShaderStageFlagBit,
} from '../../src/cocos/gfx/base/define';
import type { DescriptorSet } from '../../src/cocos/gfx/base/descriptor-set';
import { PipelineStateInfo } from '../../src/cocos/gfx/base/pipeline-state';

// CPU double only at the driver/device boundary. The concrete backend initialize,
// layout projection, descriptor producer, prepareAsync and normal prepare are real.
const oldColorWrite = Object.getOwnPropertyDescriptor(globalThis, 'GPUColorWrite');
beforeAll(() =>
    Object.defineProperty(globalThis, 'GPUColorWrite', {
        configurable: true,
        value: { RED: 1, GREEN: 2, BLUE: 4, ALPHA: 8, ALL: 15 },
    }),
);
afterAll(() => {
    if (oldColorWrite) Object.defineProperty(globalThis, 'GPUColorWrite', oldColorWrite);
    else delete (globalThis as unknown as Record<string, unknown>).GPUColorWrite;
});
function deferred<T>() {
    let resolve!: (value: T) => void, reject!: (error: unknown) => void;
    const promise = new Promise<T>((r, j) => {
        resolve = r;
        reject = j;
    });
    return { promise, resolve, reject };
}
function setup(compute = false) {
    const loss = deferred<GPUDeviceLostInfo>();
    const jobs: ReturnType<typeof deferred<GPURenderPipeline>>[] = [];
    const native = {
        lost: loss.promise,
        createRenderPipeline: jest.fn((_descriptor: GPURenderPipelineDescriptor) => ({ label: 'sync' })),
        createRenderPipelineAsync: jest.fn((_descriptor: GPURenderPipelineDescriptor) => {
            const d = deferred<GPURenderPipeline>();
            jobs.push(d);
            return d.promise;
        }),
    };
    const layoutFactory = jest.fn(({ bindings }) => ({ bindings, destroy: jest.fn() }));
    const manager = {
        nativeDevice: native,
        isLost: false,
        floatFilterable: false,
        createDescriptorSetLayout: layoutFactory,
        createPipelineLayout: ({ setLayouts }) => {
            const result = {
                setLayouts: setLayouts.slice(),
                gpuPipelineLayout: { nativePipelineLayout: { serial: 0 } },
                destroy: jest.fn(),
                fetchPipelineLayout() {
                    return this.gpuPipelineLayout.nativePipelineLayout;
                },
                changeSetLayout(set, layout) {
                    this.setLayouts[set] = layout;
                    this.gpuPipelineLayout.nativePipelineLayout = {
                        serial: this.gpuPipelineLayout.nativePipelineLayout.serial + 1,
                    };
                },
            };
            return result;
        },
        createDescriptorSet: jest.fn(() => ({
            bindBuffer: jest.fn(),
            bindTexture: jest.fn(),
            bindSampler: jest.fn(),
            prepare: jest.fn(),
            destroy: jest.fn(),
        })),
    };
    WebGPUDeviceManager.setInstance(manager as unknown as WebGPUDevice);
    const attributes = [new Attribute('a_position', Format.RGB32F, false, 0, false, 0)];
    const binding = new DescriptorSetLayoutBinding(0, DescriptorType.SAMPLER_TEXTURE, 1, ShaderStageFlagBit.FRAGMENT);
    const shader = {
        name: 'real backend descriptor fixture',
        attributes,
        gpuShader: {
            bindings: new Map([[1, [0]]]),
            gpuStages: compute
                ? [{ type: ShaderStageFlagBit.COMPUTE, gpuShader: { module: {}, entryPoint: 'main' }, bindings: {} }]
                : [
                      {
                          type: ShaderStageFlagBit.VERTEX,
                          gpuShader: { module: {}, entryPoint: 'vs' },
                          source: '@vertex fn vs()->@builtin(position) vec4f{return vec4f();}',
                          bindings: {},
                      },
                      {
                          type: ShaderStageFlagBit.FRAGMENT,
                          gpuShader: { module: {}, entryPoint: 'fs' },
                          source: '@group(1) @binding(0) var tex: texture_2d<f32>; @fragment fn fs()->@location(0) vec4f{return vec4f();}',
                          bindings: { 1: [0] },
                      },
                  ],
        },
    };
    const info = new PipelineStateInfo(
        shader as never,
        { setLayouts: [{ bindings: [] }, { bindings: [binding] }, { bindings: [] }] } as never,
        {
            colorAttachments: [{ format: Format.RGBA16F }],
            depthStencilAttachment: { format: Format.DEPTH_STENCIL },
            gpuRenderPass: {},
        } as never,
        new InputState(attributes),
    );
    info.rasterizerState.cullMode = CullMode.NONE;
    info.depthStencilState.depthWrite = false;
    info.blendState.targets[0].blend = true;
    info.blendState.targets[0].blendSrc = BlendFactor.SRC_ALPHA;
    info.blendState.targets[0].blendDst = BlendFactor.ONE_MINUS_SRC_ALPHA;
    if (compute) info.bindPoint = PipelineBindPoint.COMPUTE;
    const pso = new WebGPUPipelineState();
    pso.initialize(info);
    const ia = {
        attributes,
        gpuVertexBuffers: [{ stride: 12 }],
        gpuAttribs: [{ stride: 12, offset: 0 }],
        samples: 4,
    } as unknown as IWebGPUGPUInputAssembler;
    const descriptors = (format = Format.RGBA8): (DescriptorSet | undefined)[] => [
        undefined,
        {
            layout: { bindingIndices: [0] },
            getTexture: () => ({ format }),
            getBuffer: () => null,
            getSampler: () => null,
        } as unknown as DescriptorSet,
        undefined,
    ];
    return { pso, native, manager, jobs, loss, ia, descriptors, layoutFactory };
}
const tick = () => Promise.resolve();
const pipeline = (label: string) => ({ label }) as GPURenderPipeline;

test('native async descriptor equals actual sync draw descriptor, and validated native handle occupies same slot', async () => {
    const a = setup();
    const synchronouslyCompiled = setup();
    synchronouslyCompiled.pso.prepareDescriptorSet(0, undefined);
    synchronouslyCompiled.pso.prepareDescriptorSet(1, synchronouslyCompiled.descriptors()[1]);
    synchronouslyCompiled.pso.prepareDescriptorSet(2, undefined);
    synchronouslyCompiled.pso.prepare(synchronouslyCompiled.ia);
    WebGPUDeviceManager.setInstance(a.manager as unknown as WebGPUDevice);
    const ready = a.pso.prepareAsync(a.ia, a.descriptors());
    await tick();
    expect(a.native.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
    expect(a.native.createRenderPipeline).not.toHaveBeenCalled();
    expect(a.pso.gpuPipelineState.nativePipeline).toBeUndefined();
    const asyncDesc = a.native.createRenderPipelineAsync.mock.calls[0][0];
    const syncDesc = synchronouslyCompiled.native.createRenderPipeline.mock.calls[0][0];
    expect(asyncDesc).toEqual(syncDesc);
    expect(asyncDesc).toMatchObject({
        primitive: { cullMode: 'none' },
        multisample: { count: 4 },
        depthStencil: { depthWriteEnabled: false },
        fragment: {
            targets: [
                {
                    format: 'rgba16float',
                    blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' } },
                },
            ],
        },
    });
    const compiled = pipeline('native async');
    a.jobs[0].resolve(compiled);
    await expect(ready).resolves.toBe(compiled);
    a.descriptors().forEach((s, i) => a.pso.prepareDescriptorSet(i, s));
    a.pso.prepare(a.ia);
    expect(a.pso.gpuPipelineState.nativePipeline).toBe(compiled);
    expect(a.native.createRenderPipeline).not.toHaveBeenCalled();
    await expect(a.pso.prepareAsync(a.ia, a.descriptors())).resolves.toBe(compiled);
    expect(a.native.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
});

test('same effective identity shares native compile and cancellation is independent', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const controller = new AbortController();
    const a = pso.prepareAsync(ia, descriptors(), controller.signal);
    const b = pso.prepareAsync({ ...ia }, descriptors());
    const failure = expect(a).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await failure;
    expect(native.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
    jobs[0].resolve(pipeline('shared'));
    await expect(b).resolves.toMatchObject({ label: 'shared' });
    const cachedAbort = new AbortController();
    const c = pso.prepareAsync(ia, descriptors(), cachedAbort.signal);
    const cancelled = expect(c).rejects.toMatchObject({ name: 'AbortError' });
    cachedAbort.abort();
    await cancelled;
});

test('actual driver rejection never publishes, retries same effective key', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const a = pso.prepareAsync(ia, descriptors());
    await tick();
    const failed = expect(a).rejects.toThrow('native compile error');
    jobs[0].reject(Error('native compile error'));
    await failed;
    expect(pso.gpuPipelineState.nativePipeline).toBeUndefined();
    const b = pso.prepareAsync(ia, descriptors());
    await tick();
    expect(native.createRenderPipelineAsync).toHaveBeenCalledTimes(2);
    jobs[1].resolve(pipeline('retry'));
    await expect(b).resolves.toMatchObject({ label: 'retry' });
});

test('same state changing sample count invalidates pending result and compiles a distinct descriptor', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const a = pso.prepareAsync(ia, descriptors());
    await tick();
    const obsolete = expect(a).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_STALE' });
    const next = { ...ia, samples: 1 };
    const b = pso.prepareAsync(next, descriptors());
    await obsolete;
    await tick();
    expect(native.createRenderPipelineAsync.mock.calls.map((c) => c[0].multisample?.count)).toEqual([4, 1]);
    jobs[0].resolve(pipeline('stale'));
    await tick();
    expect(pso.gpuPipelineState.nativePipeline).toBeUndefined();
    jobs[1].resolve(pipeline('current'));
    await b;
    pso.prepare(ia); // actual draw now wants 4x, not the prepared 1x pipeline.
    expect(native.createRenderPipeline).toHaveBeenCalledTimes(1);
    expect(native.createRenderPipeline.mock.calls[0][0].multisample?.count).toBe(4);
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'sync' });
});

test('texture-format-dependent projected layout changes invalidate pending and warmed pipeline', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const a = pso.prepareAsync(ia, descriptors());
    await tick();
    const obsolete = expect(a).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_STALE' });
    const b = pso.prepareAsync(ia, descriptors(Format.R32F));
    await obsolete;
    await tick();
    expect(native.createRenderPipelineAsync.mock.calls[0][0].layout).not.toBe(
        native.createRenderPipelineAsync.mock.calls[1][0].layout,
    );
    expect(pso.pipelineLayout.setLayouts[1].bindings[0].sampleType).toBe(SampleType.UNFILTERABLE_FLOAT);
    jobs[1].resolve(pipeline('unfilterable'));
    await b;
    jobs[0].resolve(pipeline('old filtered'));
    await tick();
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'unfilterable' });
    pso.prepareDescriptorSet(1, descriptors()[1]);
    pso.prepare(ia);
    expect(native.createRenderPipeline).toHaveBeenCalledTimes(1);
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'sync' });
});

test('normal lazy drawing remains synchronous and prevents late async overwrite', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const a = pso.prepareAsync(ia, descriptors());
    await tick();
    const obsolete = expect(a).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_STALE' });
    pso.prepare(ia);
    await obsolete;
    expect(native.createRenderPipeline).toHaveBeenCalledTimes(1);
    jobs[0].resolve(pipeline('too late'));
    await tick();
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'sync' });
    pso.prepare(ia);
    expect(native.createRenderPipeline).toHaveBeenCalledTimes(1);
});

test('owner destroy and native device loss settle current subscribers before driver completion', async () => {
    const a = setup();
    const pending = a.pso.prepareAsync(a.ia, a.descriptors());
    await tick();
    const stale = expect(pending).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_STALE' });
    a.pso.destroy();
    await stale;
    a.jobs[0].reject(Error('late rejected'));
    await tick();
    const b = setup();
    const ready = b.pso.prepareAsync(b.ia, b.descriptors());
    await tick();
    const lost = expect(ready).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_DEVICE' });
    b.loss.resolve({ reason: 'destroyed', message: 'test device loss' });
    await lost;
    b.jobs[0].resolve(pipeline('late'));
    await tick();
    expect(b.pso.gpuPipelineState.nativePipeline).toBeUndefined();
    await expect(b.pso.prepareAsync(b.ia, b.descriptors())).rejects.toMatchObject({
        code: 'AIR_E_PIPELINE_PREPARE_DEVICE',
    });
});

test('reject unknown recipe without touching native, preserve legacy lazy synchronous draw', async () => {
    const a = setup();
    await expect(a.pso.prepareAsync({ ...a.ia, samples: 2 }, a.descriptors())).rejects.toMatchObject({
        code: 'AIR_E_PIPELINE_PREPARE_DESCRIPTOR',
    });
    await expect(a.pso.prepareAsync(a.ia, [])).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_DESCRIPTOR' });
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(a.pso.prepareAsync(a.ia, a.descriptors(), cancelled.signal)).rejects.toMatchObject({
        name: 'AbortError',
    });
    expect(a.native.createRenderPipelineAsync).not.toHaveBeenCalled();
    a.pso.prepare(a.ia);
    a.pso.prepare(a.ia);
    expect(a.native.createRenderPipeline).toHaveBeenCalledTimes(1);
    const compute = setup(true);
    await expect(compute.pso.prepareAsync(compute.ia, compute.descriptors())).rejects.toMatchObject({
        code: 'AIR_E_PIPELINE_PREPARE_DESCRIPTOR',
    });
});

test('in-place IA layout mutation after native request prevents stale pipeline publication', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const first = pso.prepareAsync(ia, descriptors());
    await tick();
    const failure = expect(first).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_STALE' });
    ia.gpuAttribs[0].stride = 16;
    ia.gpuAttribs[0].offset = 4;
    jobs[0].resolve(pipeline('obsolete'));
    await failure;
    expect(pso.gpuPipelineState.nativePipeline).toBeUndefined();
    const second = pso.prepareAsync(ia, descriptors());
    await tick();
    const earlier = Array.from(native.createRenderPipelineAsync.mock.calls[0][0].vertex.buffers!)[0]!;
    const current = Array.from(native.createRenderPipelineAsync.mock.calls[1][0].vertex.buffers!)[0]!;
    expect(earlier.arrayStride).toBe(12);
    expect(current.arrayStride).toBe(16);
    expect(Array.from(current.attributes)[0].offset).toBe(4);
    jobs[1].resolve(pipeline('new IA'));
    await second;
    pso.prepare(ia);
    expect(native.createRenderPipeline).not.toHaveBeenCalled();
});

test('a replaced device cannot reuse or prepare a PSO owned by the previous device', async () => {
    const a = setup();
    const pending = a.pso.prepareAsync(a.ia, a.descriptors());
    await tick();
    const lost = expect(pending).rejects.toMatchObject({ code: 'AIR_E_PIPELINE_PREPARE_DEVICE' });
    const b = setup(); // new current native instance, old PSO not reinitialized
    a.jobs[0].resolve(pipeline('old device'));
    await lost;
    await expect(a.pso.prepareAsync(a.ia, a.descriptors())).rejects.toMatchObject({
        code: 'AIR_E_PIPELINE_PREPARE_DEVICE',
    });
    expect(b.native.createRenderPipelineAsync).not.toHaveBeenCalled();
    expect(a.pso.gpuPipelineState.nativePipeline).toBeUndefined();
});

test('last cancelled subscriber evicts old job; same-key new owner cannot receive late abandoned result', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const controller = new AbortController();
    const stale = pso.prepareAsync(ia, descriptors(), controller.signal);
    const failure = expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    await tick();
    controller.abort();
    await failure;
    const fresh = pso.prepareAsync(ia, descriptors());
    await tick();
    expect(native.createRenderPipelineAsync).toHaveBeenCalledTimes(2);
    jobs[0].resolve(pipeline('abandoned'));
    await tick();
    expect(pso.gpuPipelineState.nativePipeline).toBeUndefined();
    jobs[1].resolve(pipeline('fresh'));
    await expect(fresh).resolves.toMatchObject({ label: 'fresh' });
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'fresh' });
});

test('all-cancelled late rejection is consumed; existing validated slot and new owner remain independent', async () => {
    const { pso, ia, descriptors, native, jobs } = setup();
    const initial = pso.prepareAsync(ia, descriptors());
    await tick();
    jobs[0].resolve(pipeline('existing'));
    await initial;
    const other = { ...ia, samples: 1 };
    const controller = new AbortController(),
        otherController = new AbortController();
    const a = pso.prepareAsync(other, descriptors(), controller.signal),
        b = pso.prepareAsync(other, descriptors(), otherController.signal);
    const fa = expect(a).rejects.toMatchObject({ name: 'AbortError' }),
        fb = expect(b).rejects.toMatchObject({ name: 'AbortError' });
    await tick();
    controller.abort();
    otherController.abort();
    await Promise.all([fa, fb]);
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'existing' });
    const fresh = pso.prepareAsync(other, descriptors());
    await tick();
    expect(native.createRenderPipelineAsync).toHaveBeenCalledTimes(3);
    jobs[2].resolve(pipeline('new owner'));
    await fresh;
    jobs[1].reject(Error('abandoned native failure'));
    await tick();
    expect(pso.gpuPipelineState.nativePipeline).toMatchObject({ label: 'new owner' });
});
