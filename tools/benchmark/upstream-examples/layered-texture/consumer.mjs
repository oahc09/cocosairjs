import { createAirApp, director, gfx as g, createStepClock } from '/build/cocosair.module.js';
const renderer = new URLSearchParams(location.search).get('renderer') || 'webgl2';
const side = 1024,
    count = 8,
    sliceBytes = side * side * 4;
const palette = [
    [55, 127, 143],
    [179, 94, 69],
    [154, 151, 81],
    [92, 115, 162],
    [106, 150, 111],
    [175, 116, 153],
    [146, 119, 85],
    [112, 94, 151],
];
const phases = new Uint16Array(count),
    status = document.querySelector('#status'),
    button = document.querySelector('#advance');
const previews = palette.map((_, i) => {
    const fig = document.createElement('figure'),
        small = document.createElement('canvas'),
        cap = document.createElement('figcaption');
    small.width = small.height = 128;
    cap.textContent = 'SLICE 0' + i;
    fig.append(small, cap);
    document.querySelector('#plates').append(fig);
    document.querySelector('#layer').add(new Option(String(i), String(i)));
    return small;
});
function pattern(layer) {
    const pixels = new Uint8Array(sliceBytes),
        [r, g, b] = palette[layer],
        phase = phases[layer];
    for (let y = 0, i = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
            const wave = ((x >>> 5) + ((y + phase * 47) >>> 5) + ((x * y) >>> 14) + phase * 3) % 13;
            const lit = wave === 0 ? 48 : wave < 5 ? 20 : 0;
            pixels[i++] = r + lit;
            pixels[i++] = g + lit;
            pixels[i++] = b + lit;
            pixels[i++] = 255;
        }
    return pixels;
}
const expected = [];
function region(layer = 0, layers = 1) {
    const r = new g.BufferTextureCopy();
    r.texExtent.width = r.texExtent.height = side;
    r.texSubres.baseArrayLayer = layer;
    r.texSubres.layerCount = layers;
    return r;
}
async function start() {
    const app = await createAirApp({ canvas: '#GameCanvas', renderer }),
        device = director.root.device;
    const clock = createStepClock();
    clock.begin();
    if (device.gfxAPI !== (renderer === 'webgl2' ? g.API.WEBGL2 : g.API.WEBGPU))
        throw Error('requested backend not active: ' + renderer);
    const info = new g.TextureInfo(
        g.TextureType.TEX2D_ARRAY,
        g.TextureUsageBit.SAMPLED |
            g.TextureUsageBit.COLOR_ATTACHMENT |
            g.TextureUsageBit.TRANSFER_SRC |
            g.TextureUsageBit.TRANSFER_DST,
        g.Format.RGBA8,
        side,
        side,
    );
    info.layerCount = count;
    const texture = device.createTexture(info);
    let uploadBytes = 0,
        busy = false,
        ended = false;
    async function read() {
        // Independent oracle: no engine upload-packing code is used to read the bytes.
        if (renderer === 'webgl2') {
            const gl = device.gl,
                old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
                fb = gl.createFramebuffer(),
                out = [];
            try {
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
                for (let i = 0; i < count; i++) {
                    gl.framebufferTextureLayer(
                        gl.READ_FRAMEBUFFER,
                        gl.COLOR_ATTACHMENT0,
                        texture.gpuTexture.glTexture,
                        0,
                        i,
                    );
                    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                        throw Error('incomplete layer ' + i);
                    const dst = new Uint8Array(sliceBytes);
                    gl.readPixels(0, 0, side, side, gl.RGBA, gl.UNSIGNED_BYTE, dst);
                    out.push(dst);
                }
                const err = gl.getError();
                if (err) throw Error('WebGL readback ' + err);
                return out;
            } finally {
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old);
                gl.deleteFramebuffer(fb);
            }
        }
        const native = device.nativeDevice,
            stage = native.createBuffer({
                size: sliceBytes * count,
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            });
        try {
            const encoder = native.createCommandEncoder();
            encoder.copyTextureToBuffer(
                { texture: texture.gpuTexture.gpuTexture },
                { buffer: stage, bytesPerRow: side * 4, rowsPerImage: side },
                { width: side, height: side, depthOrArrayLayers: count },
            );
            native.queue.submit([encoder.finish()]);
            await stage.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8Array(stage.getMappedRange());
            return palette.map((_, i) => bytes.slice(i * sliceBytes, (i + 1) * sliceBytes));
        } finally {
            stage.destroy();
        }
    }
    async function verify() {
        const pixels = await read(),
            hashes = [];
        for (let i = 0; i < count; i++) {
            const data = pixels[i],
                want = expected[i];
            for (let j = 0; j < data.length; j++)
                if (data[j] !== want[j])
                    throw Error('mismatch slice ' + i + ' byte ' + j + ': ' + data[j] + ' ≠ ' + want[j]);
            const ctx = previews[i].getContext('2d'),
                img = ctx.createImageData(128, 128);
            for (let y = 0, k = 0; y < 128; y++)
                for (let x = 0; x < 128; x++, k += 4) {
                    const ofs = (y * 8 * side + x * 8) * 4;
                    img.data.set(data.subarray(ofs, ofs + 4), k);
                }
            ctx.putImageData(img, 0, 0);
            hashes.push(
                Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
                    b.toString(16).padStart(2, '0'),
                ).join(''),
            );
        }
        return {
            renderer,
            backend: device.gfxAPI,
            rendererDescription: device.renderer,
            verifiedBytes: sliceBytes * count,
            submittedPayloadBytes: uploadBytes,
            hashes,
        };
    }
    function ensure() {
        if (ended || busy) throw Error('layer archive not available');
    }
    async function update(layer) {
        ensure();
        if (!Number.isInteger(layer) || layer < 0 || layer >= count) throw Error('invalid layer');
        busy = true;
        button.disabled = true;
        try {
            phases[layer]++;
            const next = pattern(layer);
            device.copyBuffersToTexture([next], texture, [region(layer)]);
            expected[layer] = next;
            uploadBytes += sliceBytes;
            const v = await verify();
            window.layerArchive.lastUpdate = v;
            status.textContent = `Slice ${layer}: 4 MiB submitted; 32 MiB read back and matched across all eight slices.`;
            return v;
        } finally {
            busy = false;
            button.disabled = false;
        }
    }
    async function rejectedBatch() {
        ensure();
        busy = true;
        button.disabled = true;
        try {
            let error = '';
            try {
                device.copyBuffersToTexture([new Uint8Array(sliceBytes), new Uint8Array(4)], texture, [
                    region(2),
                    region(3),
                ]);
            } catch (e) {
                error = String(e);
            }
            if (!error.includes('TEXTURE_UPLOAD_SOURCE'))
                throw Error('expected invalid second source to reject atomically: ' + error);
            return { ...(await verify()), rejection: error };
        } finally {
            busy = false;
            button.disabled = false;
        }
    }
    for (let i = 0; i < count; i++) expected.push(pattern(i));
    device.copyBuffersToTexture(expected, texture, [region(0, count)]);
    uploadBytes = sliceBytes * count;
    const initial = await verify();
    window.layerArchive = {
        initial,
        update,
        rejectedBatch,
        async close() {
            if (ended) return;
            ended = true;
            button.disabled = true;
            texture.destroy();
            clock.end();
            await app.close();
        },
    };
    button.onclick = () =>
        update(Number(document.querySelector('#layer').value)).catch((e) => {
            status.textContent = String(e);
        });
    button.disabled = false;
    status.textContent = 'Ready. All 32 MiB matched the eight original procedural patterns.';
}
start().catch((e) => {
    status.textContent = String(e);
    window.layerArchiveError = String(e);
});
