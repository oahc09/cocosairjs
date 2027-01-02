import { prepareGpuParticlePipelines } from '../../src/air/rendering/gpu-particle-pipelines';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}
function setup() {
    const compile = deferred<void>(),
        loss = deferred<GPUDeviceLostInfo>();
    const module = {};
    const device = {
        lost: loss.promise,
        createShaderModule: jest.fn(() => module),
        createComputePipelineAsync: jest.fn(async (info: GPUComputePipelineDescriptor) => {
            await compile.promise;
            return { label: info.label };
        }),
        createRenderPipelineAsync: jest.fn(async (info: GPURenderPipelineDescriptor) => {
            await compile.promise;
            return { label: info.label };
        }),
    };
    return { compile, loss, device, native: device as unknown as GPUDevice };
}
test('same semantic/state key shares native compilation, independent subscribers promptly cancel', async () => {
    const { compile, device, native } = setup(),
        controller = new AbortController();
    const a = prepareGpuParticlePipelines(native, 'rgba8unorm', controller.signal),
        b = prepareGpuParticlePipelines(native, 'rgba8unorm');
    const cancelled = expect(a).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelled;
    expect(device.createComputePipelineAsync).toHaveBeenCalledTimes(3);
    expect(device.createRenderPipelineAsync).toHaveBeenCalledTimes(2);
    compile.resolve();
    const result = await b;
    expect(result).toHaveLength(5);
    const third = await prepareGpuParticlePipelines(native, 'rgba8unorm');
    expect(third).toEqual(result);
    expect(device.createShaderModule).toHaveBeenCalledTimes(2);
    await prepareGpuParticlePipelines(native, 'rgba8unorm-srgb');
    expect(device.createComputePipelineAsync).toHaveBeenCalledTimes(3);
    expect(device.createRenderPipelineAsync).toHaveBeenCalledTimes(4);
    expect(device.createShaderModule).toHaveBeenCalledTimes(2);
});
test('one native failure evicts only failed target; late abandoned rejection is consumed', async () => {
    const { compile, device, native } = setup();
    compile.resolve();
    await prepareGpuParticlePipelines(native, 'rgba8unorm');
    device.createRenderPipelineAsync.mockRejectedValueOnce(Error('controlled failure'));
    await expect(prepareGpuParticlePipelines(native, 'rgba16float')).rejects.toThrow('controlled failure');
    await expect(prepareGpuParticlePipelines(native, 'rgba16float')).resolves.toHaveLength(5);
    expect(device.createComputePipelineAsync).toHaveBeenCalledTimes(3);
    expect(device.createRenderPipelineAsync).toHaveBeenCalledTimes(6);
});
test('lost device settles pending callers irrespective of withheld native compile', async () => {
    const { compile, loss, native } = setup();
    const a = prepareGpuParticlePipelines(native, 'rgba8unorm');
    const failure = expect(a).rejects.toMatchObject({ code: 'AIR_E_GPU_PARTICLE_DEVICE' });
    await Promise.resolve();
    loss.resolve({ reason: 'destroyed', message: 'controlled device loss' });
    await failure;
    await expect(prepareGpuParticlePipelines(native, 'rgba8unorm')).rejects.toMatchObject({
        code: 'AIR_E_GPU_PARTICLE_DEVICE',
    });
    compile.resolve();
});
