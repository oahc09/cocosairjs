import {
    BufferInfo,
    BufferUsageBit,
    BufferViewInfo,
    DescriptorSetLayoutBinding,
    DescriptorType,
    MemoryUsageBit,
} from '../../src/cocos/gfx/base/define';
import { WebGPUBuffer } from '../../src/cocos/gfx/webgpu/webgpu-buffer';
import { WebGPUDescriptorSet } from '../../src/cocos/gfx/webgpu/webgpu-descriptor-set';
import { WebGPUDeviceManager } from '../../src/cocos/gfx/webgpu/define';
import { beginWebGPUResourceUse } from '../../src/air/rendering/webgpu-resource-lifetime';

const copyBufferToBuffer = jest.fn();
const command = {};
const finish = jest.fn(() => command);

const device = {
    nativeDevice: {
        queue: { writeBuffer: jest.fn(), submit: jest.fn() },
        createCommandEncoder: jest.fn(() => ({ copyBufferToBuffer, finish })),
        limits: { maxBufferSize: 1024, maxStorageBufferBindingSize: 256 },
        createBuffer: jest.fn(({ size }) => ({ size, destroy: jest.fn() })),
    },
    memoryStatus: { bufferSize: 0 },
};
const makeBuffer = (size: number, usage = BufferUsageBit.STORAGE): WebGPUBuffer => {
    const buffer = new WebGPUBuffer();
    buffer.initialize(new BufferInfo(usage, MemoryUsageBit.DEVICE, size));
    return buffer;
};
beforeEach(() => {
    jest.spyOn(WebGPUDeviceManager, 'instance', 'get').mockReturnValue(device as never);
    (globalThis as any).GPUBufferUsage = { STORAGE: 128, COPY_SRC: 4, COPY_DST: 8, INDIRECT: 256 };
    device.nativeDevice.createBuffer.mockClear();
    device.nativeDevice.queue.writeBuffer.mockClear();
    device.nativeDevice.queue.submit.mockClear();
    device.nativeDevice.createCommandEncoder.mockClear();
    copyBufferToBuffer.mockClear();
    finish.mockClear();
    device.memoryStatus.bufferSize = 0;
});
afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as any).GPUBufferUsage;
});

test('rejects oversized allocation and keeps the original buffer on a rejected resize', () => {
    expect(() => makeBuffer(1028)).toThrow(expect.objectContaining({ code: 'WEBGPU_BUFFER_SIZE_LIMIT', limit: 1024 }));
    expect(device.nativeDevice.createBuffer).not.toHaveBeenCalled();
    const buffer = makeBuffer(1024);
    const original = buffer.gpuBuffer.gpuBuffer;
    expect(() => buffer.resize(1028)).toThrow(expect.objectContaining({ code: 'WEBGPU_BUFFER_SIZE_LIMIT' }));
    expect(buffer.size).toBe(1024);
    expect(buffer.gpuBuffer.gpuBuffer).toBe(original);
    expect(original!.destroy).not.toHaveBeenCalled();
    expect(device.memoryStatus.bufferSize).toBe(1024);
    expect(device.nativeDevice.createBuffer).toHaveBeenCalledTimes(1);
    buffer.resize(512);
    expect(original!.destroy).toHaveBeenCalledTimes(1);
    expect(device.memoryStatus.bufferSize).toBe(512);
    buffer.destroy();
    expect(device.memoryStatus.bufferSize).toBe(0);
});

test('rejects a whole storage range and admits aligned chunks of the same native buffer', () => {
    const owner = makeBuffer(768);
    const descriptor = new WebGPUDescriptorSet() as any;
    descriptor._gpuDescriptorSet = { gpuDescriptors: [] };
    const binding = new DescriptorSetLayoutBinding(0, DescriptorType.STORAGE_BUFFER);
    expect(() => descriptor._bindBufferEntry(binding, owner)).toThrow(
        expect.objectContaining({ code: 'WEBGPU_STORAGE_BINDING_SIZE_LIMIT', binding: 0, size: 768, limit: 256 }),
    );
    expect(descriptor._bindGroupEntries.size).toBe(0);
    for (const offset of [0, 256, 512]) {
        const view = new WebGPUBuffer();
        view.initialize(new BufferViewInfo(owner, offset, 256));
        descriptor._bindBufferEntry(binding, view);
        expect(descriptor._bindGroupEntries.get(0).resource).toEqual({
            buffer: owner.gpuBuffer.gpuBuffer,
            size: 256,
            offset,
        });
        view.destroy();
    }
    expect(device.nativeDevice.createBuffer).toHaveBeenCalledTimes(1);
    expect(owner.gpuBuffer.gpuBuffer!.destroy).not.toHaveBeenCalled();
    owner.destroy();
});

