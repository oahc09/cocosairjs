// Use actual engine upload + native shader readback, no generated fallback or mock device.
import { createAirApp, createAirRawASTCTexture, director } from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend');
const app = await createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const d = director.root.device;
const nativeASTC = d.gl
    ? d.gl.getSupportedExtensions().includes('WEBGL_compressed_texture_astc')
    : d.nativeDevice.features.has('texture-compression-astc');
const cases = [
    ['color-aligned-4x4', 'linear'],
    ['color-aligned-4x4', 'srgb'],
    ['color-5x4', 'linear'],
];
const must = (v, msg) => {
    if (!v) throw Error(msg);
};
function glSample(t) {
    const gl = d.gl,
        program = gl.createProgram(),
        f = gl.createFramebuffer(),
        out = gl.createTexture();
    let vs, fs;
    try {
        const shader = (kind, src) => {
            const s = gl.createShader(kind);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            must(gl.getShaderParameter(s, gl.COMPILE_STATUS), gl.getShaderInfoLog(s));
            gl.attachShader(program, s);
            return s;
        };
        vs = shader(
            gl.VERTEX_SHADER,
            '#version 300 es\nconst vec2 p[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));void main(){gl_Position=vec4(p[gl_VertexID],0.,1.);}',
        );
        fs = shader(
            gl.FRAGMENT_SHADER,
            '#version 300 es\nprecision highp float;uniform sampler2D tex;out vec4 col;void main(){col=texelFetch(tex,ivec2(0),0);}',
        );
        gl.linkProgram(program);
        must(gl.getProgramParameter(program, gl.LINK_STATUS), gl.getProgramInfoLog(program));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, out);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
        must(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'ASTC sample target');
        gl.bindTexture(gl.TEXTURE_2D, t.gpuTexture.glTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.useProgram(program);
        gl.uniform1i(gl.getUniformLocation(program, 'tex'), 0);
        gl.disable(gl.BLEND);
        gl.disable(gl.DITHER);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.CULL_FACE);
        gl.colorMask(true, true, true, true);
        gl.viewport(0, 0, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const v = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, v);
        must(gl.getError() === 0, 'GL sample error');
        return Array.from(v);
    } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(f);
        gl.deleteTexture(out);
        gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
    }
}
async function gpuSample(t) {
    const gpu = d.nativeDevice;
    const buffer = gpu.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const reader = gpu.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const code =
            '@group(0) @binding(0) var tex:texture_2d<f32>;@group(0) @binding(1) var<storage,read_write> out:vec4<f32>;@compute @workgroup_size(1) fn main(){out=textureLoad(tex,vec2<i32>(0),0);}';
        const layout = gpu.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
            ],
        });
        const pipeline = gpu.createComputePipeline({
            layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
            compute: { module: gpu.createShaderModule({ code }), entryPoint: 'main' },
        });
        const bind = gpu.createBindGroup({
            layout,
            entries: [
                { binding: 0, resource: t.gpuTexture.gpuTexture.createView() },
                { binding: 1, resource: { buffer } },
            ],
        });
        const enc = gpu.createCommandEncoder(),
            pass = enc.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bind);
        pass.dispatchWorkgroups(1);
        pass.end();
        enc.copyBufferToBuffer(buffer, 0, reader, 0, 16);
        gpu.queue.submit([enc.finish()]);
        await reader.mapAsync(GPUMapMode.READ);
        return Array.from(new Float32Array(reader.getMappedRange()), (v) => Math.round(v * 255));
    } finally {
        reader.destroy();
        buffer.destroy();
    }
}
const rows = [];
try {
    for (const [name, colorSpace] of cases) {
        let t, status, detail, pixels;
        d.nativeDevice?.pushErrorScope('validation');
        try {
            const source = new Uint8Array(await (await fetch('/fixture/' + name + '.astc')).arrayBuffer());
            t = createAirRawASTCTexture(d, source, colorSpace);
            pixels = d.gl ? glSample(t) : await gpuSample(t);
            const wanted = colorSpace === 'linear' ? [64, 128, 192, 255] : [13, 55, 134, 255];
            must(
                pixels.every((x, i) => Math.abs(x - wanted[i]) <= 2),
                'unexpected decode: ' + pixels + ' expected ' + wanted,
            );
            status = 'PASS';
        } catch (error) {
            detail = String(error.message || error);
            status =
                error.code === 'AIR_E_ASTC_DEVICE_FORMAT'
                    ? 'NOT_SUPPORTED'
                    : error.code === 'AIR_E_ASTC_DEVICE_LAYOUT'
                      ? 'NOT_SUPPORTED_LAYOUT'
                      : 'FAIL';
        } finally {
            t?.destroy();
            const err = await d.nativeDevice?.popErrorScope();
            if (err) {
                status = 'FAIL';
                detail = err.message;
            }
        }
        rows.push({ name, colorSpace, status, detail, pixels });
    }
    window.ktxReceipt = {
        backend,
        nativeASTC,
        rows,
        adapter: d.gl
            ? d.gl.getParameter(d.gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL)
            : d.nativeAdapter?.info.description,
    };
} catch (error) {
    window.ktxError = error.stack || String(error);
} finally {
    await app.close();
}
