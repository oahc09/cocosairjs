const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    assert = require('node:assert/strict'),
    crypto = require('node:crypto'),
    { chromium } = require('playwright'),
    { PNG } = require('pngjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
async function main() {
    const root = path.resolve(__dirname, '../..'),
        sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        bundle = path.join(sdk, 'cocosair.module.js'),
        fixture = path.join(root, 'test/fixtures/volumetric-particle-native'),
        out = process.env.AIR_RECEIPT_PNG_DIR;
    if (out) fs.mkdirSync(out, { recursive: true });
    const report = {
        completed: false,
        scope: 'Same-source native WebGPU optical integration and Cocos camera scene, Chromium software GPU only',
        sourceBinding: verifySourceBinding(root, bundle),
        sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
        backends: [],
    };
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<style>html,body{width:100%;height:100%;margin:0;background:#08111c}canvas{display:block;width:192px;height:192px}</style><canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>',
                );
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = p.startsWith('/fixture/')
            ? path.resolve(fixture, p.slice(9))
            : p.startsWith('/build/')
              ? path.resolve(sdk, p.slice(7))
              : null;
        if (
            !f ||
            (!f.startsWith(fixture + path.sep) && !f.startsWith(sdk + path.sep)) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
        assert(report.sourceBinding.matches, JSON.stringify(report.sourceBinding));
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
        report.browser = browser.version();
        for (const backend of process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgpu', 'webgl2']) {
            const page = await browser.newPage({ viewport: { width: 192, height: 192 }, deviceScaleFactor: 1 });
            const r = { backend, errors: [], external: [], screenshots: [], business: [], multiple: [] };
            report.backends.push(r);
            page.on('pageerror', (e) => {
                r.errors.push(e.message);
                console.error(e.message);
            });
            page.on('console', (msg) => {
                if (msg.type() === 'error' || msg.type() === 'warning') {
                    r.errors.push(msg.text());
                    console.error(msg.text());
                }
            });
            await page.route('**/*', (route) =>
                route
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? route.continue()
                    : (r.external.push(route.request().url()), route.abort()),
            );
            await page.goto(origin + '/?renderer=' + backend);
            await page.waitForFunction(() => window.volumeReady, undefined, { timeout: 35000 });
            async function capture(label) {
                const bytes = await page.locator('canvas').screenshot({
                    timeout: 20000,
                    ...(out ? { path: path.join(out, backend + '-' + label + '.png') } : {}),
                });
                const img = PNG.sync.read(bytes),
                    colors = new Set();
                let nonBlack = 0,
                    changedAbove150 = 0,
                    changed = 0;
                const bg = Array.from(img.data.slice(0, 3));
                for (let i = 0; i < img.data.length; i += 4) {
                    colors.add(img.data[i] * 65536 + img.data[i + 1] * 256 + img.data[i + 2]);
                    if (Math.max(...bg.map((v, c) => Math.abs(v - img.data[i + c]))) > 5) {
                        changed++;
                        if (Math.floor(i / 4 / img.width) < 150) changedAbove150++;
                    }
                    if (Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) > 35) nonBlack++;
                }
                const a = {
                    label,
                    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
                    distinctRGB: colors.size,
                    changed,
                    changedAbove150,
                    nonBlack,
                };
                r.screenshots.push(a);
                assert(a.distinctRGB > 5 && a.nonBlack > 100, JSON.stringify(a));
                return a;
            }
            if (backend === 'webgpu') {
                r.capabilities = await page.evaluate(() => volumeNative.capabilities);
                assert.equal(r.capabilities.native, true);
                r.analytic = await page.evaluate(() => volumeNative.analytic());
                console.error('analytic', JSON.stringify(r.analytic));
                for (const a of r.analytic.rows) {
                    assert.equal(a.error, null, JSON.stringify(a));
                    assert(a.relative < 0.03 && a.maxRGBError < 0.004, JSON.stringify(a));
                }
                assert.equal(r.analytic.rows.length, 14);
                assert.equal(r.analytic.deposit.active.length, 8);
                assert(Math.abs(r.analytic.deposit.total - 1) < 0.003);
                assert.equal(r.analytic.deposit.padNonzero, 0);
                assert(r.analytic.deposit.active.every((a) => Math.abs(a.v - 0.125) < 0.001));
                assert.equal(r.analytic.lowres.occludedWrong, 0);
                assert(r.analytic.lowres.visibleDarkened > 100);
                await capture('optics');
                for (const [profile, count] of [
                    ['smoke', 1000],
                    ['fire', 10000],
                    ['fog', 50000],
                ]) {
                    const a = await page.evaluate(([p, n]) => volumeNative.business(p, n), [profile, count]);
                    r.business.push(a);
                    console.error(
                        'business',
                        profile,
                        JSON.stringify({ ...a, steady: { ...a.steady, writes: a.steady.writes.length } }),
                    );
                    assert.equal(a.error, null);
                    assert.equal(a.count, count);
                    assert.equal(a.nonfinite, 0);
                    assert(a.changed > 50 && a.occupied > 20 && a.densitySum > 0 && a.atlasMoves, JSON.stringify(a));
                    assert.equal(a.steady.maps, 0);
                    assert.equal(a.steady.builds, 9);
                    assert(
                        a.steady.writes.length > 0 && a.steady.writes.every((x) => x.bytes <= 192),
                        JSON.stringify(a.steady),
                    );
                    assert(a.pausedImageExact && a.resetImageExact && a.resetAtlasExact, JSON.stringify(a));
                    assert.equal(a.pausedAtlasBuilds, 0);
                    assert(profile === 'fire' ? a.emissionSum > 0 : a.emissionSum === 0, JSON.stringify(a));
                    await capture(profile + '-' + count);
                }
                r.nativeOcclusion = await page.evaluate(() => volumeNative.nativeOcclusion());
                console.error('nativeOcclusion', JSON.stringify(r.nativeOcclusion));
                assert(
                    r.nativeOcclusion.cover > 100 && r.nativeOcclusion.wrong === 0 && r.nativeOcclusion.darken > 100,
                    JSON.stringify(r.nativeOcclusion),
                );
                await capture('scene-occlusion');
                r.light = await page.evaluate(() => volumeNative.lightCase());
                console.error('light', JSON.stringify(r.light));
                assert(
                    r.light.unshadowed > r.light.shadowed && r.light.shadowed > r.light.dark,
                    JSON.stringify(r.light),
                );
                await capture('self-shadow');
                for (const n of [1, 2, 4]) {
                    const a = await page.evaluate((n) => volumeNative.multiple(n), n);
                    r.multiple.push(a);
                    console.error('multiple', n, JSON.stringify(a));
                    assert.equal(a.active.length, n);
                    assert(a.active.every((f) => f.gpuBytes > 0 && f.drawCount === 1 && f.atlasBuilds === 1));
                    assert(a.disposed.disposed && a.disposed.gpuBytes === 0);
                    assert(a.peers.every((f) => !f.disposed && f.gpuBytes > 0));
                    await capture('volumes-' + n);
                }
                r.lifecycle = await page.evaluate(() => volumeNative.lifecycle());
                console.error('lifecycle', JSON.stringify(r.lifecycle));
                assert(
                    r.lifecycle.moved &&
                        r.lifecycle.retainedAtlas &&
                        r.lifecycle.clearExact &&
                        r.lifecycle.clearAtlasZero &&
                        r.lifecycle.rebuiltVisible,
                    JSON.stringify(r.lifecycle),
                );
                assert(
                    r.lifecycle.newGeneration &&
                        r.lifecycle.resized.gpuBytes < r.lifecycle.first.gpuBytes &&
                        r.lifecycle.disposed.gpuBytes === 0 &&
                        r.lifecycle.refused === 'AIR_E_VOLUME_DISPOSED',
                    JSON.stringify(r.lifecycle),
                );
                assert(/destroyed/i.test(r.lifecycle.retiredError || ''), JSON.stringify(r.lifecycle));
                await capture('new-generation');
                r.closed = await page.evaluate(() => volumeNative.close());
                assert(r.closed.disposed.disposed && r.closed.disposed.gpuBytes === 0);
            } else {
                r.fallback = await page.evaluate(() => ({ ...volumeFallback, close: undefined }));
                console.error('fallback', JSON.stringify(r.fallback));
                assert.equal(r.fallback.capabilities.native, false);
                assert.equal(r.fallback.refused, 'AIR_E_VOLUME_DEVICE');
                assert.equal(r.fallback.kind, 'billboard-2d');
                assert.equal(r.fallback.opticalDepth, false);
                assert.equal(r.fallback.selfShadow, false);
                assert(r.fallback.count > 0 && r.fallback.count === r.fallback.paused, JSON.stringify(r.fallback));
                assert.equal(r.fallback.glError, 0);
                const image = await capture('explicit-fallback');
                assert(image.changedAbove150 > 300, JSON.stringify(image));
                await page.evaluate(() => volumeFallback.close());
            }
            assert.equal(r.external.length, 0);
            // All GPU validation errors and exceptions are fatal; ordinary software-adapter notices are retained.
            assert(
                !r.errors.some((e) => /validation|uncaught|invalid|error|destroyed|not allowed/i.test(e)),
                JSON.stringify(r.errors),
            );
            await page.close();
        }
        report.completed = true;
    } catch (e) {
        report.failure = e.stack || String(e);
        process.exitCode = 1;
        console.error(report.failure);
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
        console.log(JSON.stringify(report, null, 2));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