test('rejects invalid byte ranges before changing a WebGPU buffer', () => {
    const buffer = makeBuffer(16);
    const native = buffer.gpuBuffer.gpuBuffer;
    const source = new Uint8Array([1, 2, 3, 4]);
    for (const [size, offset] of [
        [2, 4],
        [4, 2],
        [4, 18],
        [-1, 0],
        [3.5, 0],
        [4, -4],
        [4, 0.5],
    ]) {
        expect(() => buffer.update(source, size, offset)).toThrow('WEBGPU_BUFFER_UPDATE_RANGE');
        expect(buffer.hasChange).toBe(false);
        expect(buffer.size).toBe(16);
        expect(buffer.gpuBuffer.gpuBuffer).toBe(native);
        expect(device.memoryStatus.bufferSize).toBe(16);
        expect(device.nativeDevice.createBuffer).toHaveBeenCalledTimes(1);
        expect(device.nativeDevice.queue.writeBuffer).not.toHaveBeenCalled();
    }
    buffer.update(source, 4, 4);
    expect(() => buffer.update(source, 2, 4)).toThrow('WEBGPU_BUFFER_UPDATE_RANGE');
    expect(buffer.hasChange).toBe(true);
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenCalledTimes(1);
    buffer.destroy();
});

test('keeps aligned subviews, valid resize, and implicit WebGPU tail padding', () => {
    const buffer = makeBuffer(16);
    const source = new Uint8Array([99, 1, 2, 3, 4, 88]);
    buffer.update(source.subarray(1, 5), 4, 4);
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenLastCalledWith(
        buffer.gpuBuffer.gpuBuffer,
        4,
        new Uint8Array([1, 2, 3, 4]),
    );
    buffer.update(source.subarray(1, 4));
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenLastCalledWith(
        buffer.gpuBuffer.gpuBuffer,
        0,
        new Uint8Array([1, 2, 3, 0]),
    );
    buffer.update(source.subarray(1, 5), 4, 16);
    expect(buffer.size).toBe(20);
    expect(device.memoryStatus.bufferSize).toBe(20);
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenLastCalledWith(
        buffer.gpuBuffer.gpuBuffer,
        16,
        new Uint8Array([1, 2, 3, 4]),
    );
    buffer.destroy();
});

test('copies retained GPU-only bytes to a larger owner allocation without a CPU upload or old-buffer eviction', () => {
    const source = makeBuffer(16, BufferUsageBit.STORAGE | BufferUsageBit.TRANSFER_SRC);
    const target = makeBuffer(32);
    const old = source.gpuBuffer.gpuBuffer!;
    const next = target.gpuBuffer.gpuBuffer!;
    source.update(new Uint8Array([11, 22, 33, 44]), 4, 4);
    const uploads = device.nativeDevice.queue.writeBuffer.mock.calls.length;
    target.copyFrom(source, 8, 4, 12);
    expect(copyBufferToBuffer).toHaveBeenCalledTimes(1);
    expect(copyBufferToBuffer).toHaveBeenCalledWith(old, 4, next, 12, 8);
    expect(device.nativeDevice.queue.submit).toHaveBeenCalledWith([command]);
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenCalledTimes(uploads);
    expect(source.size).toBe(16);
    expect(target.size).toBe(32);
    expect(target.hasChange).toBe(true);
    expect(old.destroy).not.toHaveBeenCalled();
    expect(device.memoryStatus.bufferSize).toBe(48);
    source.destroy();
    source.destroy();
    expect(old.destroy).toHaveBeenCalledTimes(1);
    expect(device.memoryStatus.bufferSize).toBe(32);
    target.destroy();
    expect(device.memoryStatus.bufferSize).toBe(0);
});

