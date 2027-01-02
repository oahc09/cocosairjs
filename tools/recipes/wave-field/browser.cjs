// Local WebGPU readback and independent direct inverse DFT. Always writes fresh evidence.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const sha = (b) => require('node:crypto').createHash('sha256').update(b).digest('hex');
const { chromium } = require('playwright');
const { startExampleServer } = require('../../verify/competitive/competitive-example-server.cjs');
const root = path.resolve(__dirname, '../../..');
const opt = (key) => process.argv.find((a) => a.startsWith('--' + key + '='))?.slice(key.length + 3);
const out = opt('out');
assert(out, 'Use --out=<new-directory> [--bundle=<sdk.js>]');
fs.mkdirSync(out);
const sdk = path.resolve(root, opt('bundle') ?? 'build/cocosair.module.js');
const software = process.env.AIR_CI_SOFTWARE_GL === '1';
const report = { completed: false, subset: true, softwareRequested: software, errors: [], cases: [] };

function oracle(spectrum, n, cellSize) {
    const height = [],
        imaginary = [],
        normal = [];
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            let real = 0,
                imag = 0;
            for (let v = 0; v < n; v++)
                for (let u = 0; u < n; u++) {
                    const a = (2 * Math.PI * (x * u + y * v)) / n;
                    const k = 2 * (v * n + u);
                    real += spectrum[k] * Math.cos(a) - spectrum[k + 1] * Math.sin(a);
                    imag += spectrum[k] * Math.sin(a) + spectrum[k + 1] * Math.cos(a);
                }
            height.push(real / (n * n));
            imaginary.push(imag / (n * n));
        }
    const h = (x, y) => height[((y + n) % n) * n + ((x + n) % n)];
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const dx = (h(x - 1, y) - h(x + 1, y)) / (2 * cellSize);
            const dz = (h(x, y - 1) - h(x, y + 1)) / (2 * cellSize);
            const scale = 1 / Math.hypot(dx, 1, dz);
            normal.push(dx * scale, scale, dz * scale, imaginary[y * n + x]);
        }
    return { height, normal };
}

