import { WebGPUBuffer } from '../../src/cocos/gfx/webgpu/webgpu-buffer';
import { BufferViewInfo, BufferUsageBit, MemoryUsageBit } from '../../src/cocos/gfx';

function parent() {
    // The actual view initializer/getters are under test. The root's native
    // storage identity is controlled deterministically here, with browser
    // render proof in the associated real GPU fixture.
    const root = new WebGPUBuffer();
    const metadata = {
        usage: BufferUsageBit.UNIFORM,
        memUsage: MemoryUsageBit.DEVICE,
        size: 1024,
        stride: 256,
        buffer: null,
        indirects: [],
        gpuTarget: 1,
        gpuOffset: 0,
        flags: 0,
        drawIndirectByIndex: false,
        gpuBuffer: { id: 'first' },
    };
    const owner = root as unknown as {
        _usage: number;
        _memUsage: number;
        _size: number;
        _stride: number;
        _flags: number;
        _gpuBuffer: typeof metadata | null;
    };
    Object.assign(owner, {
        _usage: metadata.usage,
        _memUsage: metadata.memUsage,
        _size: metadata.size,
        _stride: metadata.stride,
        _flags: 0,
        _gpuBuffer: metadata,
    });
    return { root, metadata, owner };
}
test('even held view metadata observes replacement storage and nested total offset', () => {
    const { root, metadata } = parent();
    const view = new WebGPUBuffer(),
        nested = new WebGPUBuffer();
    view.initialize(new BufferViewInfo(root, 256, 512));
    nested.initialize(new BufferViewInfo(view, 256, 16));
    const held = nested.gpuBuffer;
    expect(held.gpuOffset).toBe(512);
    expect(held.gpuBuffer).toBe(metadata.gpuBuffer);
    metadata.gpuBuffer = { id: 'second' };
    expect(held.gpuBuffer).toBe(metadata.gpuBuffer);
    expect(held.gpuOffset).toBe(512);
    nested.destroy();
    expect(() => held.gpuBuffer).toThrow('WEBGPU_BUFFER_VIEW_INVALID');
    view.destroy();
});
test('view detects incompatible backing shrink, recovers on grow, rejects destruction', () => {
    const { root, metadata, owner } = parent();
    const view = new WebGPUBuffer();
    view.initialize(new BufferViewInfo(root, 256, 512));
    metadata.size = 256;
    expect(() => view.gpuBuffer.gpuBuffer).toThrow('WEBGPU_BUFFER_VIEW_RANGE');
    metadata.size = 1024;
    metadata.gpuBuffer = { id: 'recovered' };
    expect(view.gpuBuffer.gpuBuffer).toBe(metadata.gpuBuffer);
    owner._gpuBuffer = null;
    expect(() => view.gpuBuffer.gpuBuffer).toThrow('WEBGPU_BUFFER_VIEW_PARENT_INVALID');
    view.destroy();
});
