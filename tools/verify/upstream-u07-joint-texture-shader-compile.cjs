// Fast native compile + independently authored indexed draw of the exact
// production real-time float joint texture LBS WGSL, palette snapshot compute and resource interface. This does NOT validate engine graph
// integration, which uses upstream-u07-joint-texture.cjs against a bound SDK.
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const sourcePath = path.resolve(__dirname, '../../src/air/builtin/taa-auto-rigid-motion.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const root = source.match(/const WGSL = `([\s\S]*?)`;/);

const skin = source.match(/const SKIN_TEXTURE_WGSL = WGSL \+ `([\s\S]*?)`;/);
const snapshot = source.match(/const SKIN_TEXTURE_SNAPSHOT_WGSL = `([\s\S]*?)`;/);
assert(root && skin && snapshot);
const rows = 768;
const expand = (s) => s.replaceAll('${REALTIME_TEXTURE_ROWS}', String(rows));
const code = root[1] + expand(skin[1]),
    copyCode = expand(snapshot[1]);
assert(!code.includes('${') && !copyCode.includes('${'));
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const result = {
    sourceSha256: hash(source),
    shaderSha256: hash(code),
    snapshotSha256: hash(copyCode),
    rows,
    completed: false,
};
const server = http.createServer((q, r) => r.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>'));
async function main() {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let browser;
    try {
        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.CHROME_BIN,
            args: [
                '--no-sandbox',
                '--use-angle=swiftshader',
                '--enable-unsafe-swiftshader',
                '--ignore-gpu-blocklist',
                '--use-webgpu-adapter=swiftshader',
                '--use-vulkan=swiftshader',
                '--enable-features=Vulkan',
                '--disable-vulkan-surface',
                '--enable-unsafe-webgpu',
            ],
        });
        result.browser = browser.version();
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port);

        result.native = await page.evaluate(
            async ({ wgsl, copySource, rows }) => {
                const dev = await (await navigator.gpu.requestAdapter()).requestDevice();
                dev.pushErrorScope('validation');
                const mod = dev.createShaderModule({ code: wgsl, label: 'exact AIR float joint texture LBS motion' });
                const snap = dev.createShaderModule({ code: copySource, label: 'exact AIR snapshot compute' });
                const compilation = [
                    ...(await mod.getCompilationInfo()).messages,
                    ...(await snap.getCompilationInfo()).messages,
                ].map((m) => ({ type: m.type, message: m.message, line: m.lineNum }));
                const layout = dev.createBindGroupLayout({
                    entries: [
                        {
                            binding: 0,
                            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                            buffer: { type: 'uniform' },
                        },
                        {
                            binding: 1,
                            visibility: GPUShaderStage.VERTEX,
                            texture: { sampleType: 'unfilterable-float' },
                        },
                        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
                    ],
                });
                const snapLayout = dev.createBindGroupLayout({
                    entries: [
                        {
                            binding: 0,
                            visibility: GPUShaderStage.COMPUTE,
                            texture: { sampleType: 'unfilterable-float' },
                        },
                        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                    ],
                });
                const pipe = dev.createRenderPipeline({
                    layout: dev.createPipelineLayout({ bindGroupLayouts: [layout] }),
                    vertex: {
                        module: mod,
                        entryPoint: 'vsSkin',
                        buffers: [
                            {
                                arrayStride: 88,
                                attributes: [
                                    { shaderLocation: 0, format: 'float32x3', offset: 0 },
                                    { shaderLocation: 1, format: 'uint32x4', offset: 24 },
                                    { shaderLocation: 2, format: 'float32x4', offset: 40 },
                                ],
                            },
                        ],
                    },
                    fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
                    primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none' },
                    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
                });
                const copier = dev.createComputePipeline({
                    layout: dev.createPipelineLayout({ bindGroupLayouts: [snapLayout] }),
                    compute: { module: snap, entryPoint: 'snapshot' },
                });
                const firstValidation = (await dev.popErrorScope())?.message ?? null;
                if (firstValidation) {
                    dev.destroy();
                    return { compilation, validation: firstValidation, frames: [] };
                }
                const make = (data, usage) => {
                    const b = dev.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
                    dev.queue.writeBuffer(b, 0, data);
                    return b;
                };
                const vertsData = new ArrayBuffer(88 * 3);
                const dv = new DataView(vertsData),
                    base = [
                        [-0.65, -0.5, 0.5],
                        [0.65, -0.5, 0.5],
                        [-0.15, 0.55, 0.5],
                    ];
                for (let i = 0; i < 3; i++) {
                    for (let j = 0; j < 3; j++) dv.setFloat32(i * 88 + j * 4, base[i][j], true);
                    dv.setUint32(i * 88 + 24, 0, true);
                    dv.setUint32(i * 88 + 28, 255, true);
                    dv.setFloat32(i * 88 + 40, i === 2 ? 0.25 : 1, true);
                    dv.setFloat32(i * 88 + 44, i === 2 ? 0.75 : 0, true);
                }
                const verts = make(new Uint8Array(vertsData), GPUBufferUsage.VERTEX),
                    inds = make(new Uint16Array([0, 1, 2, 0]), GPUBufferUsage.INDEX);
                const size = 64,
                    uniforme = new Float32Array(56);
                for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) uniforme[j * 16 + i * 5] = 1;
                uniforme.set([0, 0, 0, 0, size, size, 0, 0], 48);
                const ub = make(uniforme, GPUBufferUsage.UNIFORM);
                const palette = dev.createTexture({
                    size: [256, 3],
                    format: 'rgba32float',
                    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
                });
                const previous = dev.createBuffer({
                    size: rows * 16,
                    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE,
                });
                const snapshotGroup = dev.createBindGroup({
                    layout: snapLayout,
                    entries: [
                        { binding: 0, resource: palette.createView() },
                        { binding: 1, resource: { buffer: previous } },
                    ],
                });
                const out = dev.createTexture({
                    size: [size, size],
                    format: 'rgba16float',
                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
                });
                const depth = dev.createTexture({
                    size: [size, size],
                    format: 'depth24plus',
                    usage: GPUTextureUsage.RENDER_ATTACHMENT,
                });
                const read = dev.createBuffer({
                    size: size * size * 8,
                    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                });
                const half = (n) => {
                    const e = (n >> 10) & 31,
                        m = n & 1023;
                    return (n & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24);
                };
                const frames = [];
                for (const [oldWeight, w] of [
                    [null, 0],
                    [0, 1],
                    [1, 0.25],
                ]) {
                    dev.pushErrorScope('validation');
                    const data = new Float32Array(rows * 4),
                        r = (w * 15 * Math.PI) / 180,
                        c = Math.cos(r),
                        sn = Math.sin(r);
                    const base = [
                        [1, 0, 0, 0],
                        [0, 1, 0, 0],
                        [0, 0, 1, 0],
                    ];
                    const moved = [
                        [c, sn, 0, 0.45 * w],
                        [-sn, c, 0, 0.25 * w],
                        [0, 0, 1, 0],
                    ];
                    for (let y = 0; y < 3; y++) {
                        data.set(base[y], y * 256 * 4);
                        data.set(moved[y], (y * 256 + 255) * 4);
                    }
                    dev.queue.writeTexture(
                        { texture: palette },
                        data,
                        { bytesPerRow: 4096, rowsPerImage: 3 },
                        [256, 3],
                    );
                    uniforme[54] = oldWeight === null ? 0 : 1;
                    dev.queue.writeBuffer(ub, 0, uniforme);
                    const group = dev.createBindGroup({
                        layout,
                        entries: [
                            { binding: 0, resource: { buffer: ub } },
                            { binding: 1, resource: palette.createView() },
                            { binding: 2, resource: { buffer: previous } },
                        ],
                    });
                    const enc = dev.createCommandEncoder(),
                        p = enc.beginRenderPass({
                            colorAttachments: [
                                { view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
                            ],
                            depthStencilAttachment: {
                                view: depth.createView(),
                                depthLoadOp: 'clear',
                                depthClearValue: 1,
                                depthStoreOp: 'discard',
                            },
                        });
                    p.setPipeline(pipe);
                    p.setBindGroup(0, group);
                    p.setVertexBuffer(0, verts);
                    p.setIndexBuffer(inds, 'uint16');
                    p.drawIndexed(3);
                    p.end();
                    const compute = enc.beginComputePass();
                    compute.setPipeline(copier);
                    compute.setBindGroup(0, snapshotGroup);
                    compute.dispatchWorkgroups(Math.ceil(rows / 64));
                    compute.end();
                    enc.copyTextureToBuffer({ texture: out }, { buffer: read, bytesPerRow: size * 8 }, [size, size]);
                    dev.queue.submit([enc.finish()]);
                    const validation = (await dev.popErrorScope())?.message ?? null;
                    let present = 0,
                        nonzero = 0,
                        max = 0,
                        depthMax = 0,
                        expected = 0,
                        invalid = 0;
                    if (!validation) {
                        await read.mapAsync(GPUMapMode.READ);
                        const raw = new Uint16Array(read.getMappedRange());
                        const screen = (w) => {
                            const x = -0.15,
                                y = 0.55,
                                r = (w * 15 * Math.PI) / 180;
                            const rx = x * Math.cos(r) - y * Math.sin(r) + 0.45 * w,
                                ry = x * Math.sin(r) + y * Math.cos(r) + 0.25 * w;
                            return [
                                [0.175, 0.75],
                                [0.825, 0.75],
                                [0.5 + 0.5 * (0.25 * x + 0.75 * rx), 0.5 - 0.5 * (0.25 * y + 0.75 * ry)],
                            ];
                        };
                        const cur = screen(w),
                            old = screen(oldWeight ?? w),
                            [a, b, c] = cur;
                        const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
                        for (let y = 0; y < size; y++)
                            for (let x = 0; x < size; x++) {
                                const u = (x + 0.5) / size,
                                    v = (y + 0.5) / size;
                                const l0 = ((b[1] - c[1]) * (u - c[0]) + (c[0] - b[0]) * (v - c[1])) / den;
                                const l1 = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (v - c[1])) / den,
                                    l = [l0, l1, 1 - l0 - l1];
                                if (Math.min(...l) <= 0.05) continue;
                                expected++;
                                const i = (y * size + x) * 4,
                                    alpha = half(raw[i + 3]);
                                if (alpha < -0.5) invalid++;
                                if (alpha < 0.5) continue;
                                present++;
                                const ru = half(raw[i]),
                                    rv = half(raw[i + 1]);
                                if (Math.hypot(ru, rv) > 0.002) nonzero++;
                                max = Math.max(
                                    max,
                                    Math.abs(ru - (l.reduce((s, q, k) => s + q * old[k][0], 0) - u)),
                                    Math.abs(rv - (l.reduce((s, q, k) => s + q * old[k][1], 0) - v)),
                                );
                                depthMax = Math.max(depthMax, Math.abs(half(raw[i + 2]) - 0.5));
                            }
                        read.unmap();
                    }
                    frames.push({ oldWeight, w, validation, present, nonzero, max, depthMax, expected, invalid });
                }
                for (const r of [verts, inds, ub, palette, previous, out, depth, read]) r.destroy();
                dev.destroy();
                return { compilation, validation: null, frames };
            },
            { wgsl: code, copySource: copyCode, rows },
        );
        assert.deepEqual(
            result.native.compilation.filter((m) => m.type === 'error'),
            [],
        );
        assert.equal(result.native.validation, null);
        const [first, ...motion] = result.native.frames;
        assert.equal(first.validation, null);
        // At the 64x64 authored rest triangle, independent exact rational
        // half-plane count with the 0.05 barycentric margin is 495.
        // Require that exact coverage and every expected pixel invalid.
        assert.equal(first.expected, 495);
        assert.equal(first.invalid, first.expected);
        // Independent analytic coverage at 64x64 for the authored poses.
        assert.deepEqual(
            motion.map((f) => f.expected),
            [571, 514],
        );
        for (const f of motion) {
            assert.equal(f.validation, null);
            assert(f.present === f.expected && f.nonzero === f.expected);
            assert(f.max < 0.001 && f.depthMax < 0.002);
        }
        result.completed = true;
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
        fs.writeFileSync(
            process.argv[2] || '/tmp/u07-joint-texture-shader-compile.json',
            JSON.stringify(result, null, 2) + '\n',
        );
        console.log(result);
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
