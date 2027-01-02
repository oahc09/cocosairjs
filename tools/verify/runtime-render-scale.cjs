const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { startExampleServer } = require('./competitive/competitive-example-server.cjs');
const { PNG } = require('pngjs');
const { chromium } = require('playwright-core');
async function main() {
    const root = path.resolve(__dirname, '../..'),
        build = path.resolve(process.env.AIR_BUILD_DIR || path.join(root, 'build'));
    const js = fs.readFileSync(path.join(build, 'cocosair.module.js'));
    if (!js.includes('setAirRenderScale')) throw Error('Build the candidate runtime first');
    const server = await startExampleServer(root);
    let browser;
    const software = process.env.AIR_CI_SOFTWARE_GL === '1';
    const reports = {
        bundleSha256: crypto.createHash('sha256').update(js).digest('hex'),
        softwareRequested: software,
        backends: {},
    };
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            args: software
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
        reports.browser = browser.version();
        const ctx = await browser.newContext({ viewport: { width: 260, height: 180 }, deviceScaleFactor: 2 });
        await ctx.route('**/build/**', async (route) => {
            const name = new URL(route.request().url()).pathname.slice('/build/'.length);
            const file = path.resolve(build, name);
            if (!file.startsWith(build + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({
                path: file,
                contentType: name.endsWith('.js')
                    ? 'text/javascript'
                    : name.endsWith('.wasm')
                      ? 'application/wasm'
                      : 'application/octet-stream',
            });
        });
        for (const renderer of ['webgl2', 'webgpu']) {
            const open = async () => {
                const p = await ctx.newPage();
                await p.goto(server.origin + '/test/fixtures/runtime-render-scale/?renderer=' + renderer);
                await p.waitForFunction(() => !!window.probe || !!window.failure, null, { timeout: 100000 });
                assert.equal(await p.evaluate(() => window.failure), undefined);
                return p;
            };
            const p = await open(),
                other = await open();
            const report = (reports.backends[renderer] = { steps: [] });
            const observe = async (page, w, h) => {
                const c = page.locator('canvas').first(),
                    rect = await c.boundingBox();
                await page.mouse.click(rect.x + rect.width / 3, rect.y + rect.height / 4);
                const s = await page.evaluate(() => probe.snapshot());
                for (const prop of ['canvas', 'native', 'swap', 'windowSize', 'resolution'])
                    assert.deepEqual(s[prop], [w, h], prop);
                assert.ok(Math.abs(s.effectiveDPR - w / 180) < 1e-10);
                assert.deepEqual(s.design, [360, 240]);
                assert.equal(s.independent, true);
                assert.equal(s.cap, 1.5);
                assert.deepEqual(s.css, [24, 18, 180, 120]);
                assert.equal(s.health, 'healthy');
                const image = PNG.sync.read(await c.screenshot());
                s.presented = Array.from(
                    image.data.subarray(
                        4 * (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)),
                        4 * (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) + 4,
                    ),
                );
                for (const pix of [s.pix, s.presented, ...(s.glPixel ? [s.glPixel] : [])])
                    assert.ok(
                        pix[2] > pix[1] && pix[1] > pix[0] && pix[0] > 0 && pix[3] === 255,
                        'Expected non-black blue engine pixel: ' + pix,
                    );
                assert.deepEqual(s.mouse.at(-1), [w / 3, (3 * h) / 4, 120, 180]);
                return s;
            };
            const base = await observe(p, 270, 180);
            report.steps.push(base);
            const bad = await p.evaluate(() => probe.rejected());
            report.reject = bad;
            assert.deepEqual(bad.invalid, Array(6).fill('RangeError'));
            assert.equal(bad.foreign, 'AIR_E_RENDER_SCALE_OWNER');
            assert.equal(bad.extra, 'AIR_E_RENDER_SCALE_TARGET');
            const afterReject = await observe(p, 270, 180);
            assert.deepEqual(afterReject.events, base.events);
            // The field case used 640/720; repeat that ratio on a small real framebuffer.
            await p.evaluate(() => probe.change(640 / 720));
            const smooth = await observe(p, 240, 160);
            report.steps.push(smooth);
            assert.equal(smooth.events.length, base.events.length + 1);
            await p.evaluate(() => {
                probe.change(0.5);
                probe.change(0.5);
            });
            const half = await observe(p, 135, 90);
            report.steps.push(half);
            assert.equal(half.events.length, smooth.events.length + 1);
            report.independentDocument = await observe(other, 270, 180);
            await p.evaluate(() => probe.change(1));
            const restored = await observe(p, 270, 180);
            report.steps.push(restored);
            assert.equal(restored.events.length, half.events.length + 1);
            for (const s of [smooth, half, restored]) assert.deepEqual(s.presented, base.presented);
            if (renderer === 'webgl2') {
                await other.evaluate(() => probe.lose());
                await other.waitForFunction(() => probe.app.contextHealth.snapshot().state !== 'healthy');
                report.contextLost = await other.evaluate(() => probe.code(() => probe.change(0.5)));
                assert.equal(report.contextLost, 'AIR_E_RENDER_SCALE_CONTEXT');
            }
            report.closed = await p.evaluate(() => probe.close());
            assert.equal(report.closed, 'AIR_E_RENDER_SCALE_OWNER');
            await p.close();
            await other.close();
        }
        console.log(JSON.stringify(reports, null, 2));
    } finally {
        await browser?.close();
        await server.close();
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