test('rejects invalid ranges, aliases, missing usages and views before submission', () => {
    const source = makeBuffer(16, BufferUsageBit.STORAGE | BufferUsageBit.TRANSFER_SRC);
    const target = makeBuffer(32);
    const missingSource = makeBuffer(16);
    const indirect = makeBuffer(16, BufferUsageBit.INDIRECT | BufferUsageBit.TRANSFER_SRC);
    const view = new WebGPUBuffer();
    view.initialize(new BufferViewInfo(source, 0, 8));
    for (const [count, sourceOffset, destinationOffset] of [
        [0, 0, 0],
        [2, 0, 0],
        [4, 2, 0],
        [4, 0, 2],
        [20, 0, 0],
        [8, 12, 0],
        [8, 0, 28],
        [4, -4, 0],
        [NaN, 0, 0],
        [4, 0, Infinity],
    ])
        expect(() => target.copyFrom(source, count, sourceOffset, destinationOffset)).toThrow(
            'WEBGPU_BUFFER_COPY_RANGE',
        );
    expect(() => source.copyFrom(source, 4)).toThrow('WEBGPU_BUFFER_COPY_ALIAS');
    expect(() => target.copyFrom(missingSource, 4)).toThrow('WEBGPU_BUFFER_COPY_USAGE');
    expect(() => target.copyFrom(indirect, 4)).toThrow('WEBGPU_BUFFER_COPY_RESOURCE');
    expect(() => target.copyFrom(view, 4)).toThrow('WEBGPU_BUFFER_COPY_RESOURCE');
    expect(() => view.copyFrom(source, 4)).toThrow('WEBGPU_BUFFER_COPY_RESOURCE');
    view.destroy();
    indirect.destroy();
    missingSource.destroy();
    source.destroy();
    expect(() => target.copyFrom(source, 4)).toThrow('WEBGPU_BUFFER_COPY_RESOURCE');
    expect(device.nativeDevice.createCommandEncoder).not.toHaveBeenCalled();
    expect(device.nativeDevice.queue.submit).not.toHaveBeenCalled();
    expect(target.hasChange).toBe(false);
    target.destroy();
});

test('copy requires a submitted-work boundary and retires on the original device', () => {
    const source = makeBuffer(16, BufferUsageBit.STORAGE | BufferUsageBit.TRANSFER_SRC);
    const target = makeBuffer(32);
    const old = source.gpuBuffer.gpuBuffer!;
    const release = beginWebGPUResourceUse(device.nativeDevice);
    try {
        expect(() => target.copyFrom(source, 4)).toThrow('WEBGPU_BUFFER_COPY_PENDING_USE');
        expect(device.nativeDevice.queue.submit).not.toHaveBeenCalled();
    } finally {
        release();
    }
    target.copyFrom(source, 4);
    expect(device.nativeDevice.queue.submit).toHaveBeenCalledTimes(1);
    const another = { nativeDevice: { ...device.nativeDevice }, memoryStatus: { bufferSize: 0 } };
    jest.spyOn(WebGPUDeviceManager, 'instance', 'get').mockReturnValue(another as never);
    const foreign = makeBuffer(16);
    expect(() => foreign.copyFrom(source, 4)).toThrow('WEBGPU_BUFFER_COPY_OWNER');
    expect(device.nativeDevice.queue.submit).toHaveBeenCalledTimes(1);
    const ownerRelease = beginWebGPUResourceUse(device.nativeDevice);
    try {
        source.destroy();
        expect(old.destroy).not.toHaveBeenCalled();
        expect(device.memoryStatus.bufferSize).toBe(32);
        expect(another.memoryStatus.bufferSize).toBe(16);
    } finally {
        ownerRelease();
    }
    expect(old.destroy).toHaveBeenCalledTimes(1);
    target.destroy();
    foreign.destroy();
    expect(device.memoryStatus.bufferSize).toBe(0);
    expect(another.memoryStatus.bufferSize).toBe(0);
});
