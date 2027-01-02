import { createAirApp, director, gfx as g } from '/build/cocosair.module.js';
const app = await createAirApp({ canvas: document.querySelector('canvas'), renderer: 'webgpu' }),
    d = director.root.device,
    gpu = d.nativeDevice;
const owned = [],
    own = (x) => {
        owned.push(x);
        return x;
    };
const rows = [];
const stride = d.capabilities.uboOffsetAlignment;
const color = (r, g, b) => [r, g, b, 255];
const same = (a, b) => a?.every((x, i) => x === b[i]);
try {
    const root = own(
        d.createBuffer(
            new g.BufferInfo(
                g.BufferUsageBit.UNIFORM | g.BufferUsageBit.TRANSFER_DST,
                g.MemoryUsageBit.DEVICE,
                stride * 4,
                stride,
            ),
        ),
    );
    const view = own(d.createBuffer(new g.BufferViewInfo(root, stride, stride * 2)));
    const binding = new g.DescriptorSetLayoutBinding(
        0,
        g.DescriptorType.UNIFORM_BUFFER,
        1,
        g.ShaderStageFlagBit.FRAGMENT,
    );
    const layout = own(d.createDescriptorSetLayout(new g.DescriptorSetLayoutInfo([binding])));
    const set = own(d.createDescriptorSet(new g.DescriptorSetInfo(layout)));
    set.bindBuffer(0, view);
    set.update();
    set.prepare();
    const originalGroup = set.gpuDescriptorSet.bindGroup,
        originalHandle = root.gpuBuffer.gpuBuffer;
    const code = `
        @group(0) @binding(0) var<uniform> rgba:vec4<f32>;
        @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
            var p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
            return vec4f(p[i],0.,1.);
        }
        @fragment fn fs()->@location(0) vec4f {return rgba;}
    `;
    const module = gpu.createShaderModule({ code });
    const pipe = gpu.createRenderPipeline({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [set.gpuDescriptorSet.bindGroupLayout] }),
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
    });
    const target = gpu.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const draw = async () => {
        gpu.pushErrorScope('validation');
        const read = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        let pixel, error;
        try {
            set.prepare();
            const enc = gpu.createCommandEncoder(),
                pass = enc.beginRenderPass({
                    colorAttachments: [
                        { view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
                    ],
                });
            pass.setPipeline(pipe);
            pass.setBindGroup(0, set.gpuDescriptorSet.bindGroup);
            pass.draw(3);
            pass.end();
            enc.copyTextureToBuffer(
                { texture: target },
                { buffer: read, bytesPerRow: 256 },
                { width: 1, height: 1, depthOrArrayLayers: 1 },
            );
            gpu.queue.submit([enc.finish()]);
            await read.mapAsync(GPUMapMode.READ);
            pixel = Array.from(new Uint8Array(read.getMappedRange(), 0, 4));
        } catch (e) {
            error = String(e.message || e);
        } finally {
            read.destroy();
            const validation = await gpu.popErrorScope();
            if (validation) error = validation.message;
        }
        return { pixel, error };
    };
    const write = (offset, c) =>
        gpu.queue.writeBuffer(root.gpuBuffer.gpuBuffer, offset, new Float32Array(c.map((v) => v / 255)));
    write(stride, color(255, 0, 0));
    let measurement = await draw();
    rows.push({
        name: 'initial external uniform data',
        status: !measurement.error && same(measurement.pixel, color(255, 0, 0)) ? 'PASS' : 'FAIL',
        ...measurement,
    });
    write(stride, color(0, 255, 0));
    measurement = await draw();
    rows.push({
        name: 'same storage keeps bind group, latest external write visible',
        sameGroup: originalGroup === set.gpuDescriptorSet.bindGroup,
        status:
            !measurement.error &&
            same(measurement.pixel, color(0, 255, 0)) &&
            originalGroup === set.gpuDescriptorSet.bindGroup
                ? 'PASS'
                : 'FAIL',
        ...measurement,
    });
    root.resize(stride * 5);
    write(stride, color(0, 0, 255));
    measurement = await draw();
    rows.push({
        name: 'resized parent recreates native binding',
        parentChanged: originalHandle !== root.gpuBuffer.gpuBuffer,
        viewMatches: view.gpuBuffer.gpuBuffer === root.gpuBuffer.gpuBuffer,
        sameGroup: originalGroup === set.gpuDescriptorSet.bindGroup,
        status:
            !measurement.error &&
            same(measurement.pixel, color(0, 0, 255)) &&
            originalGroup !== set.gpuDescriptorSet.bindGroup
                ? 'PASS'
                : 'FAIL',
        ...measurement,
    });
    const nested = own(d.createBuffer(new g.BufferViewInfo(view, stride, 16)));
    write(stride * 2, color(255, 255, 0));
    set.bindBuffer(0, nested);
    set.update();
    measurement = await draw();
    rows.push({
        name: 'nested view preserves root-relative total offset',
        offset: nested.gpuBuffer.gpuOffset,
        status:
            !measurement.error &&
            same(measurement.pixel, color(255, 255, 0)) &&
            nested.gpuBuffer.gpuOffset === stride * 2
                ? 'PASS'
                : 'FAIL',
        ...measurement,
    });
    root.resize(stride);
    let rejection;
    try {
        set.prepare(true);
    } catch (e) {
        rejection = String(e.message || e);
    }
    rows.push({
        name: 'incompatible resized backing rejects stale view before submit',
        rejection,
        status: rejection?.includes('WEBGPU_BUFFER_VIEW_RANGE') ? 'PASS' : 'FAIL',
    });
    root.resize(stride * 5);
    write(stride * 2, color(255, 0, 255));
    measurement = await draw();
    rows.push({
        name: 'same view recovers when backing covers region again',
        status: !measurement.error && same(measurement.pixel, color(255, 0, 255)) ? 'PASS' : 'FAIL',
        ...measurement,
    });
    target.destroy();
    window.ktxReceipt = { backend: 'webgpu', stride, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend: 'webgpu', rows, failed: true };
} finally {
    for (const o of owned.reverse()) o.destroy();
    await app.close();
}
