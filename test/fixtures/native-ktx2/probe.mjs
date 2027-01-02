// Real SDK fixture. Expected bytes use independently generated level/pixel rules (generate.mjs), not parsed native mip views.
import { createAirApp, createAirNativeKTX2Texture, director } from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await createAirApp({ canvas: document.querySelector('canvas'), renderer: backend }),
    d = director.root.device;
const names = ['rgba', 'array', 'cube', 'volume', 'half', 'float', 'bc5_unorm'],
    rows = [];
function must(v, msg) {
    if (!v) throw Error(msg);
}
function expected(name, mip, layer, length) {
    if (name === 'half' || name === 'float') {
        const buf = new ArrayBuffer(length);
        if (name === 'half') new Uint16Array(buf).fill(0x3800);
        else new Float32Array(buf).fill(0.5);
        return new Uint8Array(buf);
    }
    if (name === 'bc5_unorm') {
        const out = new Uint8Array(16);
        out[0] = out[1] = 128;
        out[8] = out[9] = 129;
        return out;
    }
    const bias = 31 + mip * 61 + (name === 'array' ? 91 : name === 'cube' ? 19 : name === 'volume' ? 47 : 0) * layer;
    return Uint8Array.from({ length }, (_, i) => (bias + i * 3) & 255);
}
function sampleBC5(gl, t, level) {
    const prog = gl.createProgram();
    function shader(type, source) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        must(gl.getShaderParameter(s, gl.COMPILE_STATUS), gl.getShaderInfoLog(s));
        gl.attachShader(prog, s);
        gl.deleteShader(s);
    }
    shader(
        gl.VERTEX_SHADER,
        '#version 300 es\nconst vec2 V[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));void main(){gl_Position=vec4(V[gl_VertexID],0.,1.);}',
    );
    shader(
        gl.FRAGMENT_SHADER,
        '#version 300 es\nprecision highp float;uniform sampler2D t;uniform int level;out vec4 c;void main(){c=vec4(texelFetch(t,ivec2(0),level).rg,0.,1.);}',
    );
    gl.linkProgram(prog);
    must(gl.getProgramParameter(prog, gl.LINK_STATUS), gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING),
        target = gl.createTexture(),
        fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 4, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    must(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'RGBA8 output incomplete');
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.disable(gl.DITHER);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.viewport(0, 0, 4, 4);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'level'), level);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8Array(4);
    gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(target);
    gl.deleteProgram(prog);
    must(gl.getError() === 0, 'BC5 sample GL error');
    return [...out];
}
async function check(name) {
    const source = new Uint8Array(await (await fetch('/fixture/' + name + '.ktx2')).arrayBuffer());
    let data = source;
    if (new URL(location.href).searchParams.get('unaligned') === '1') {
        const transport = new Uint8Array(source.length + 1);
        transport.set(source, 1);
        data = transport.subarray(1);
    }
    const dev = d.nativeDevice;
    if (dev) dev.pushErrorScope('validation');
    let texture;
    const checks = [];
    try {
        texture = createAirNativeKTX2Texture(d, data, { role: 'data' });
        if (backend === 'webgl2') {
            const gl = d.gl;
            must(gl.getError() === 0, 'native GL upload error: ' + name);
            if (name === 'bc5_unorm') {
                for (let mip = 0; mip < 2; mip++) {
                    const rg = sampleBC5(gl, texture.gpuTexture.glTexture, mip);
                    must(rg[0] === 128 && rg[1] === 129 && rg[3] === 255, 'BC5 RG sample ' + mip + ':' + rg);
                    checks.push({ mip, sample: rg });
                }
            } else {
                const old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
                    fb = gl.createFramebuffer();
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
                try {
                    for (let mip = 0; mip < 2; mip++) {
                        const w = 4 >> mip,
                            n =
                                name === 'cube'
                                    ? 6
                                    : name === 'array'
                                      ? 2
                                      : name === 'volume'
                                        ? Math.max(1, 2 >> mip)
                                        : 1;
                        for (let l = 0; l < n; l++) {
                            if (name === 'array' || name === 'volume')
                                gl.framebufferTextureLayer(
                                    gl.READ_FRAMEBUFFER,
                                    gl.COLOR_ATTACHMENT0,
                                    texture.gpuTexture.glTexture,
                                    mip,
                                    l,
                                );
                            else
                                gl.framebufferTexture2D(
                                    gl.READ_FRAMEBUFFER,
                                    gl.COLOR_ATTACHMENT0,
                                    name === 'cube' ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + l : gl.TEXTURE_2D,
                                    texture.gpuTexture.glTexture,
                                    mip,
                                );
                            must(
                                gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE,
                                'incomplete ' + name + ' ' + mip + ':' + l,
                            );
                            if (name === 'float' || name === 'half') {
                                const out = new Float32Array(w * w * 4);
                                gl.readPixels(0, 0, w, w, gl.RGBA, gl.FLOAT, out);
                                must(
                                    out.every((v) => v === 0.5),
                                    'float mismatch ' + name,
                                );
                            } else {
                                const out = new Uint8Array(w * w * 4);
                                gl.readPixels(0, 0, w, w, gl.RGBA, gl.UNSIGNED_BYTE, out);
                                const want = expected(name, mip, l, out.length);
                                must(
                                    out.every((v, i) => v === want[i]),
                                    'texels ' + name + ' ' + mip + ':' + l,
                                );
                            }
                            must(gl.getError() === 0, 'GL readback error ' + name);
                            checks.push({ mip, l, pixels: w * w });
                        }
                    }
                } finally {
                    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old);
                    gl.deleteFramebuffer(fb);
                }
            }
        } else {
            for (let mip = 0; mip < 2; mip++) {
                const w = 4 >> mip,
                    block = name === 'bc5_unorm' ? 4 : 1,
                    bpr =
                        Math.ceil(w / block) *
                        (name === 'bc5_unorm' || name === 'float' ? 16 : name === 'half' ? 8 : 4),
                    h = Math.ceil(w / block),
                    n = name === 'cube' ? 6 : name === 'array' ? 2 : name === 'volume' ? Math.max(1, 2 >> mip) : 1;
                for (let l = 0; l < n; l++) {
                    const stage = dev.createBuffer({
                        size: 256 * h,
                        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                    });
                    try {
                        const enc = dev.createCommandEncoder();
                        enc.copyTextureToBuffer(
                            { texture: texture.gpuTexture.gpuTexture, mipLevel: mip, origin: { x: 0, y: 0, z: l } },
                            { buffer: stage, bytesPerRow: 256, rowsPerImage: h },
                            { width: Math.ceil(w / block) * block, height: h * block, depthOrArrayLayers: 1 },
                        );
                        dev.queue.submit([enc.finish()]);
                        await stage.mapAsync(GPUMapMode.READ);
                        const out = new Uint8Array(stage.getMappedRange()),
                            want = expected(name, mip, l, bpr * h);
                        for (let y = 0; y < h; y++)
                            must(
                                out.subarray(y * 256, y * 256 + bpr).every((v, i) => v === want[y * bpr + i]),
                                'GPU texels ' + name + ' ' + mip + ':' + l,
                            );
                        checks.push({ mip, l, bytes: bpr * h });
                    } finally {
                        stage.destroy();
                    }
                }
            }
        }
        return { name, status: 'PASS', checks };
    } catch (e) {
        if (e.code === 'AIR_E_KTX2_DEVICE_FORMAT') return { name, status: 'NOT_SUPPORTED', detail: e.message };
        throw e;
    } finally {
        texture?.destroy();
        if (dev) {
            const err = await dev.popErrorScope();
            must(!err, err?.message);
        }
    }
}
try {
    for (const n of names) {
        try {
            rows.push(await check(n));
        } catch (error) {
            rows.push({ name: n, status: 'FAIL', detail: String(error?.message ?? error) });
        }
    }
    const ext = d.gl?.getExtension('WEBGL_debug_renderer_info');
    const info = ext
        ? d.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
        : d.nativeAdapter?.info?.description || d.nativeDevice?.adapterInfo?.description || 'WebGPU adapter';
    const nativeBC5 =
        backend === 'webgl2'
            ? d.gl.getSupportedExtensions().includes('EXT_texture_compression_rgtc')
            : d.nativeDevice.features.has('texture-compression-bc');
    window.ktxReceipt = { backend, adapter: info, nativeBC5, gfxAPI: d.gfxAPI, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend, rows, failed: true };
} finally {
    await app.close();
}
