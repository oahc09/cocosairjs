const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');

function decode(dataUrl, points) {
    const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
    const png = PNG.sync.read(bytes);
    const pixel = (nx, ny) => {
        assert.ok(nx > 0 && nx < 1 && ny > 0 && ny < 1, `sample outside canvas: ${nx},${ny}`);
        const i = 4 * (Math.floor(ny * png.height) * png.width + Math.floor(nx * png.width));
        return Array.from(png.data.subarray(i, i + 4));
    };
    return {
        beaconLeft: pixel(...points[0]),
        beaconRight: pixel(...points[1]),
        frameSha256: createHash('sha256').update(bytes).digest('hex'),
    };
}

async function main() {
    const base = process.env.AIR_PILOT_URL || 'http://127.0.0.1:48733';
    const browser = await chromium.launch({
        executablePath: process.env.AIR_PILOT_CHROMIUM || undefined,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const failures = [];
    const results = [];
    try {
        for (const viewport of [
            { width: 800, height: 720 },
            { width: 375, height: 690 },
        ]) {
            for (const [samples, full] of [
                [1, false],
                [4, false],
                [4, true],
            ]) {
                const page = await browser.newPage({ viewport, hasTouch: viewport.width < 400 });
                const errors = [];
                page.on('pageerror', (e) => errors.push(e.message));
                await page.goto(
                    base +
                        '/test/fixtures/render-target-resolve/index.html?verify=1&samples=' +
                        samples +
                        (full ? '&full=1' : ''),
                );
                await page.waitForFunction(() => !!window.observePrism);
                const take = async () => {
                    const { png, ...info } = await page.evaluate(() => window.observePrism());
                    return { ...info, ...decode(png, info.points) };
                };
                const initial = await take();
                const button = page.getByRole('button', { name: '切换光谱并调整分辨率' });
                const toggle = () => (viewport.width < 400 ? button.tap() : button.click());
                await toggle();
                const changed = await take();
                await toggle();
                const restored = await take();
                const closed = await page.evaluate(() => window.closePrism());
                const capture = { viewport, samples, full, initial, changed, restored, errors, closed };
                results.push(capture);
                try {
                    assert.deepEqual(errors, []);
                    assert.equal(closed, true);
                    for (const [shot, mode] of [
                        [initial, 0],
                        [changed, 1],
                        [restored, 0],
                    ]) {
                        assert.equal(shot.samples, samples);
                        assert.equal(shot.mode, mode);
                        assert.equal(shot.width, mode ? 240 : 192);
                        assert.equal(shot.height, mode ? 160 : 128);
                        assert.deepEqual(shot.scissor, full ? [0, 0, 320, 192] : [0, 0, 80, 48]);
                        assert.equal(shot.scissorEnabled, true);
                        assert.equal(shot.scissorPreserved, true);
                        assert.equal(shot.framebufferPreserved, true);
                    }
                    assert.notEqual(changed.frameSha256, initial.frameSha256);
                    assert.equal(restored.frameSha256, initial.frameSha256);
                } catch (error) {
                    failures.push({ viewport, samples, error: error.message });
                }
                await page.close();
            }
        }
        for (let i = 0; i < results.length; i += 3) {
            const reference = results[i];
            const msaa = results[i + 1];
            const fullViewportControl = results[i + 2];
            for (const phase of ['initial', 'changed', 'restored']) {
                const rs = reference[phase];
                const ms = msaa[phase];
                if (phase === 'initial' && !(rs.beaconLeft[0] > 160 && rs.beaconRight[1] > 160)) {
                    failures.push({
                        viewport: msaa.viewport,
                        phase,
                        error: 'single-sample source beacons not visible',
                    });
                }
                for (const beacon of ['beaconLeft', 'beaconRight']) {
                    if (fullViewportControl[phase][beacon].some((v, n) => Math.abs(v - rs[beacon][n]) > 3)) {
                        failures.push({
                            viewport: msaa.viewport,
                            phase,
                            beacon,
                            error: 'full-viewport 4x control did not match 1x',
                            reference: rs[beacon],
                            fullViewportControl: fullViewportControl[phase][beacon],
                        });
                    }
                    if (rs[beacon].some((v, n) => Math.abs(v - ms[beacon][n]) > 3)) {
                        failures.push({
                            viewport: msaa.viewport,
                            phase,
                            beacon,
                            reference: rs[beacon],
                            msaa: ms[beacon],
                        });
                    }
                }
            }
        }
        const sdkSha256 = createHash('sha256').update(readFileSync('build/cocosair.module.js')).digest('hex');
        console.log(JSON.stringify({ chromium: browser.version(), sdkSha256, results, failures }, null, 2));
        process.exitCode = failures.length ? 1 : 0;
    } finally {
        await browser.close();
    }
}

main().catch((e) => {
    console.error(e);
    process.exitCode = 2;
});
