const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const bundle = process.env.VEIL_AIR_BUNDLE;
const executablePath = process.env.VEIL_CHROMIUM;
const EXPECTED_SHA = '56cae0a9c44205552f0113699840770c24ec77740233ae7f5ac197e110890e29';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert(bundle && executablePath, 'Set VEIL_AIR_BUNDLE and VEIL_CHROMIUM');
assert.equal(sha(fs.readFileSync(bundle)), EXPECTED_SHA, 'pinned e29c73f bundle digest');
const base = 'http://127.0.0.1:48751';
const probes = {
    background: [0, 1.6],
    rearOnly: [-1.05, 0.85],
    frontOnly: [1.05, 0.85],
    overlap: [0, 0.85],
    eye: [0.1, 0],
    depth: [0, -0.78],
};
function pixels(image) {
    return Object.fromEntries(
        Object.entries(probes).map(([label, [x, y]]) => {
            const cx = Math.floor(image.width / 2 + (x * image.height) / 4);
            const cy = Math.floor(image.height / 2 - (y * image.height) / 4);
            const rgb = [0, 0, 0];
            for (let j = cy - 3; j <= cy + 3; j++)
                for (let i = cx - 3; i <= cx + 3; i++)
                    for (let k = 0; k < 3; k++) {
                        rgb[k] += image.data[4 * (j * image.width + i) + k];
                    }
            return [label, rgb.map((v) => Math.round(v / 49))];
        }),
    );
}
const delta = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
function testComposition(witness, controls) {
    const { bare, front, rear, 'closed-mask': closed } = controls;
    assert(delta(witness.rearOnly, bare.rearOnly) >= 50, 'rear face was culled');
    assert(delta(witness.frontOnly, bare.frontOnly) >= 50, 'front face was culled');
    assert(
        delta(witness.rearOnly, rear.rearOnly) <= 1 && delta(witness.frontOnly, front.frontOnly) <= 1,
        'independent facets must retain their base color',
    );
    // From the isolated front-over-bare and rear-over-bare captures, eliminate
    // unknown shaded source color and predict front-over-rear-over-bare.
    const overlap = front.overlap.map((v, i) => v + (rear.overlap[i] - bare.overlap[i]) * (1 - 128 / 255));
    assert(delta(witness.overlap, overlap) <= 2, 'source-over order is incorrect');
    // Only near-facet density changes at the eye, not the opaque eye or rear facet.
    const eye = rear.eye.map((v, i) => v + ((closed.eye[i] - v) * 42) / 255);
    assert(
        delta(witness.eye, eye) <= 2 && witness.eye[1] - closed.eye[1] >= 30,
        'eye aperture transmission is missing',
    );
    assert(delta(witness.depth, bare.depth) <= 1, 'cloth must not overwrite opaque foreground depth');
    assert.deepEqual(witness.background, bare.background);
}
function negatives(out) {
    testComposition(out.baseline, out);
    const checks = [
        ['wrong-cull', 'rear face was culled', 'rearOnly'],
        ['wrong-order', 'source-over order is incorrect', 'overlap'],
        ['closed-mask', 'eye aperture transmission is missing', 'eye'],
        ['wrong-depth', 'cloth must not overwrite opaque foreground depth', 'depth'],
    ];
    for (const [mode, reason, changed] of checks) {
        assert.throws(() => testComposition(out[mode], out), { message: reason });
        assert(delta(out[mode][changed], out.baseline[changed]) >= 30, mode);
    }
    for (const mode of ['closed-mask', 'wrong-depth']) {
        const changed = checks.find((x) => x[0] === mode)[2];
        for (const k of Object.keys(probes)) if (k !== changed) assert.deepEqual(out[mode][k], out.baseline[k]);
    }
    return Object.fromEntries(checks.map(([k, v]) => [k, v]));
}
async function main() {
    const browser = await chromium.launch({
        executablePath,
        chromiumSandbox: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const rows = [];
    const version = browser.version();
    try {
        for (const [width, height, dpr] of [
            [720, 480, 1],
            [420, 550, 2],
        ]) {
            const page = await browser.newPage({
                viewport: { width, height },
                deviceScaleFactor: dpr,
                hasTouch: dpr === 2,
            });
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            page.on('console', (m) => {
                if (m.type() === 'error') errors.push(m.text());
            });
            await page.route('**/*', (route) => {
                const u = new URL(route.request().url());
                const item = {
                    '/': ['index.html', 'text/html'],
                    '/veil.mjs': ['veil.mjs', 'text/javascript'],
                    '/build/cocosair.module.js': [bundle, 'text/javascript'],
                }[u.pathname];
                if (u.origin !== base) return route.abort();
                if (u.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
                return item
                    ? route.fulfill({ path: path.resolve(__dirname, item[0]), contentType: item[1] })
                    : route.abort();
            });
            const received = page.waitForResponse((r) => r.url() === base + '/build/cocosair.module.js' && r.ok());
            await page.goto(base + '/');
            assert.equal(sha(await (await received).body()), EXPECTED_SHA);
            await page
                .waitForFunction(() => document.body.dataset.ready === 'true')
                .catch((e) => {
                    throw Error(errors.join('\n') || e.message);
                });
            const out = {};
            let baselineImage;
            const canvas = page.locator('canvas');
            for (const mode of [
                'baseline',
                'bare',
                'front',
                'rear',
                'wrong-cull',
                'wrong-order',
                'closed-mask',
                'wrong-depth',
                'baseline',
            ]) {
                await page.evaluate((mode) => window.veilWitness.frame(mode), mode);
                const png = await canvas.screenshot({ scale: 'css' });
                const image = PNG.sync.read(png);
                out[mode] = pixels(image);
                if (mode === 'baseline') {
                    if (baselineImage)
                        assert.equal(sha(image.data), baselineImage, 'baseline fully restored after negatives');
                    baselineImage ??= sha(image.data);
                }
            }
            const rejected = negatives(out);
            const before = await page.evaluate(() => window.veilWitness.inspect());
            await page.evaluate(async () => {
                await window.veilWitness.dispose();
                await window.veilWitness.dispose();
            });
            const after = await page.evaluate(() => window.veilWitness.inspect());
            assert.equal(before.webgl2, true);
            assert.equal(before.validOwned, before.owned);
            assert.equal(after.released, true);
            assert.equal(after.validOwned, 0, 'all fixture resources invalid after close');
            assert.deepEqual(errors, []);
            rows.push({ width, height, dpr, pixels: out, baselineImage, rejected, before, after });
            console.log(JSON.stringify(rows.at(-1)));
            await page.close();
        }
    } finally {
        await browser.close();
    }
    const report =
        JSON.stringify(
            { browser: version, expectedSha256: EXPECTED_SHA, scope: 'cloud software WebGL2 only', rows },
            null,
            2,
        ) + '\n';
    if (process.env.VEIL_OUT) fs.writeFileSync(process.env.VEIL_OUT, report, { flag: 'wx' });
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
