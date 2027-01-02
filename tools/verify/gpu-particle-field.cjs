const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { verifySourceBinding } = require('../build/source-binding.cjs');

const root = path.resolve(__dirname, '../..');
const bundle = path.resolve(
    root,
    process.argv.find((arg) => arg.startsWith('--bundle='))?.slice(9) ?? 'build/cocosair.module.js',
);
assert(verifySourceBinding(root, bundle).matches, 'Rebuild the source-bound SDK first');
const origin = 'http://127.0.0.1:4173/';
const fixture = 'test/fixtures/gpu-particle-field/';
const offscreen = process.env.AIR_GPU_PARTICLE_SOFTWARE === '1';
const flags = offscreen
    ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']
    : [];

(async () => {
    const browser = await chromium.launch({
        headless: process.env.AIR_GPU_PARTICLE_HEADED !== '1',
        executablePath: process.env.AIR_EVIDENCE_BROWSER_EXECUTABLE,
        args: flags,
    });
    const setup = async () => {
        const page = await browser.newPage({ viewport: { width: 520, height: 460 }, deviceScaleFactor: 1 });
        if (offscreen)
            await page.addInitScript(() => {
                // Test-only substitution for a known Linux headless canvas/compositor issue.
                // Keep normal AIR bootstrap and the actual browser GPUDevice; replace only
                // canvas presentation with a real, readback-capable native GPU texture.
                const context = HTMLCanvasElement.prototype.getContext;
                const shims = new WeakMap();
                HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
                    if (type !== 'webgpu' || this.id !== 'GameCanvas') return context.call(this, type, ...rest);
                    let shim = shims.get(this);
                    if (!shim) {
                        const canvas = this;
                        let config, texture;
                        const drop = () => {
                            texture?.destroy();
                            texture = undefined;
                        };
                        shim = {
                            configure(next) {
                                drop();
                                config = next;
                            },
                            unconfigure() {
                                drop();
                                config = undefined;
                            },
                            getConfiguration() {
                                return config;
                            },
                            getCurrentTexture() {
                                const width = Math.max(1, canvas.width),
                                    height = Math.max(1, canvas.height);
                                if (texture && (width !== texture.width || height !== texture.height)) drop();
                                texture ??= config.device.createTexture({
                                    label: 'test-only offscreen canvas substitute',
                                    size: [width, height],
                                    format: config.format,
                                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
                                });
                                return texture;
                            },
                        };
                        shims.set(this, shim);
                    }
                    return shim;
                };
            });
        await page.route(origin + '**', async (route) => {
            const name = new URL(route.request().url()).pathname.slice(1);
            if (!/^(?:(?:build\/(?:webgpu\/)?)|(?:test\/fixtures\/gpu-particle-field\/))[a-zA-Z0-9_.-]+$/.test(name))
                return route.fulfill({ status: 404 });
            const types = {
                '.js': 'text/javascript',
                '.wasm': 'application/wasm',
                '.html': 'text/html; charset=utf-8',
                '.json': 'application/json',
            };
            const file =
                name === 'build/cocosair.module.js'
                    ? bundle
                    : name.startsWith('build/')
                      ? path.join(path.dirname(bundle), name.slice(6))
                      : path.join(root, name);
            return route.fulfill({ path: file, contentType: types[path.extname(name)] });
        });
        return page;
    };
    try {
        const page = await setup();
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));
        page.on('console', (entry) => {
            if (entry.type() === 'error') errors.push(entry.text());
        });
        await page.goto(origin + fixture + 'index.html?manual=1');
        await page.waitForFunction(() => Boolean(window.__gpuParticleDemo), {}, { timeout: 30000 });
        const report = await page.evaluate(async () => {
            const cc = await import('/build/cocosair.module.js');
            const owner = cc.director.root.device;
            const native = owner.nativeDevice;
            if (!native || owner.gfxAPI !== cc.gfx.API.WEBGPU) throw Error('native WebGPU required');
            native.pushErrorScope('validation');
            const test = (condition, message) => {
                if (!condition) throw Error(message);
            };
            const expectError = async (fn, code) => {
                try {
                    await fn();
                } catch (error) {
                    test(error.code === code || error.name === code, String(error));
                    return;
                }
                throw Error('missing ' + code);
            };
            const alloc = native.createBuffer;
            const observed = new Map(),
                destroyed = new Set();
            native.createBuffer = function (info) {
                const b = alloc.call(native, info);
                if (info.label?.startsWith('AIR particle ')) {
                    observed.set(info.label, b);
                    const d = b.destroy;
                    b.destroy = function () {
                        destroyed.add(b);
                        return d.call(b);
                    };
                }
                return b;
            };
            const writes = [];
            const write = native.queue.writeBuffer;
            native.queue.writeBuffer = function (b, ...rest) {
                if (b.label.startsWith('AIR particle ')) writes.push(b.label);
                return write.call(this, b, ...rest);
            };
            const get = (key) => observed.get('AIR particle ' + key);
            const read = async (buffer, bytes, Type) => {
                const staging = native.createBuffer({
                    size: bytes,
                    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                });
                try {
                    const enc = native.createCommandEncoder();
                    enc.copyBufferToBuffer(buffer, 0, staging, 0, bytes);
                    native.queue.submit([enc.finish()]);
                    await staging.mapAsync(GPUMapMode.READ);
                    return [...new Type(staging.getMappedRange())];
                } finally {
                    staging.destroy();
                }
            };
            const image = async (texture) => {
                const row = Math.ceil((texture.width * 4) / 256) * 256;
                const buffer = native.createBuffer({
                    size: row * texture.height,
                    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                });
                try {
                    const enc = native.createCommandEncoder();
                    enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [
                        texture.width,
                        texture.height,
                        1,
                    ]);
                    native.queue.submit([enc.finish()]);
                    await buffer.mapAsync(GPUMapMode.READ);
                    const src = new Uint8Array(buffer.getMappedRange());
                    return Array.from({ length: texture.height }, (_, i) => [
                        ...src.subarray(i * row, i * row + texture.width * 4),
                    ]).flat();
                } finally {
                    buffer.destroy();
                }
            };
            const tex = (width, height) =>
                native.createTexture({
                    size: [width, height],
                    format: 'rgba8unorm',
                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
                });
            await expectError(() => cc.createAirGpuParticleField({ count: 65537 }), 'AIR_E_GPU_PARTICLE_OPTION');
            await expectError(
                () => cc.createAirGpuParticleField({ count: 1, initialState: new Float32Array(0) }),
                'AIR_E_GPU_PARTICLE_OPTION',
            );
            const abort = new AbortController();
            abort.abort();
            await expectError(() => cc.createAirGpuParticleField({ count: 2, signal: abort.signal }), 'AbortError');
            const field = await cc.createAirGpuParticleField({
                count: 3,
                format: 'rgba8unorm',
                initialState: new Float32Array([0, 0, 0, 0, 0.029, 0, 0, 0, 0.74, 0.71, 0, 0]),
            });
            const small = tex(384, 256);
            const resize = tex(257, 191);
            const before = await read(get('state'), 96, Float32Array);
            const start = writes.length;
            await expectError(() => field.step({ dt: 1 }), 'AIR_E_GPU_PARTICLE_OPTION');
            field.stepAndDraw(
                {
                    dt: 1 / 60,
                    spring: 0,
                    drag: 0,
                    linkRadius: 0.031,
                    pointer: { x: 0, y: -0.06, strength: 6, radius: 0.22 },
                },
                { texture: small, gain: 1.7, pointSize: 0.6 },
            );
            const pushed = await read(get('state'), 96, Float32Array);
            const links = await read(get('links'), 12, Uint32Array);
            // Independent scalar check for particle at origin: no spring or drag.
            const u = 0.06 / 0.22;
            const vx = (-(1 - u * u * (3 - 2 * u)) * 6) / 60;
            test(Math.abs(pushed[2] - vx) < 2e-6 && Math.abs(pushed[0] - vx / 60) < 2e-6, 'integrator reference');
            test(JSON.stringify(links) === '[1,0,4294967295]', 'same-step spatial match');
            const withLinks = await image(small);
            field.draw({ texture: small, links: false, gain: 1.7, pointSize: 0.6 });
            const pointsOnly = await image(small);
            const edgePixels = pointsOnly.filter((byte, i) => i % 4 === 2 && withLinks[i] > byte + 2).length;
            test(edgePixels > 0, 'actual same-step GPU neighbor link pixels');
            field.step({ dt: 1 / 60, spring: 0, drag: 0, linkRadius: 0 });
            const inertial = await read(get('state'), 96, Float32Array);
            test(inertial[0] < pushed[0] && inertial[2] === pushed[2], 'inertia after pointer release');
            test(
                (await read(get('links'), 12, Uint32Array)).every((n) => n === 0xffffffff),
                'radius zero invalidates old links',
            );
            field.draw({ texture: resize });
            const resized = await image(resize);
            test(
                field.info.stepCount === 2 && resized.some((byte, i) => i % 4 === 2 && byte > 30),
                'paused draw to new dimensions',
            );
            test(
                writes.slice(start).every((label) => label === 'AIR particle step' || label === 'AIR particle view'),
                'steady state writes uniforms only',
            );
            const retired = [...observed.values()];
            field.dispose();
            field.dispose();
            test(retired.every((b) => destroyed.has(b)) && field.info.gpuBytes === 0, 'native buffer release');
            await expectError(() => field.draw({ texture: small }), 'AIR_E_GPU_PARTICLE_DISPOSED');
            small.destroy();
            resize.destroy();

            const large = await cc.createAirGpuParticleField({ count: 65536, format: 'rgba8unorm', seed: 11 });
            const largeTexture = tex(256, 256);
            const largeStart = writes.length;
            large.stepAndDraw({ dt: 1 / 60 }, { texture: largeTexture, pointSize: 0.55 });
            const expectedStart = await read(get('state'), 32, Float32Array);
            const pixels = await image(largeTexture);
            const largeBrightPixels = pixels.filter((v, i) => i % 4 === 2 && v > 55).length;
            test(largeBrightPixels > 500 && expectedStart.every(Number.isFinite), 'actual 64K output');
            test(
                writes
                    .slice(largeStart)
                    .every((label) => label === 'AIR particle step' || label === 'AIR particle view'),
                '64K uniforms only',
            );
            const largeInfo = large.info;
            large.dispose();
            largeTexture.destroy();
            test((await native.popErrorScope()) === null, 'native GPU validation errors');
            return {
                api: owner.gfxAPI,
                before: before[0],
                pushed: pushed[0],
                inertial: inertial[0],
                edgePixels,
                largeBrightPixels,
                largeInfo,
            };
        });
        assert.deepEqual(errors, []);
        await page.close();

        const interactive = await setup();
        const demoErrors = [];
        interactive.on('pageerror', (error) => demoErrors.push(String(error)));
        interactive.on('console', (entry) => {
            if (entry.type() === 'error') demoErrors.push(entry.text());
        });
        await interactive.goto(origin + fixture + 'index.html');
        await interactive.waitForFunction(() => window.__gpuParticleDemo?.field?.info.stepCount >= 3);
        const grab = () =>
            offscreen
                ? interactive.evaluate(async () => {
                      const canvas = document.querySelector('#GameCanvas');
                      const context = canvas.getContext('webgpu');
                      const tex = context.getCurrentTexture(),
                          gpu = context.getConfiguration().device;
                      const stride = Math.ceil((tex.width * 4) / 256) * 256;
                      const staging = gpu.createBuffer({
                          size: stride * tex.height,
                          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
                      });
                      try {
                          const cmd = gpu.createCommandEncoder();
                          cmd.copyTextureToBuffer({ texture: tex }, { buffer: staging, bytesPerRow: stride }, [
                              tex.width,
                              tex.height,
                          ]);
                          gpu.queue.submit([cmd.finish()]);
                          await staging.mapAsync(GPUMapMode.READ);
                          const bytes = new Uint8Array(staging.getMappedRange());
                          let hash = 0,
                              bright = 0;
                          for (let i = 0; i < bytes.length; i++) {
                              hash = Math.imul(hash ^ bytes[i], 16777619);
                              if (i % 4 !== 3 && bytes[i] > 30) bright++;
                          }
                          if (bright < 100) throw Error('missing real preview rendering');
                          return String(hash);
                      } finally {
                          staging.destroy();
                      }
                  })
                : interactive.screenshot().then((data) => createHash('sha256').update(data).digest('hex'));
        const first = await grab();
        await interactive.mouse.move(393, 221);
        await interactive.mouse.down();
        await interactive.mouse.move(359, 241, { steps: 3 });
        await interactive.waitForFunction(() => window.__gpuParticleDemo.field.info.stepCount > 8);
        await interactive.mouse.up();
        const after = await grab();
        assert.notEqual(first, after, 'live pointer motion must change the rendered image');
        await interactive.locator('#pause').click();
        const paused = await interactive.evaluate(() => window.__gpuParticleDemo.field.info.stepCount);
        await interactive.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        assert.equal(await interactive.evaluate(() => window.__gpuParticleDemo.field.info.stepCount), paused);
        assert.deepEqual(demoErrors, []);
        const released = await interactive.evaluate(async () => {
            await window.__gpuParticleDemo.app.close();
            return window.__gpuParticleDemo.field.info.disposed;
        });
        assert(released, 'demo releases its owned engine handle');
        const result = {
            browser: browser.version(),
            software: offscreen,
            presentation: offscreen ? 'offscreen-native-readback' : 'canvas',
            sdkSha256: createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
            ...report,
            interactive: true,
        };
        console.log(JSON.stringify(result));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
