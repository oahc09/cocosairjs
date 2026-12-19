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

const device = {
    nativeDevice: {
        queue: { writeBuffer: jest.fn() },
        limits: { maxBufferSize: 1024, maxStorageBufferBindingSize: 256 },
        createBuffer: jest.fn(({ size }) => ({ size, destroy: jest.fn() })),
    },
    memoryStatus: { bufferSize: 0 },
};
const makeBuffer = (size: number): WebGPUBuffer => {
    const buffer = new WebGPUBuffer();
    buffer.initialize(new BufferInfo(BufferUsageBit.STORAGE, MemoryUsageBit.DEVICE, size));
    return buffer;
};
beforeEach(() => {
    jest.spyOn(WebGPUDeviceManager, 'instance', 'get').mockReturnValue(device as never);
    (globalThis as any).GPUBufferUsage = { STORAGE: 128, COPY_DST: 8 };
    device.nativeDevice.createBuffer.mockClear();
    device.nativeDevice.queue.writeBuffer.mockClear();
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
    for (const [size, offset] of [[2, 4], [4, 2], [4, 18], [-1, 0], [3.5, 0], [4, -4], [4, 0.5]]) {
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
        buffer.gpuBuffer.gpuBuffer, 4, new Uint8Array([1, 2, 3, 4]),
    );
    buffer.update(source.subarray(1, 4));
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenLastCalledWith(
        buffer.gpuBuffer.gpuBuffer, 0, new Uint8Array([1, 2, 3, 0]),
    );
    buffer.update(source.subarray(1, 5), 4, 16);
    expect(buffer.size).toBe(20);
    expect(device.memoryStatus.bufferSize).toBe(20);
    expect(device.nativeDevice.queue.writeBuffer).toHaveBeenLastCalledWith(
        buffer.gpuBuffer.gpuBuffer, 16, new Uint8Array([1, 2, 3, 4]),
    );
    buffer.destroy();
});
