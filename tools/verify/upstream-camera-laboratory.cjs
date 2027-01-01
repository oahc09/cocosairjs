const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { prepareCustomPipelineWorkspace, relative: customAssets } = require('./upstream-custom-pipeline-workspace.cjs');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    example = 'examples/multi-camera-depth-ao',
    out = process.env.AIR_RECEIPT_PNG_DIR;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function main() {
    const bundle = path.join(sdk, 'cocosair.module.js'),
        binding = verifySourceBinding(root, bundle);
    assert(binding.matches, JSON.stringify(binding));
    const stage = prepareCustomPipelineWorkspace(root, example.slice(9));
    const types = {
        '.js': 'application/javascript',
        '.json': 'application/json',
        '.bin': 'application/octet-stream',
        '.wasm': 'application/wasm',
        '.html': 'text/html',
    };
    const server = http.createServer((req, res) => {
        const rel = new URL(req.url, 'http://localhost').pathname.slice(1);
        if (
            ![example + '/', customAssets + '/', 'examples/shared/asset-lifecycle.js', 'build/'].some((p) =>
                rel.startsWith(p),
            )
        )
            return res.writeHead(404).end();
        const base = rel.startsWith('build/') ? sdk : stage.serveRoot,
            f = path.resolve(
                base,
                rel.startsWith('build/') ? rel.slice(6) : rel.endsWith('/') ? rel + 'index.html' : rel,
            );
        if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let browser;
    const result = {
        sdkSha256: sha(fs.readFileSync(bundle)),
        binding,
        workspace: stage.receipt,
        rows: [],
        files: Object.fromEntries(
            [
                example + '/index.html',
                example + '/src/main.js',
                example + '/example.json',
                'tools/verify/upstream-camera-laboratory.cjs',
                customAssets + '/custom-effects.json',
                customAssets + '/custom-layout.bin',
            ].map((p) => [p, sha(fs.readFileSync(path.join(root, p)))]),
        ),
    };
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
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
        const origin = 'http://127.0.0.1:' + server.address().port;
        for (const backend of ['webgl2', 'webgpu']) {
            const p = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 }),
                r = { backend, steps: [], errors: [], nativeErrors: [], shots: [] };
            result.rows.push(r);
            p.on('pageerror', (e) => {
                r.errors.push(e.message);
                console.error(backend, e.message);
            });
            p.on('console', (m) => {
                if (m.type() === 'error') console.error(backend, m.text().slice(0, 1000));
            });
            await p.route('**/*', (rt) =>
                rt
                    .request()
                    .url()
                    .startsWith(origin + '/') || rt.request().url().startsWith('data:')
                    ? rt.continue()
                    : rt.abort(),
            );
            try {
                await p.goto(origin + '/' + example + '/?step=1&renderer=' + backend);
                await p.waitForFunction(() => !!window.__cameraLaboratory, undefined, { timeout: 60000 });
                await p.evaluate(() => {
                    const a = window.__cameraLaboratory;
                    window.__nativeErrors = [];
                    a.device.nativeDevice?.addEventListener('uncapturederror', (e) =>
                        window.__nativeErrors.push(e.error.message),
                    );
                });
                async function state(name, params = null) {
                    const data = await p.evaluate(async (params) => {
                        const a = window.__cameraLaboratory;
                        if (params) for (const [k, v] of Object.entries(params)) a.set(k, v);
                        const receipt = await a.step(2),
                            device = a.device,
                            gpu = device.nativeDevice,
                            gl = device.gl;
                        async function read(rt) {
                            if (!gpu) return rt.readPixels();
                            const tex = rt.getGFXTexture().getTextureHandle(),
                                w = tex.width,
                                h = tex.height,
                                bpr = Math.ceil((w * 4) / 256) * 256,
                                b = gpu.createBuffer({
                                    size: bpr * h,
                                    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                                });
                            try {
                                const e = gpu.createCommandEncoder();
                                e.copyTextureToBuffer(
                                    { texture: tex },
                                    { buffer: b, bytesPerRow: bpr, rowsPerImage: h },
                                    { width: w, height: h, depthOrArrayLayers: 1 },
                                );
                                gpu.queue.submit([e.finish()]);
                                await b.mapAsync(GPUMapMode.READ);
                                const bts = new Uint8Array(b.getMappedRange()),
                                    res = new Uint8Array(w * h * 4);
                                for (let y = 0; y < h; y++) res.set(bts.subarray(y * bpr, y * bpr + w * 4), y * w * 4);
                                return res;
                            } finally {
                                b.destroy();
                            }
                        }
                        const samples = [];
                        for (const t of a.targets) {
                            const bytes = await read(t),
                                hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
                                    b.toString(16).padStart(2, '0'),
                                ).join('');
                            let green = 0,
                                red = 0,
                                gray = 0;
                            for (let i = 0; i < bytes.length; i += 4) {
                                green += +(bytes[i + 1] > 120 && bytes[i + 1] > bytes[i] * 2);
                                red += +(bytes[i] > 100 && bytes[i] > bytes[i + 1] * 2);
                                gray += +(
                                    bytes[i] < 240 &&
                                    Math.abs(bytes[i] - bytes[i + 1]) <= 1 &&
                                    Math.abs(bytes[i] - bytes[i + 2]) <= 1
                                );
                            }
                            samples.push({ hash, green, red, gray });
                        }
                        return {
                            receipt,
                            samples,
                            errors: window.__nativeErrors.slice(),
                            glError: gl?.getError() ?? 0,
                        };
                    }, params);
                    r.steps.push({ name, ...data });
                    await p.evaluate(
                        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
                    );
                    const bytes = await p.locator('canvas').screenshot();
                    const im = PNG.sync.read(bytes);
                    let visibleGreen = 0;
                    for (let y = 0; y < im.height; y++)
                        for (let x = Math.ceil(im.width / 2); x < im.width; x++) {
                            const i = (y * im.width + x) * 4;
                            visibleGreen += +(
                                im.data[i + 1] > 100 &&
                                im.data[i + 1] > im.data[i] * 2 &&
                                im.data[i + 1] > im.data[i + 2] * 2
                            );
                        }
                    let redY = 0,
                        redCount = 0,
                        floorY = 0,
                        floorCount = 0;
                    for (let y = 0; y < im.height; y++)
                        for (let x = 0; x < Math.floor(im.width / 2); x++) {
                            const i = (y * im.width + x) * 4,
                                R = im.data[i],
                                G = im.data[i + 1],
                                B = im.data[i + 2];
                            if (R > 110 && R > G * 1.3 && G > B * 1.15) {
                                redY += y;
                                redCount++;
                            }
                            if (B > 105 && G > R * 1.18 && B > R * 1.18) {
                                floorY += y;
                                floorCount++;
                            }
                        }
                    r.shots.push({
                        name,
                        sha256: sha(bytes),
                        bytes: bytes.length,
                        width: im.width,
                        height: im.height,
                        visibleGreen,
                        redCenterY: redCount ? redY / redCount : null,
                        floorCenterY: floorCount ? floorY / floorCount : null,
                    });
                    if (out) {
                        fs.mkdirSync(out, { recursive: true });
                        fs.writeFileSync(path.join(out, backend + '-' + name + '.png'), bytes);
                    }
                    assert(!data.glError && !data.errors.length, name + ': ' + JSON.stringify(data.errors));
                    return data;
                }
                const initial = await state('initial');
                const check = (d, req, ao) => {
                    const s = d.receipt;
                    assert.deepEqual(s.forward, [1, 1]);
                    assert(s.depthSlots[0] && s.depthSlots[1] && s.depthSlots[0] !== s.depthSlots[1]);
                    assert.deepEqual(s.aoCounts, ao ? [4, 0, 0, 0] : [0, 0, 0, 0]);
                    assert.deepEqual(s.requests.map((x) => x.who).sort(), req);
                    assert(s.requests.every((x) => x.source === s.depthSlots[x.who === 'A' ? 0 : 1]));
                    assert(s.aoInputs.every((x) => x.who === 'A' && x.source === s.depthSlots[0]));
                };
                check(initial, [], true);
                assert(initial.samples[0].red > 100 && initial.samples[1].green > 100);
                const one = await state('request-b', { depthB: true });
                check(one, ['B'], true);
                assert.equal(one.samples[0].hash, initial.samples[0].hash);
                assert.equal(one.samples[1].gray, initial.samples[1].green);
                const both = await state('both', { depthA: true });
                check(both, ['A', 'B'], true);
                const off = await state('no-ao', { ao: false });
                check(off, ['A', 'B'], false);
                const reverse = await state('reverse', { reverse: true });
                check(reverse, ['A', 'B'], false);
                assert.deepEqual(
                    reverse.samples.map((x) => x.hash),
                    off.samples.map((x) => x.hash),
                );
                const restored = await state('release', { depthA: false, depthB: false });
                check(restored, [], false);
                assert.equal(restored.samples[1].hash, initial.samples[1].hash);
                const changed = await state('shape-rotate', { shape: 1 });
                assert.notEqual(changed.samples[1].hash, initial.samples[1].hash);
                await p.evaluate(() => window.__cameraLaboratory.reset());
                const reset = await state('reset');
                check(reset, [], true);
                assert.deepEqual(
                    reset.samples.map((x) => x.hash),
                    initial.samples.map((x) => x.hash),
                );
                // Trusted actual UI controls, not only diagnostic setter calls.
                await p.evaluate(() => {
                    document.body.dataset.test = 'ui';
                });
                await p.getByRole('button', { name: 'Depth B' }).click();
                const trusted = await state('trusted-depth-button');
                check(trusted, ['B'], true);
                assert.equal(await p.locator('#depthB').getAttribute('aria-pressed'), 'true');
                await p.getByRole('button', { name: 'Reset', exact: true }).click();
                await p.evaluate(() => {
                    document.body.dataset.test = 'on';
                });
                await p.setViewportSize({ width: 364, height: 384 });
                await p.waitForFunction(
                    () => {
                        const s = window.__cameraLaboratory.receipt();
                        return s.extent.join(',') === '364,384' && s.displayWindow.join(',') === '364,384';
                    },
                    undefined,
                    { timeout: 15000 },
                );
                const mobile = await state('portrait-resize');
                check(mobile, [], true);
                assert.deepEqual(mobile.receipt.extent, [364, 384]);
                assert.deepEqual(
                    mobile.samples.map((x) => x.hash),
                    initial.samples.map((x) => x.hash),
                );
                const portrait = r.shots.at(-1);
                assert.deepEqual([portrait.width, portrait.height], [364, 384]);
                assert(
                    portrait.visibleGreen > 80,
                    'actual composed portrait must contain the restored green cutout, not the stale depth frame',
                );
                assert(
                    portrait.floorCenterY > portrait.redCenterY + 10,
                    'actual sampled portrait floor must stay below solids on both native backends',
                );
                const initialShot = r.shots.find((x) => x.name === 'initial');
                assert(initialShot.floorCenterY > initialShot.redCenterY + 15, 'actual native desktop panels upright');
                await p.evaluate(() => window.__cameraLaboratory.close());
                r.closed = true;
                assert.deepEqual(r.errors, []);
            } catch (e) {
                r.failure = e.stack || String(e);
                console.error(r.failure);
            } finally {
                await p.close();
            }
        }
    } finally {
        console.log(JSON.stringify(result, null, 2));
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
    if (result.rows.some((r) => r.failure)) process.exitCode = 1;
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
