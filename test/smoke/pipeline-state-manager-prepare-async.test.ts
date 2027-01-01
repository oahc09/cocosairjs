import { PipelineStateManager } from '../../src/cocos/rendering/pipeline-state-manager';
import { API, DescriptorType, Format, SampleCount } from '../../src/cocos/gfx/base/define';
import { SEPARATE_SAMPLER_BINDING_OFFSET } from '../../src/cocos/gfx/webgpu/webgpu-commands';
import type { Device, DescriptorSet, Framebuffer, InputAssembler, RenderPass, Shader } from '../../src/cocos/gfx';
import type { Pass } from '../../src/cocos/render-scene/core/pass';

function deferred<T>() {
    let resolve!: (v: T) => void, reject!: (error: unknown) => void;
    const promise = new Promise<T>((r, j) => {
        resolve = r;
        reject = j;
    });
    return { promise, resolve, reject };
}
let serial = 1000;
function setup(samples = SampleCount.X1) {
    const pending = deferred<unknown>();
    const native = { label: 'prepared' };
    const pso = { prepareAsync: jest.fn((_ia, _sets, _signal) => pending.promise) };
    const device = { gfxAPI: API.WEBGPU, createPipelineState: jest.fn(() => pso) };
    const set = (resource: Record<string, unknown>, descriptorType: DescriptorType) => {
        const layout = { bindingIndices: [0], bindings: [{ descriptorType }] };
        return {
            layout,
            getBuffer: () => resource.buffer,
            getTexture: () => resource.texture,
            getSampler: () => resource.sampler,
        };
    };
    const globalResource: Record<string, unknown> = { texture: { format: Format.R32F }, sampler: {} },
        materialResource: Record<string, unknown> = { buffer: {} },
        localResource: Record<string, unknown> = { buffer: {} };
    const global = set(globalResource, DescriptorType.SAMPLER_TEXTURE),
        material = set(materialResource, DescriptorType.UNIFORM_BUFFER),
        local = set(localResource, DescriptorType.UNIFORM_BUFFER);
    const sourceBinding = (descriptorType: DescriptorType) => ({ binding: 0, count: 1, descriptorType });
    const pass = {
        hash: ++serial,
        descriptorSet: material,
        pipelineLayout: {
            setLayouts: [
                { bindings: [sourceBinding(DescriptorType.SAMPLER_TEXTURE)] },
                { bindings: [sourceBinding(DescriptorType.UNIFORM_BUFFER)] },
                { bindings: [sourceBinding(DescriptorType.UNIFORM_BUFFER)] },
            ],
        },
    };
    const shader = {
        typedID: ++serial,
        gpuShader: {
            bindings: new Map([
                [0, [0, SEPARATE_SAMPLER_BINDING_OFFSET]],
                [1, [0]],
                [2, [0]],
            ]),
        },
    };
    const renderPass = {
        hash: ++serial,
        subPasses: [],
        colorAttachments: [{ format: Format.RGBA16F, sampleCount: samples }],
        depthStencilAttachment: { format: Format.DEPTH_STENCIL, sampleCount: samples },
    };
    const color = {
        format: Format.RGBA16F,
        samples,
        gpuTexture: {},
        resolveTex: samples > 1 ? { gpuTexture: {} } : null,
    };
    const depth = { format: Format.DEPTH_STENCIL, samples, gpuTexture: {} };
    const framebuffer = {
        renderPass,
        gpuFramebuffer: { isOffscreen: true, gpuColorTextures: [color], gpuDepthStencilTexture: depth },
    };
    const ia = { attributesHash: ++serial, attributes: [], gpuInputAssembler: { samples: 1 } };
    const args = [
        device as unknown as Device,
        pass as unknown as Pass,
        shader as unknown as Shader,
        framebuffer as unknown as Framebuffer,
        ia as unknown as InputAssembler,
        global as unknown as DescriptorSet,
        local as unknown as DescriptorSet,
    ] as const;
    return {
        pending,
        native,
        pso,
        device,
        pass,
        shader,
        framebuffer,
        renderPass,
        color,
        depth,
        ia,
        global,
        material,
        local,
        globalResource,
        materialResource,
        localResource,
        args,
    };
}

test('cold explicit packet populates exact normal PSO cache, with actual sources and framebuffer samples', async () => {
    const f = setup(SampleCount.X4),
        controller = new AbortController();
    let done = false;
    const result = PipelineStateManager.prepareRenderPipelineStateAsync(...f.args, controller.signal).then((v) => {
        done = true;
        return v;
    });
    expect(f.device.createPipelineState).toHaveBeenCalledTimes(1);
    expect(f.device.createPipelineState.mock.calls[0][0]).toMatchObject({
        renderPass: f.renderPass,
        shader: f.shader,
        pipelineLayout: f.pass.pipelineLayout,
    });
    expect(f.pso.prepareAsync).toHaveBeenCalledWith({ samples: 4 }, [f.global, f.material, f.local], controller.signal);
    const normal = PipelineStateManager.getOrCreatePipelineState(
        f.args[0],
        f.args[1],
        f.args[2],
        f.renderPass as unknown as RenderPass,
        f.args[4],
    );
    expect(normal).toBe(f.pso);
    expect(f.ia.gpuInputAssembler.samples).toBe(1); // live shared IA is unmodified
    await Promise.resolve();
    expect(done).toBe(false);
    f.pending.resolve(f.native);
    await expect(result).resolves.toBe(normal);
    expect(f.device.createPipelineState).toHaveBeenCalledTimes(1);
});

