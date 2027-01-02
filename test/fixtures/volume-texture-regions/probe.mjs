import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const d = cc.director.root.device,
    g = cc.gfx,
    rows = [];
const desc = new g.TextureInfo(
    g.TextureType.TEX3D,
    g.TextureUsageBit.SAMPLED | g.TextureUsageBit.TRANSFER_DST | g.TextureUsageBit.TRANSFER_SRC,
    g.Format.RGBA8,
    4,
    3,
    g.TextureFlagBit.NONE,
    1,
    2,
    g.SampleCount.X1,
    4,
);
const tex = d.createTexture(desc);
const levels = [
    [4, 3, 4],
    [2, 1, 2],
];
const originals = levels.map(([w, h, z], level) =>
    Uint8Array.from({ length: w * h * z * 4 }, (_, i) => (i * 37 + level * 61 + 17) % 256),
);
const expected = originals.map((x) => x.slice());
const region = (w, h, z, level = 0, x = 0, y = 0, oz = 0) => {
    const r = new g.BufferTextureCopy();
    r.texExtent.width = w;
    r.texExtent.height = h;
    r.texExtent.depth = z;
    r.texSubres.mipLevel = level;
    r.texOffset.x = x;
    r.texOffset.y = y;
    r.texOffset.z = oz;
    return r;
};
async function read(level) {
    const [w, h, z] = levels[level],
        out = new Uint8Array(w * h * z * 4);
    if (d.gl) {
        const gl = d.gl,
            fb = gl.createFramebuffer(),
            old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        try {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
            for (let i = 0; i < z; i++) {
                gl.framebufferTextureLayer(
                    gl.READ_FRAMEBUFFER,
                    gl.COLOR_ATTACHMENT0,
                    tex.gpuTexture.glTexture,
                    level,
                    i,
                );
                if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                    throw Error('incomplete volume slice ' + i);
                gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out.subarray(i * w * h * 4, (i + 1) * w * h * 4));
            }
            if (gl.getError()) throw Error('WebGL volume readback error');
            return out;
        } finally {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old);
            gl.deleteFramebuffer(fb);
        }
    }
    const gpu = d.nativeDevice,
        b = gpu.createBuffer({ size: 256 * h * z, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: tex.gpuTexture.gpuTexture, mipLevel: level },
            { buffer: b, bytesPerRow: 256, rowsPerImage: h },
            { width: w, height: h, depthOrArrayLayers: z },
        );
        gpu.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ);
        const bytes = new Uint8Array(b.getMappedRange());
        for (let i = 0; i < h * z; i++) out.set(bytes.subarray(i * 256, i * 256 + w * 4), i * w * 4);
        return out;
    } finally {
        b.destroy();
    }
}
const digest = async (bytes) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
        x.toString(16).padStart(2, '0'),
    ).join('');
async function compare(name) {
    const got = await Promise.all(levels.map((_, i) => read(i))),
        differences = got.map((x, i) => x.reduce((n, v, k) => n + (v !== expected[i][k]), 0));
    rows.push({
        name,
        differences,
        bytes: got.reduce((n, x) => n + x.length, 0),
        hashes: await Promise.all(got.map(digest)),
        status: differences.every((x) => x === 0) ? 'PASS' : 'FAIL',
    });
}
try {
    d.nativeDevice?.pushErrorScope('validation');
    d.copyBuffersToTexture(
        originals,
        tex,
        levels.map(([w, h, z], i) => region(w, h, z, i)),
    );
    await compare('initial complete 3D texture and smaller mip');
    // Deliberately odd view byteOffset, row and image padding, no unused trailing padding.
    const padded = new Uint8Array(new ArrayBuffer(90), 3, 76).fill(0xa5);
    const r = region(2, 2, 2, 0, 1, 1, 1);
    r.buffOffset = 4;
    r.buffStride = 4;
    r.buffTexHeight = 3;
    for (let z = 0; z < 2; z++)
        for (let y = 0; y < 2; y++)
            for (let x = 0; x < 2; x++) {
                const color = [80 + x * 60, 25 + y * 110, 10 + z * 200, 255];
                padded.set(color, 4 + z * 48 + y * 16 + x * 4);
                expected[0].set(color, ((z + 1) * 4 * 3 + (y + 1) * 4 + x + 1) * 4);
            }
    d.copyBuffersToTexture([padded], tex, [r]);
    await compare('padded 2x2x2 subvolume; untouched mip and other texels unchanged');
    let rejection = '';
    try {
        d.copyBuffersToTexture([originals[0], padded.subarray(0, 75)], tex, [region(4, 3, 4), r]);
    } catch (e) {
        rejection = String(e);
    }
    if (!rejection.includes('TEXTURE_UPLOAD_SOURCE')) throw Error('missing strict rejection ' + rejection);
    await compare('short final volume region rejects entire batch atomically');
    rows[2].rejection = rejection;
    const validation = await d.nativeDevice?.popErrorScope();
    if (validation) throw Error(validation.message);
    window.ktxReceipt = { backend, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend, rows, failed: true };
} finally {
    tex.destroy();
    await app.close();
}
