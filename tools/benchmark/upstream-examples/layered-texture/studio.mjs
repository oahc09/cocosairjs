import * as cc from '/build/cocosair.module.js';
import { sampleTexel } from './probe-texel.mjs';
const $ = (id) => document.getElementById(id),
    g = cc.gfx;
const check = (condition, message) => {
    if (!condition) throw Error(message);
};
const renderer = new URL(location.href).searchParams.get('renderer') || 'webgl2';
const app = await cc.createAirApp({ canvas: $('engine'), renderer });
const device = cc.director.root.device,
    clock = cc.createStepClock();
clock.begin();
check(device.gfxAPI === (renderer === 'webgl2' ? g.API.WEBGL2 : g.API.WEBGPU), 'Backend mismatch');
const levels = (k, m) => [32 >> m, 32 >> m, k === 'array' ? 4 : 4 >> m];
const region = (k, m, z, n) => {
    const r = new g.BufferTextureCopy(),
        [w, h] = levels(k, m);
    r.texExtent.width = w;
    r.texExtent.height = h;
    r.texSubres.mipLevel = m;
    if (k === 'array') {
        r.texSubres.baseArrayLayer = z;
        r.texSubres.layerCount = n;
    } else {
        r.texOffset.z = z;
        r.texExtent.depth = n;
    }
    return r;
};
const usage =
    g.TextureUsageBit.SAMPLED |
    g.TextureUsageBit.TRANSFER_DST |
    g.TextureUsageBit.TRANSFER_SRC |
    g.TextureUsageBit.COLOR_ATTACHMENT;
let texture,
    expected,
    seed,
    serial,
    kind,
    closed = false,
    busy = false;