test('late missing real active global shadow texture and sampler are not ready', async () => {
    const f = setup();
    delete f.globalResource.texture;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...f.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_BINDINGS',
    );
    f.globalResource.texture = { format: Format.R32F };
    delete f.globalResource.sampler;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...f.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_BINDINGS',
    );
    expect(f.device.createPipelineState).not.toHaveBeenCalled();
});

test('actual target format/sample/resolve/depth mismatches reject rather than warm another pass', async () => {
    const a = setup();
    a.color.format = Format.RGBA8;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...a.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_TARGET',
    );
    const b = setup(SampleCount.X4);
    b.color.resolveTex = null;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...b.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_TARGET',
    );
    const c = setup();
    c.depth.samples = SampleCount.X4;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...c.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_TARGET',
    );
    const d = setup();
    d.framebuffer.gpuFramebuffer.isOffscreen = false;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...d.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_PACKET',
    );
    for (const f of [a, b, c, d]) expect(f.device.createPipelineState).not.toHaveBeenCalled();
});

test('real binding or native attachment changes while awaiting invalidate explicit receipt', async () => {
    const a = setup(),
        ready = PipelineStateManager.prepareRenderPipelineStateAsync(...a.args);
    const stale = expect(ready).rejects.toThrow('AIR_E_PIPELINE_PREPARE_PACKET_STALE');
    a.globalResource.texture = { format: Format.RGBA8 };
    a.pending.resolve(a.native);
    await stale;
    const b = setup(),
        second = PipelineStateManager.prepareRenderPipelineStateAsync(...b.args);
    const obsolete = expect(second).rejects.toThrow('AIR_E_PIPELINE_PREPARE_PACKET_STALE');
    b.color.gpuTexture = {};
    b.pending.resolve(b.native);
    await obsolete;
});

test('driver rejection remains failure; cancelled admission and unsupported backend do not create a PSO', async () => {
    const f = setup(),
        failure = PipelineStateManager.prepareRenderPipelineStateAsync(...f.args);
    const rejected = expect(failure).rejects.toThrow('native validation');
    f.pending.reject(Error('native validation'));
    await rejected;
    const a = setup(),
        controller = new AbortController();
    controller.abort();
    await expect(
        PipelineStateManager.prepareRenderPipelineStateAsync(...a.args, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    const b = setup();
    b.device.gfxAPI = API.WEBGL2;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...b.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_BACKEND',
    );
    expect(a.device.createPipelineState).not.toHaveBeenCalled();
    expect(b.device.createPipelineState).not.toHaveBeenCalled();
});

test('unknown active binding and unsupported subpass do not claim explicit packet readiness', async () => {
    const a = setup();
    a.global.layout.bindingIndices[0] = -1;
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...a.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_BINDINGS',
    );
    const b = setup();
    (b.renderPass.subPasses as unknown[]).push({});
    await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...b.args)).rejects.toThrow(
        'AIR_E_PIPELINE_PREPARE_TARGET',
    );
    expect(a.device.createPipelineState).not.toHaveBeenCalled();
    expect(b.device.createPipelineState).not.toHaveBeenCalled();
});

test.each(['unknown-base', 'invalid-sampler-offset', 'unsupported-group'])(
    'every reflected GPU binding must match a declared and concrete resource: %s',
    async (kind) => {
        const f = setup();
        if (kind === 'unknown-base') f.shader.gpuShader.bindings.set(0, [0, SEPARATE_SAMPLER_BINDING_OFFSET, 9]);
        if (kind === 'invalid-sampler-offset') f.shader.gpuShader.bindings.set(1, [SEPARATE_SAMPLER_BINDING_OFFSET]);
        if (kind === 'unsupported-group') f.shader.gpuShader.bindings.set(3, [0]);
        f.pending.resolve(f.native); // a false admission from old source completes, not a hanging test
        await expect(PipelineStateManager.prepareRenderPipelineStateAsync(...f.args)).rejects.toThrow(
            'AIR_E_PIPELINE_PREPARE_BINDINGS',
        );
        expect(f.device.createPipelineState).not.toHaveBeenCalled();
    },
);

test.each(['color', 'resolve', 'depth'])(
    'live framebuffer replacing its %s attachment invalidates pending receipt',
    async (change) => {
        const f = setup(SampleCount.X4);
        const p = PipelineStateManager.prepareRenderPipelineStateAsync(...f.args);
        const stale = expect(p).rejects.toThrow('AIR_E_PIPELINE_PREPARE_PACKET_STALE');
        const frame = f.framebuffer.gpuFramebuffer;
        if (change === 'color') frame.gpuColorTextures = [{ ...f.color, gpuTexture: {} }];
        if (change === 'resolve') f.color.resolveTex = { gpuTexture: {} };
        if (change === 'depth') frame.gpuDepthStencilTexture = { ...f.depth, gpuTexture: {} };
        f.pending.resolve(f.native);
        await stale;
    },
);