async function run() {
    let browser, server;
    try {
        const recipe = require('esbuild').buildSync({
            entryPoints: [path.join(__dirname, 'index.ts')],
            bundle: true,
            write: false,
            format: 'esm',
        }).outputFiles[0].text;
        report.sha256 = {
            sdk: sha(fs.readFileSync(sdk)),
            recipe: sha(recipe),
            probe: sha(fs.readFileSync(__filename)),
        };
        server = await startExampleServer(root);
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN || chromium.executablePath(),
            args: !software
                ? []
                : process.platform === 'win32'
                  ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader']
                  : [
                        '--enable-unsafe-webgpu',
                        '--enable-unsafe-swiftshader',
                        '--use-angle=swiftshader',
                        '--use-vulkan=swiftshader',
                        '--enable-features=Vulkan',
                        '--disable-vulkan-surface',
                    ],
        });
        report.browser = browser.version();
        const page = await browser.newPage();
        page.on('pageerror', (e) => report.errors.push(e.message));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.route('**/wave.html', (r) =>
            r.fulfill({
                contentType: 'text/html',
                body: '<link rel="icon" href="data:,"><canvas id="GameCanvas"></canvas>',
            }),
        );
        await page.route('**/wave.js', (r) => r.fulfill({ body: recipe, contentType: 'text/javascript' }));
        await page.route('**/build/**', (r) => {
            const name = new URL(r.request().url()).pathname.slice(7);
            const file = name === 'cocosair.module.js' ? sdk : path.resolve(path.dirname(sdk), name);
            if (!file.startsWith(path.dirname(sdk) + path.sep) || !fs.existsSync(file)) return r.abort();
            return r.fulfill({
                path: file,
                contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
            });
        });
        await page.goto(server.origin + '/wave.html');
        report.gpu = await page.evaluate(async () => {
            const cc = await import('/build/cocosair.module.js');
            const { createWaveField } = await import('/wave.js');
            const app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu' });
            const rt = await cc.createAirWebGPURenderTarget(app, { width: 4, height: 4, depthFormat: 'none' });
            const device = rt.device;
            const errors = [];
            device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
            const info = device.adapterInfo;
            const limits = device.limits;
            async function read(texture, channels) {
                const n = texture.width;
                const bytesPerRow = Math.ceil((n * channels * 4) / 256) * 256;
                const buffer = device.createBuffer({
                    size: bytesPerRow * n,
                    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
                });
                try {
                    const encoder = device.createCommandEncoder();
                    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [n, n]);
                    device.queue.submit([encoder.finish()]);
                    await buffer.mapAsync(GPUMapMode.READ);
                    const floats = new Float32Array(buffer.getMappedRange()),
                        data = [];
                    for (let y = 0; y < n; y++) {
                        const start = (y * bytesPerRow) / 4;
                        data.push(...floats.subarray(start, start + n * channels));
                    }
                    return data;
                } finally {
                    buffer.destroy();
                }
            }
            window.waveTest = { app, rt, device, errors, createWaveField, read };
            return {
                sameDevice: device === cc.director.root.device.nativeDevice,
                adapter: info && {
                    vendor: info.vendor,
                    architecture: info.architecture,
                    device: info.device,
                    description: info.description,
                    fallback: info.isFallbackAdapter ?? null,
                },
                limits: {
                    workgroupSizeX: limits.maxComputeWorkgroupSizeX,
                    invocations: limits.maxComputeInvocationsPerWorkgroup,
                    storageBytes: limits.maxStorageBufferBindingSize,
                    sharedBytes: limits.maxComputeWorkgroupStorageSize,
                },
            };
        });
        assert.equal(report.gpu.sameDevice, true);
        report.rejections = await page.evaluate(async () => {
            const { device, createWaveField } = window.waveTest;
            const reject = async (action) => {
                try {
                    await action();
                } catch (error) {
                    if (error instanceof RangeError) return error.message;
                    throw error;
                }
                throw Error('Invalid wave input accepted');
            };
            const odd = await reject(() => createWaveField(device, { size: 7 }));
            const overLimit =
                2 **
                (Math.floor(
                    Math.log2(
                        Math.min(
                            device.limits.maxComputeWorkgroupSizeX,
                            device.limits.maxComputeInvocationsPerWorkgroup,
                        ),
                    ),
                ) +
                    2);
            const excess = await reject(() => createWaveField(device, { size: overLimit }));
            const small = await createWaveField(device, { size: 4 });
            try {
                const truncated = await reject(() => small.update(new Float32Array(31)));
                const invalid = new Float32Array(32);
                invalid[4] = NaN;
                const nonfinite = await reject(() => small.update(invalid));
                invalid.fill(0);
                invalid[0] = 16;
                await small.update(invalid);
                const recovered = await window.waveTest.read(small.height, 1);
                return { odd, excess, truncated, nonfinite, recovered };
            } finally {
                small.dispose();
            }
        });
        assert.deepEqual(report.rejections.recovered, Array(16).fill(1));
        const n = 8,
            cellSize = 0.3;
        const spectrum = Array.from({ length: n * n * 2 }, (_, i) => Math.fround(Math.cos(i * 19.19) * 3));
        report.spectrum = spectrum;
        report.cellSize = cellSize;
        report.cases = await page.evaluate(
            async ({ spectrum, n, cellSize }) => {
                const { device, createWaveField, read } = window.waveTest;
                const field = await createWaveField(device, { size: n, cellSize });
                const source = device.createBuffer({
                    size: spectrum.length * 4,
                    usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
                });
                const results = [];
                try {
                    const input = new Float32Array(spectrum);
                    device.queue.writeBuffer(source, 0, input);
                    for (const [kind, data] of [
                        ['cpu', input],
                        ['zero', new Float32Array(input.length)],
                        ['device', source],
                    ]) {
                        await field.update(data);
                        results.push({
                            kind,
                            height: await read(field.height, 1),
                            normal: await read(field.normal, 4),
                        });
                    }
                } finally {
                    field.dispose();
                    field.dispose();
                    source.destroy();
                }
                try {
                    await field.update(new Float32Array(spectrum));
                } catch (e) {
                    if (e.message === 'Wave field disposed') return results;
                    throw e;
                }
                throw Error('Use after disposal accepted');
            },
            { spectrum, n, cellSize },
        );
        for (const row of report.cases) {
            const expected = oracle(row.kind === 'zero' ? spectrum.map(() => 0) : spectrum, n, cellSize);
            for (const key of ['height', 'normal']) {
                assert.equal(row[key].length, expected[key].length);
                assert(row[key].every(Number.isFinite));
                const error = Math.max(...row[key].map((value, i) => Math.abs(value - expected[key][i])));
                row[key + 'MaxError'] = error;
                assert(error < 0.00005, key + ' max error ' + error);
            }
        }
        report.wave = await page.evaluate(async () => {
            const { app, rt, device, errors, createWaveField, read } = window.waveTest;
            const field = await createWaveField(device, { size: 128 });
            const input = new Float32Array(128 * 128 * 2);
            input[2] = input[254] = (128 * 128) / 2;
            await field.update(input);
            const height = await read(field.height, 1);
            const error = Math.max(...height.map((v, i) => Math.abs(v - Math.cos((2 * Math.PI * (i % 128)) / 128))));
            field.dispose();
            rt.dispose();
            await device.queue.onSubmittedWorkDone();
            return { error, errors, status: (await app.close()).status };
        });
        assert(Number.isFinite(report.wave.error) && report.wave.error < 0.00005);
        assert.equal(report.wave.status, 'released');
        assert.deepEqual(report.wave.errors, []);
        assert.deepEqual(report.errors, []);
        assert.equal(report.sha256.sdk, sha(fs.readFileSync(sdk)));
        report.completed = true;
    } catch (e) {
        report.failure = e.stack;
        throw e;
    } finally {
        await browser?.close();
        await server?.close();
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
