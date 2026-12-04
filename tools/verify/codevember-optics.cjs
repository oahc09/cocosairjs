const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');

const sdk = createHash('sha256').update(readFileSync('build/cocosair.module.js')).digest('hex');
const browserUrl = process.env.AIR_OPTICS_URL || 'http://127.0.0.1:48892';
const sample = (png, x, y) => [...png.data.subarray(4 * (png.width * y + x), 4 * (png.width * y + x) + 4)];
function modulation(png, cx) {
    const stripes = Array.from({ length: 6 }, (_, i) => {
        const x = cx - 45 + 6 * (i + 5);
        let sum = 0;
        for (let dy = -22; dy < 22; dy++)
            for (let dx = -1; dx <= 1; dx++) {
                const p = sample(png, x + dx, 320 + dy);
                sum += (p[0] + p[1] + p[2]) / 3;
            }
        return sum / 132;
    });
    return (
        Math.abs(
            stripes.filter((_, i) => i % 2 === 1).reduce((a, b) => a + b) -
                stripes.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b),
        ) / 3
    );
}
function slabOracle(incident, tilt) {
    const rad = (a) => (a * Math.PI) / 180;
    const internal = Math.asin(Math.sin(rad(incident)) / 1.5);
    const exitIncident = internal + rad(tilt);
    const s = 1.5 * Math.sin(exitIncident);
    const tir = Math.abs(s) > 1;
    const pathX = tir ? Math.sin(internal + 2 * rad(tilt)) : Math.sin(Math.asin(s) - rad(tilt));
    return [(Math.sin(internal) * 0.8 * Math.cos(rad(tilt))) / Math.cos(exitIncident), pathX * 0.5 + 0.5, +tir].map(
        (v) => Math.round(255 * v),
    );
}
const close = (a, b, tolerance = 3) =>
    assert.ok(Math.abs(a - b) <= tolerance, `expected ${a} within ${tolerance} of ${b}`);

(async () => {
    const b = await chromium.launch({
        executablePath: process.env.AIR_OPTICS_CHROMIUM || undefined,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
        const page = await b.newPage({ viewport: { width: 960, height: 640 } });
        const errors = [];
        page.on('pageerror', (error) => {
            errors.push(error.message);
            console.error(error.stack);
        });
        page.on('console', (message) => {
            if (message.type() === 'error') {
                errors.push(message.text());
                console.error(message.text());
            }
        });
        const [response] = await Promise.all([
            page.waitForResponse((res) => res.url().endsWith('/build/cocosair.module.js')),
            page.goto(browserUrl + '/test/fixtures/codevember-optics/index.html'),
        ]);
        assert.equal(
            createHash('sha256')
                .update(await response.body())
                .digest('hex'),
            sdk,
        );
        await page.waitForFunction(() => !!window.observeOptics, null, { timeout: 10000 });
        const take = async (...args) => {
            const { png, ...info } = await page.evaluate((args) => window.observeOptics(...args), args);
            assert.deepEqual(info.canvas, [960, 640]);
            assert.equal(info.samples, 1);
            assert.equal(info.webgl2, true);
            assert.equal(info.depthBound, true);
            assert.ok(info.mipLevels > 4);
            return PNG.sync.read(Buffer.from(png.split(',')[1], 'base64'));
        };
        const arms = {};
        for (const arm of ['near-far', 'swap', 'same']) {
            // Frost is the very first draw after changing receiver geometry. A one-frame stale
            // color or depth reference cannot be hidden by a priming draw of the new layout.
            const frost = await take(arm, 1);
            const raw = await take(arm, 0);
            const depth = await take(arm, 2);
            const constant = await take(arm, 4);
            arms[arm] = {
                raw: [320, 640].map((x) => modulation(raw, x)),
                frost: [320, 640].map((x) => modulation(frost, x)),
                constant: [320, 640].map((x) => modulation(constant, x)),
                depth: [320, 640].map((x) => sample(depth, x, 320)),
                background: sample(depth, 480, 320),
                foreground: sample(depth, 480, 160),
            };
        }
        const marker = await take('near-far', 1, 30, true);
        const noMarker = await take('near-far', 1);
        const markerPoint = [568, 320];
        assert.notDeepEqual(sample(marker, ...markerPoint), sample(noMarker, ...markerPoint));
        assert.deepEqual(sample(marker, 620, 320), sample(noMarker, 620, 320));
        for (const [key, depths] of Object.entries({ 'near-far': [2, 3.5], swap: [3.5, 2], same: [2, 2] })) {
            const arm = arms[key];
            assert.ok(arm.raw.every((x) => x > 120));
            close(...arm.raw, 5);
            close(...arm.constant, 5);
            close(arm.background[0], 255);
            assert.equal(arm.background[1], 0);
            close(arm.foreground[0], Math.round((1.15 / 10) * 255));
            assert.equal(arm.foreground[1], 0);
            for (const [i, d] of depths.entries()) {
                close(arm.depth[i][0], Math.round(d * 25.5));
                close(arm.depth[i][1], Math.round(((d - 1.5) / 2.25) * 255));
            }
        }
        assert.ok(arms['near-far'].frost[0] - arms['near-far'].frost[1] > 70);
        assert.ok(arms.swap.frost[1] - arms.swap.frost[0] > 70);
        close(...arms.same.frost, 5);
        const slab = [];
        for (const incident of [0, 15, 30]) {
            const shot = await take('same', 3, incident);
            const actual = [sample(shot, 100, 320), sample(shot, 860, 320)];
            const expected = [slabOracle(incident, 0), slabOracle(incident, 35)];
            actual.forEach((pixel, i) => expected[i].forEach((v, j) => close(pixel[j], v)));
            slab.push({ incident, actual, expected });
        }
        assert.equal(slab[0].actual[1][2], 0);
        assert.equal(slab[1].actual[1][2], 255);
        assert.equal(slab[2].actual[0][2], 0);
        assert.equal(await page.evaluate(() => window.closeOptics()), true);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ browser: b.version(), sdk, arms, slab, released: true, errors }, null, 2));
    } finally {
        await b.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
