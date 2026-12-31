import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const d = cc.director.root.device,
    g = cc.gfx;
const bytes = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]);
const point = new g.SamplerInfo(g.Filter.POINT, g.Filter.POINT, g.Filter.NONE, g.Address.CLAMP, g.Address.CLAMP);
const linear = new g.SamplerInfo(g.Filter.LINEAR, g.Filter.LINEAR, g.Filter.NONE, g.Address.CLAMP, g.Address.CLAMP);
const info = () =>
    new g.TextureInfo(
        g.TextureType.TEX2D,
        g.TextureUsageBit.SAMPLED | g.TextureUsageBit.TRANSFER_DST,
        g.Format.RGBA8,
        2,
        2,
    );
const region = (layers = 1) => {
    const r = new g.BufferTextureCopy();
    r.texExtent.width = 2;
    r.texExtent.height = 2;
    r.texSubres.layerCount = layers;
    return r;
};
const same = (a, b, tolerance = 0) => a.every((x, i) => Math.abs(x - b[i]) <= tolerance);
const scope = () => {
    const s = cc.createSessionScope();
    s.activate();
    return s;
};
const scopes = [];
const sources = [];
async function sampleGL(lease) {
    const gl = d.gl,
        program = gl.createProgram(),
        fb = gl.createFramebuffer(),
        target = gl.createTexture();
    let vs, fs;
    try {
        function shader(t, code) {
            const s = gl.createShader(t);
            gl.shaderSource(s, code);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
            gl.attachShader(program, s);
            return s;
        }
        vs = shader(
            gl.VERTEX_SHADER,
            '#version 300 es\nconst vec2 p[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));void main(){gl_Position=vec4(p[gl_VertexID],0.,1.);}',
        );
        fs = shader(
            gl.FRAGMENT_SHADER,
            '#version 300 es\nprecision highp float;uniform sampler2D tex;out vec4 col;void main(){col=textureLod(tex,vec2(.4,.4),0.);}',
        );
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, target);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
        gl.bindTexture(gl.TEXTURE_2D, lease.texture.gpuTexture.glTexture);
        gl.bindSampler(0, lease.sampler.gpuSampler.getGLSampler(d, 0, 0));
        gl.useProgram(program);
        gl.uniform1i(gl.getUniformLocation(program, 'tex'), 0);
        gl.disable(gl.BLEND);
        gl.disable(gl.DITHER);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);
        gl.colorMask(true, true, true, true);
        gl.viewport(0, 0, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const p = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
        const error = gl.getError();
        if (error) throw Error('GL ' + error);
        return Array.from(p);
    } finally {
        gl.bindSampler(0, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteTexture(target);
        gl.deleteFramebuffer(fb);
        gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
    }
}
async function sampleGPU(lease) {
    const gpu = d.nativeDevice,
        target = gpu.createTexture({
            size: [1, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        }),
        read = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const code = `@group(0) @binding(0) var tex:texture_2d<f32>;@group(0) @binding(1) var samp:sampler;
        @vertex fn vs(@builtin(vertex_index)i:u32)->@builtin(position) vec4f{var p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);}
        @fragment fn fs()->@location(0) vec4f{return textureSampleLevel(tex,samp,vec2f(.4,.4),0.);}`;
        const m = gpu.createShaderModule({ code }),
            pipe = gpu.createRenderPipeline({
                layout: 'auto',
                vertex: { module: m, entryPoint: 'vs' },
                fragment: { module: m, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
            });
        const bind = gpu.createBindGroup({
            layout: pipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: lease.texture.getNativeTextureView() },
                { binding: 1, resource: lease.sampler.createGPUSampler(1) },
            ],
        });
        const enc = gpu.createCommandEncoder(),
            pass = enc.beginRenderPass({
                colorAttachments: [
                    { view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
                ],
            });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bind);
        pass.draw(3);
        pass.end();
        enc.copyTextureToBuffer(
            { texture: target },
            { buffer: read, bytesPerRow: 256 },
            { width: 1, height: 1, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        return Array.from(new Uint8Array(read.getMappedRange(), 0, 4));
    } finally {
        read.destroy();
        target.destroy();
    }
}
const sample = d.gl ? sampleGL : sampleGPU,
    rows = [];
try {
    d.nativeDevice?.pushErrorScope('validation');
    const before = d.memoryStatus.textureSize;
    const a = scope(),
        b = scope();
    scopes.push(a, b);
    const s = cc.createAirSharedTexture(d, info(), a);
    sources.push(s);
    s.upload([bytes], [region()]);
    const x = s.acquire({ scope: a, sampler: point }),
        y = s.acquire({ scope: b, sampler: linear });
    const near = await sample(x),
        smooth = await sample(y);
    rows.push({
        name: 'one source distinct samplers',
        near,
        smooth,
        allocationDelta: d.memoryStatus.textureSize - before,
        status:
            x.texture === y.texture &&
            x.sampler !== y.sampler &&
            same(near, [255, 0, 0, 255], 1) &&
            same(smooth, [148, 77, 54, 255], 2) &&
            d.memoryStatus.textureSize - before === 16
                ? 'PASS'
                : 'FAIL',
    });
    const ar = await a.dispose();
    const retained = await sample(y);
    rows.push({
        name: 'release source and first scope while other consumer draws',
        scope: ar.status,
        state: s.state,
        pixel: retained,
        status:
            ar.status === 'released' && same(retained, smooth) && !s.state.destroyed && s.state.leases === 1
                ? 'PASS'
                : 'FAIL',
    });
    const br = await b.dispose();
    rows.push({
        name: 'last consumer releases allocation',
        scope: br.status,
        state: s.state,
        memoryDelta: d.memoryStatus.textureSize - before,
        status:
            br.status === 'released' && s.state.destroyed && d.memoryStatus.textureSize === before ? 'PASS' : 'FAIL',
    });
    if (backend === 'webgpu') {
        const desc = info();
        desc.type = g.TextureType.TEX2D_ARRAY;
        desc.layerCount = 2;
        const sa = cc.createAirSharedTexture(d, desc);
        sources.push(sa);
        const blue = new Uint8Array(16);
        for (let i = 0; i < 16; i += 4) blue.set([0, 0, 255, 255], i);
        sa.upload([bytes, blue], [region(2)]);
        const v0 = sa.acquire({ sampler: point, view: { baseLevel: 0, levelCount: 1, baseLayer: 0, layerCount: 1 } }),
            v1 = sa.acquire({ sampler: point, view: { baseLevel: 0, levelCount: 1, baseLayer: 1, layerCount: 1 } });
        const p0 = await sample(v0),
            p1 = await sample(v1);
        sa.release();
        v0.release();
        const still = await sample(v1);
        v1.release();
        rows.push({
            name: 'actual array layer views share parent lifetime',
            p0,
            p1,
            still,
            status:
                same(p0, [255, 0, 0, 255]) &&
                same(p1, [0, 0, 255, 255]) &&
                same(still, p1) &&
                sa.state.destroyed &&
                d.memoryStatus.textureSize === before
                    ? 'PASS'
                    : 'FAIL',
        });
    } else {
        const s = cc.createAirSharedTexture(d, info());
        sources.push(s);
        let error;
        try {
            s.acquire({ view: { baseLevel: 0, levelCount: 1, baseLayer: 0, layerCount: 1 } });
        } catch (e) {
            error = e.code;
        }
        s.release();
        rows.push({
            name: 'WebGL explicit sampling subset is not silently emulated',
            error,
            status: error === 'AIR_E_TEXTURE_LEASE_VIEW_UNSUPPORTED' ? 'PASS' : 'FAIL',
        });
    }
    for (let i = 0; i < 105; i++) {
        const a = scope(),
            b = scope(),
            s = cc.createAirSharedTexture(d, info(), a);
        s.upload([bytes], [region()]);
        s.acquire({ scope: a });
        s.acquire({ scope: b, sampler: point });
        await a.dispose();
        await b.dispose();
        if (i >= 5 && d.memoryStatus.textureSize !== before) throw Error('retained engine texture bytes at ' + i);
    }
    rows.push({
        name: '100 measured owner release cycles after 5 warmup',
        cycles: 100,
        textureBytes: d.memoryStatus.textureSize,
        baseline: before,
        status: d.memoryStatus.textureSize === before ? 'PASS' : 'FAIL',
    });
    const validation = await d.nativeDevice?.popErrorScope();
    if (validation) throw Error(validation.message);
    window.ktxReceipt = { backend, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend, rows, failed: true };
} finally {
    for (const sc of scopes.reverse()) await sc.dispose();
    for (const source of sources.reverse()) source.release();
    await app.close();
}
