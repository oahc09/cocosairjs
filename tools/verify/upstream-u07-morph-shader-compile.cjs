// Fast native compile + independently authored indexed draw of the exact
// production WGSL and resource interface. This does NOT validate engine graph
// integration, which uses upstream-u07-auto-morph.cjs against a bound SDK.
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const sourcePath = path.resolve(__dirname, '../../src/air/builtin/taa-auto-rigid-motion.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const root = source.match(/const WGSL = `([\s\S]*?)`;/);
const extension = source.match(/const MORPH_WGSL = WGSL \+ `([\s\S]*?)`;/);
assert(root && extension && !root[1].includes('${') && !extension[1].includes('${'));
const code = root[1] + extension[1];
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const result = { sourceSha256: hash(source), shaderSha256: hash(code), completed: false };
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
        result.native = await page.evaluate(async (wgsl) => {
            const dev = await (await navigator.gpu.requestAdapter()).requestDevice();
            dev.pushErrorScope('validation');
            const mod = dev.createShaderModule({ code: wgsl, label: 'exact AIR automatic morph WGSL' });
            const compilation = (await mod.getCompilationInfo()).messages.map((m) => ({
                type: m.type,
                message: m.message,
                line: m.lineNum,
            }));
            const layout = dev.createBindGroupLayout({
                entries: [
                    {
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                        buffer: { type: 'uniform' },
                    },
                    { binding: 1, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'unfilterable-float' } },
                    { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
                ],
            });
            const pipeline = dev.createRenderPipeline({
                layout: dev.createPipelineLayout({ bindGroupLayouts: [layout] }),
                vertex: {
                    module: mod,
                    entryPoint: 'vsMorph',
                    buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }] }],
                },
                fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
                primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none' },
                depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
            });
            const make = (data, usage) => {
                const b = dev.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
                dev.queue.writeBuffer(b, 0, data);
                return b;
            };
            const size = 64;
            const verts = make(
                new Float32Array([-0.65, -0.5, 0.5, 0.65, -0.5, 0.5, -0.15, 0.55, 0.5]),
                GPUBufferUsage.VERTEX,
            );
            const inds = make(new Uint16Array([0, 1, 2, 0]), GPUBufferUsage.INDEX);
            const uniform = new Float32Array(56);
            for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) uniform[j * 16 + i * 5] = 1;
            uniform.set([0, 0, 0, 0, size, size, 1, 0], 48);
            const buf = make(uniform, GPUBufferUsage.UNIFORM);
            const weights = new Float32Array(124);
            weights[0] = 1;
            new Uint32Array(weights.buffer).set([1, 3, 0, 0], 120);
            const wb = make(weights, GPUBufferUsage.UNIFORM);
            const deltas = dev.createTexture({
                size: [3, 1],
                format: 'rgba32float',
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
            });
            dev.queue.writeTexture(
                { texture: deltas },
                new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0.45, 0.25, 0, 0]),
                { bytesPerRow: 48 },
                [3, 1],
            );
            const group = dev.createBindGroup({
                layout,
                entries: [
                    { binding: 0, resource: { buffer: buf } },
                    { binding: 1, resource: deltas.createView() },
                    { binding: 2, resource: { buffer: wb } },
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
            const encoder = dev.createCommandEncoder(),
                pass = encoder.beginRenderPass({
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
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.setVertexBuffer(0, verts);
            pass.setIndexBuffer(inds, 'uint16');
            pass.drawIndexed(3);
            pass.end();
            encoder.copyTextureToBuffer({ texture: out }, { buffer: read, bytesPerRow: size * 8 }, [size, size]);
            dev.queue.submit([encoder.finish()]);
            const validation = (await dev.popErrorScope())?.message ?? null;
            let present = 0,
                nonzero = 0,
                max = 0,
                depthMax = 0;
            if (!validation) {
                await read.mapAsync(GPUMapMode.READ);
                const raw = new Uint16Array(read.getMappedRange());
                const half = (n) => {
                    const e = (n >> 10) & 31,
                        m = n & 1023;
                    return (n & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24);
                };
                const cur = [
                        [0.175, 0.75],
                        [0.825, 0.75],
                        [0.65, 0.1],
                    ],
                    old = [
                        [0.175, 0.75],
                        [0.825, 0.75],
                        [0.425, 0.225],
                    ];
                for (let y = 0; y < size; y++)
                    for (let x = 0; x < size; x++) {
                        const u = (x + 0.5) / size,
                            v = (y + 0.5) / size;
                        const [a, b, c] = cur;
                        const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
                        const l0 = ((b[1] - c[1]) * (u - c[0]) + (c[0] - b[0]) * (v - c[1])) / den;
                        const l1 = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (v - c[1])) / den;
                        const l = [l0, l1, 1 - l0 - l1];
                        if (Math.min(...l) <= 0.05) continue;
                        const i = (y * size + x) * 4;
                        if (half(raw[i + 3]) < 0.5) continue;
                        present++;
                        const ru = half(raw[i]),
                            rv = half(raw[i + 1]);
                        if (Math.hypot(ru, rv) > 0.002) nonzero++;
                        max = Math.max(
                            max,
                            Math.abs(ru - (l.reduce((s, w, k) => s + w * old[k][0], 0) - u)),
                            Math.abs(rv - (l.reduce((s, w, k) => s + w * old[k][1], 0) - v)),
                        );
                        depthMax = Math.max(depthMax, Math.abs(half(raw[i + 2]) - 0.5));
                    }
                read.unmap();
            }
            for (const r of [verts, inds, buf, wb, read, deltas, out, depth]) r.destroy();
            dev.destroy();
            return { compilation, validation, present, nonzero, max, depthMax };
        }, code);
        assert.deepEqual(
            result.native.compilation.filter((m) => m.type === 'error'),
            [],
        );
        assert.equal(result.native.validation, null);
        assert(result.native.present > 500 && result.native.nonzero > 500);
        assert(result.native.max < 0.001 && result.native.depthMax < 0.002);
        result.completed = true;
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
        fs.writeFileSync(
            process.argv[2] || '/tmp/u07-morph-shader-compile.json',
            JSON.stringify(result, null, 2) + '\n',
        );
        console.log(result);
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