function bytes(w, h, m, z, revision) {
    const a = new Uint8Array(w * h * 4);
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            a[i++] = (seed + z * 41 + x * 7 + revision * 31) & 255;
            a[i++] = (m * 65 + 60 + y * 5 + revision * 21) & 255;
            a[i++] = (50 + (x ^ y) * 4 + z * 25 + revision * 9) & 255;
            a[i++] = 255;
        }
    return a;
}
function write(m, z, data) {
    const r = region(kind, m, z, data.length);
    const inputs = kind === 'array' ? data : [Uint8Array.from(data.flatMap((x) => Array.from(x)))];
    device.copyBuffersToTexture(inputs, texture, [r]);
    data.forEach((x, i) => (expected[m][z + i] = x));
}
async function read(m) {
    const [w, h, n] = levels(kind, m),
        step = w * h * 4;
    const all = new Uint8Array(step * n);
    if (device.gl) {
        const gl = device.gl,
            old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
            f = gl.createFramebuffer();
        try {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f);
            for (let z = 0; z < n; z++) {
                gl.framebufferTextureLayer(
                    gl.READ_FRAMEBUFFER,
                    gl.COLOR_ATTACHMENT0,
                    texture.gpuTexture.glTexture,
                    m,
                    z,
                );
                check(gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'incomplete mip');
                gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, all.subarray(z * step, (z + 1) * step));
            }
            check(!gl.getError(), 'native GL readback failed');
        } finally {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old);
            gl.deleteFramebuffer(f);
        }
    } else {
        const d = device.nativeDevice,
            pitch = Math.ceil((w * 4) / 256) * 256,
            b = d.createBuffer({ size: pitch * h * n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        try {
            const e = d.createCommandEncoder();
            e.copyTextureToBuffer(
                { texture: texture.gpuTexture.gpuTexture, mipLevel: m },
                { buffer: b, bytesPerRow: pitch, rowsPerImage: h },
                [w, h, n],
            );
            d.queue.submit([e.finish()]);
            await b.mapAsync(GPUMapMode.READ);
            const raw = new Uint8Array(b.getMappedRange());
            for (let i = 0; i < h * n; i++) all.set(raw.subarray(i * pitch, i * pitch + w * 4), i * w * 4);
        } finally {
            b.destroy();
        }
    }
    return Array.from({ length: n }, (_, z) => all.slice(z * step, (z + 1) * step));
}
async function inspect() {
    const hashes = [],
        active = Number($('mip').value);
    let verified = 0;
    $('deck').replaceChildren();
    for (let m = 0; m < 2; m++) {
        const slices = await read(m),
            [w, h] = levels(kind, m);
        hashes.push([]);
        for (const [z, p] of slices.entries()) {
            check(
                p.every((x, i) => x === expected[m][z][i]),
                'Unexpected bytes at mip ' + m + ' slice ' + z,
            );
            verified += p.length;
            hashes[m].push(
                Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', p)), (b) =>
                    b.toString(16).padStart(2, '0'),
                ).join(''),
            );
            if (m === active) {
                const fig = document.createElement('figure'),
                    c = document.createElement('canvas'),
                    cap = document.createElement('figcaption');
                c.width = w;
                c.height = h;
                c.className = 'plate';
                c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p), w, h), 0, 0);
                cap.textContent = 'Z ' + z + ' / ' + w + '×' + h;
                fig.append(c, cap);
                $('deck').append(fig);
            }
        }
    }
    return { kind, seed, serial, mip: active, verified, hashes };
}
async function reset() {
    texture?.destroy();
    texture = null;
    kind = $('kind').value;
    seed = Math.max(0, Math.min(255, Number($('seed').value) | 0));
    $('seed').value = seed;
    serial = 0;
    expected = [[], []];
    const info = new g.TextureInfo(
        kind === 'array' ? g.TextureType.TEX2D_ARRAY : g.TextureType.TEX3D,
        usage,
        g.Format.RGBA8,
        32,
        32,
    );
    info.levelCount = 2;
    if (kind === 'array') info.layerCount = 4;
    else info.depth = 4;
    texture = device.createTexture(info);
    for (let m = 0; m < 2; m++) {
        const [w, h, n] = levels(kind, m);
        write(
            m,
            0,
            Array.from({ length: n }, (_, z) => bytes(w, h, m, z, 0)),
        );
    }
    return inspect();
}
async function edit() {
    const m = Number($('mip').value),
        [w, h, n] = levels(kind, m),
        start = n === 2 ? 0 : 1;
    ++serial;
    write(m, start, [bytes(w, h, m, start, serial), bytes(w, h, m, start + 1, serial)]);
    return inspect();
}
async function handoff() {
    const baseline = device.memoryStatus.textureSize;
    let retired = 0;
    for (let i = 0; i < 100; i++) {
        const A = cc.createSessionScope(),
            B = cc.createSessionScope();
        A.activate();
        B.activate();
        const src = cc.createAirSharedTexture(
            device,
            new g.TextureInfo(g.TextureType.TEX2D, usage, g.Format.RGBA8, 2, 2),
            A,
        );
        try {
            const buf = bytes(2, 2, 0, 0, i),
                r = new g.BufferTextureCopy();
            r.texExtent.width = r.texExtent.height = 2;
            src.upload([buf], [r]);
            const a = src.acquire({ scope: A }),
                b = src.acquire({ scope: B });
            check(a.texture === b.texture, 'not shared');
            await A.dispose();
            check(!src.state.destroyed && src.state.leases === 1, 'early retirement');
            if (i % 25 === 0) {
                const sample = await sampleTexel(device, b.texture),
                    ofs = device.gl ? 0 : 12;
                check(
                    sample.every((v, j) => v === buf[ofs + j]),
                    'surviving texture incorrect ' + sample + ' / ' + buf.slice(ofs, ofs + 4),
                );
            }
            await B.dispose();
            check(
                src.state.destroyed && !src.state.leases && device.memoryStatus.textureSize === baseline,
                'texture retained after cycle ' + i,
            );
            retired++;
        } finally {
            await A.dispose();
            await B.dispose();
            src.release();
        }
    }
    return { retired, baseline, bytesAfter: device.memoryStatus.textureSize, verifiedSurvivingSamples: 4 };
}
async function formats() {
    const result = {};
    for (const [key, file] of [
        ['ktx2', '/test/fixtures/native-ktx2/rgba.ktx2'],
        ['astc', '/test/fixtures/raw-astc/color-aligned-4x4.astc'],
    ]) {
        const r = await fetch(file);
        check(r.ok, 'Missing ' + file);
        const data = new Uint8Array(await r.arrayBuffer());
        let t;
        try {
            t =
                key === 'ktx2'
                    ? cc.createAirNativeKTX2Texture(device, data, { role: 'data' })
                    : cc.createAirRawASTCTexture(device, data, 'linear');
            const pixel = await sampleTexel(device, t);
            const oracle = key === 'astc' ? [64, 128, 192, 255] : device.gl ? [31, 34, 37, 40] : [151, 154, 157, 160];
            check(
                pixel.every((v, j) => v === oracle[j]),
                key + ' sample ' + pixel,
            );
            result[key] = { mode: 'native', pixel };
        } catch (e) {
            if (key !== 'astc' || e.code !== 'AIR_E_ASTC_DEVICE_FORMAT') throw e;
            result[key] = { mode: 'unsupported', reason: e.code, fallback: 'Use the native RGBA KTX2 above' };
        } finally {
            t?.destroy();
        }
    }
    return result;
}
function display(r) {
    return r.hashes
        ? `${r.kind}, mip ${r.mip}: ${r.verified.toLocaleString()} bytes matched across both mip levels. Edit ${r.serial}.`
        : r.retired
          ? `${r.retired} owners retired; texture bytes returned to ${r.baseline}. Four surviving draws sampled.`
          : JSON.stringify(r);
}
async function run(action) {
    if (busy || closed) return;
    busy = true;
    document.querySelectorAll('button,select,input').forEach((x) => (x.disabled = true));
    try {
        const result = await action();
        window.studioResult = result;
        $('status').textContent = display(result);
        delete window.studioError;
        return result;
    } catch (e) {
        window.studioError = String(e);
        $('status').textContent = String(e);
        throw e;
    } finally {
        busy = false;
        document.querySelectorAll('button,select,input').forEach((x) => (x.disabled = false));
    }
}
for (const [id, event, act] of [
    ['kind', 'onchange', reset],
    ['mip', 'onchange', inspect],
    ['reset', 'onclick', reset],
    ['edit', 'onclick', edit],
    ['handoff', 'onclick', handoff],
    ['formats', 'onclick', formats],
])
    $(id)[event] = () => run(act).catch(() => {});
window.textureStudio = {
    close: async () => {
        if (busy) throw Error('studio busy');
        closed = true;
        texture?.destroy();
        clock.end();
        await app.close();
    },
};
await run(reset);
