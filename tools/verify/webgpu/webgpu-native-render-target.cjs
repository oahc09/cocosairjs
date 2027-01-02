const assert = require('node:assert/strict'),
    fs = require('node:fs'),
    path = require('node:path'),
    crypto = require('node:crypto');
const { startExampleServer } = require('../competitive/competitive-example-server.cjs');
const { chromium } = require('playwright-core');
const { PNG } = require('pngjs');
(async () => {
    const root = path.resolve(__dirname, '../../..'),
        build = path.resolve(process.env.AIR_BUILD_DIR || path.join(root, 'build'));
    const server = await startExampleServer(root);
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            args:
                process.env.AIR_CI_SOFTWARE_GL === '1'
                    ? [
                          '--enable-unsafe-webgpu',
                          '--enable-unsafe-swiftshader',
                          '--use-angle=swiftshader',
                          '--use-vulkan=swiftshader',
                          '--enable-features=Vulkan',
                          '--disable-vulkan-surface',
                      ]
                    : [],
        });
        const ctx = await browser.newContext({ viewport: { width: 128, height: 96 }, deviceScaleFactor: 1 });
        await ctx.route('**/build/**', (route) => {
            const file = path.resolve(build, new URL(route.request().url()).pathname.slice(7));
            if (!file.startsWith(build + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({
                path: file,
                contentType: file.endsWith('.js')
                    ? 'text/javascript'
                    : file.endsWith('.wasm')
                      ? 'application/wasm'
                      : 'application/octet-stream',
            });
        });
        const open = async (renderer) => {
            const p = await ctx.newPage(),
                errors = [];
            p.on('pageerror', (e) => errors.push(String(e)));
            p.on('console', (m) => {
                if (m.type() === 'error') errors.push(m.text());
            });
            await p.goto(server.origin + '/test/fixtures/webgpu-native-render-target/?renderer=' + renderer);
            await p.waitForFunction(() => window.probe || window.failure, null, { timeout: 100000 });
            assert.equal(await p.evaluate(() => window.failure), undefined);
            return { p, errors };
        };
        const { p, errors } = await open('webgpu');
        const snapshot = async (method) => {
            await p.evaluate((method) => probe[method](), method);
            const b = PNG.sync.read(await p.locator('canvas').screenshot());
            return [
                ...b.data.subarray(
                    (b.width * Math.floor(b.height / 2) + Math.floor(b.width / 2)) * 4,
                    (b.width * Math.floor(b.height / 2) + Math.floor(b.width / 2)) * 4 + 4,
                ),
            ];
        };
        const mrt = await p.evaluate(() => probe.mrtResult);
        assert.deepEqual(mrt, { depth: 'depth24plus', color: 'rgba16float' });
        const mrtPixel = await snapshot('drawMrt');
        assert.ok(mrtPixel[0] > 50 && mrtPixel[0] < 80 && mrtPixel[1] === 255 && mrtPixel[2] > 180);
        const before = await p.evaluate(() => probe.observed());
        assert.deepEqual(before, {
            size: [8, 4],
            depthSize: [8, 4],
            color: 'rgba16float',
            depth: 'depth32float',
            usage: [20, 20],
            generation: 1,
            owner: true,
        });
        const first = await snapshot('draw');
        assert.ok(first[0] > 195 && first[0] < 210 && first[1] > 55 && first[1] < 70 && first[2] > 45 && first[2] < 60);
        const reject = await p.evaluate(() => probe.reject());
        assert.deepEqual(reject, { bad: 'AIR_E_WEBGPU_TARGET_SIZE', still: true });
        const resized = await p.evaluate(() => probe.resize());
        assert.deepEqual(resized, {
            ...before,
            size: [4, 2],
            depthSize: [4, 2],
            generation: 2,
            changed: true,
            retired: [1, 1],
        });
        assert.equal(await p.evaluate(() => probe.duplicate()), true);
        const second = await snapshot('draw');
        assert.deepEqual(second, first);
        assert.equal(await p.evaluate(() => probe.legacyResult), 'AIR_E_RENDER_TARGET_DEVICE');
        const disposed = await p.evaluate(() => probe.close());
        assert.deepEqual(disposed, {
            result: 'AIR_E_WEBGPU_TARGET_DISPOSED',
            autoDisposed: true,
            destroyed: [1, 1, 1, 1, 1],
        });
        assert.deepEqual(errors, []);
        await p.close();
        const gl = await open('webgl2');
        const glResult = await gl.p.evaluate(() => probe.result);
        assert.equal(glResult.before.framebufferComplete, true);
        assert.equal(glResult.after.width, 4);
        assert.equal(glResult.after.height, 2);
        assert.equal(glResult.disposed, true);
        assert.equal(glResult.unsupported, 'AIR_E_WEBGPU_TARGET_DEVICE');
        await gl.p.evaluate(() => probe.close());
        assert.deepEqual(gl.errors, []);
        await gl.p.close();
        console.log(
            JSON.stringify(
                {
                    browser: browser.version(),
                    softwareRequested: process.env.AIR_CI_SOFTWARE_GL === '1',
                    bundleSHA256: crypto
                        .createHash('sha256')
                        .update(fs.readFileSync(path.join(build, 'cocosair.module.js')))
                        .digest('hex'),
                    mrt,
                    mrtPixel,
                    before,
                    first,
                    reject,
                    resized,
                    second,
                    disposed,
                    glResult,
                },
                null,
                2,
            ),
        );
    } finally {
        await browser?.close();
        await server.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
