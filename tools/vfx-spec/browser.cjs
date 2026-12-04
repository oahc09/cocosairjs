const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { createHash } = require('node:crypto');

(async () => {
    const base = new URL(process.env.AIR_VFX_SPEC_BASE ?? 'http://127.0.0.1:48951');
    const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_EXECUTABLE,
        chromiumSandbox: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const rows = [];
    const visiblePixels = async (page) => {
        const p = PNG.sync.read(await page.locator('canvas').screenshot());
        let visible = 0;
        for (let i = 0; i < p.data.length; i += 4) if (p.data[i + 1] > 180 && p.data[i] < 125) visible++;
        return visible;
    };
    try {
        for (const mode of [
            { viewport: { width: 700, height: 550 }, deviceScaleFactor: 1 },
            { viewport: { width: 390, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
        ])
            for (const backend of ['cpu', 'gpu']) {
                const profile = mode.hasTouch ? 'touch' : 'desktop';
                const selected = process.env.AIR_VFX_SPEC_CASE;
                if (selected && selected !== profile + '-' + backend) continue;
                const page = await browser.newPage(mode);
                const errors = [];
                page.on('pageerror', (e) => errors.push(e.message));
                try {
                    const sdk = page
                        .waitForResponse((r) => new URL(r.url()).pathname === '/build/cocosair.module.js')
                        .catch(() => null);
                    await page.goto(new URL('tools/vfx-spec/examples/?probe&backend=' + backend, base).href);
                    await page
                        .waitForFunction(() => !!window.vfxProbe, undefined, { timeout: 8000 })
                        .catch((e) => {
                            throw Error(errors.join('\n') || e.message);
                        });
                    const sdkSha256 = hash(await (await sdk).body());
                    const input = (id) => (mode.hasTouch ? page.tap('#' + id) : page.click('#' + id));
                    const sample = () => page.evaluate(() => vfxProbe.sample());
                    const step = (n) => page.evaluate((count) => vfxProbe.step(count), n);
                    const pixels = () => visiblePixels(page);

                    await input('replay');
                    await step(0);
                    const initial = await sample();
                    assert.equal(initial.scale, 0);
                    assert.equal(initial.gpu, backend === 'gpu');
                    assert.equal(initial.trail, backend === 'cpu');
                    assert.deepEqual(initial.lastAction, ['replay', true]);
                    await step(6);
                    const rise = await sample();
                    assert(Math.abs(rise.scale - 0.875) < 1e-5);
                    assert(rise.count > 0 && rise.count <= 24);
                    await input('pause');
                    const paused = await sample();
                    await step(8);
                    assert.deepEqual(await sample(), paused);
                    await input('resume');
                    await step(6);
                    const peak = await sample();
                    assert(Math.abs(peak.scale - 1) < 1e-5);
                    assert(peak.count > rise.count && peak.count <= 24);
                    if (backend === 'cpu') assert(peak.trailIndices > 0, 'native trail must submit indexed geometry');
                    else assert.equal(peak.trailIndices, 0);
                    const peakPixels = await pixels();
                    assert(peakPixels > 100);
                    await step(80);
                    assert.equal((await sample()).count, 0);
                    assert.equal((await sample()).scale, 0);
                    assert((await pixels()) < peakPixels / 10);
                    await page.evaluate(() => vfxProbe.seek(0.2));
                    assert(Math.abs((await sample()).scale - 1) < 1e-5);
                    assert.equal((await sample()).count, 0, 'Motion seek must not synthesize particle history');
                    const [same, other] = await page.evaluate(() => [vfxProbe.checkSeed(37), vfxProbe.checkSeed(38)]);
                    assert.equal(same, initial.offset);
                    assert.notEqual(other, initial.offset);
                    await input('replay');
                    await step(12);
                    assert(Math.abs((await sample()).scale - peak.scale) < 1e-5);
                    if (mode.hasTouch) {
                        const cleanup = await page.evaluate(() => vfxProbe.releaseSession());
                        assert.equal(cleanup.valid, false);
                    } else {
                        await input('release');
                        await page.waitForFunction(() => document.querySelector('#status').textContent === 'release');
                        assert.equal((await sample()).alive, false);
                    }
                    assert.deepEqual(errors, []);
                    rows.push({
                        touch: !!mode.hasTouch,
                        backend,
                        sdkSha256,
                        riseCount: rise.count,
                        peakCount: peak.count,
                        trailIndices: peak.trailIndices,
                        peakPixels,
                    });
                } finally {
                    await page.close();
                }
            }
        if (!process.env.AIR_VFX_SPEC_CASE || process.env.AIR_VFX_SPEC_CASE === 'desktop-cpu') {
            const page = await browser.newPage({ viewport: { width: 700, height: 550 } });
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            try {
                await page.goto(new URL('tools/vfx-spec/examples/', base).href);
                await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready');
                assert.equal(await page.evaluate(() => !!window.vfxProbe), false);
                await page.click('#replay');
                await page.waitForFunction(() => document.querySelector('#status').textContent === 'replay');
                assert((await visiblePixels(page)) > 100, 'ordinary route produces visible output without a probe');
                await page.click('#release');
                await page.waitForFunction(() => document.querySelector('#status').textContent === 'release');
                assert.deepEqual(errors, []);
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
    assert(rows.length > 0, 'Unknown AIR_VFX_SPEC_CASE');
    console.log(JSON.stringify(rows, null, 2));
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
