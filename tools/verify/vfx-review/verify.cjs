'use strict';
const assert = require('node:assert/strict'),
    fs = require('node:fs/promises'),
    path = require('node:path'),
    crypto = require('node:crypto');
const { chromium } = require('playwright'),
    { PNG } = require('pngjs');
const base = new URL(process.env.AIR_VFX_BASE || 'http://127.0.0.1:48739');
const out = process.env.AIR_VFX_OUT,
    source = process.env.AIR_VFX_SOURCE;
if (!out || !source || !/^([a-f0-9]{40})$/.test(source))
    throw Error('Set AIR_VFX_OUT and AIR_VFX_SOURCE (SDK source commit)');
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const equal = (a, b) => assert.deepEqual(a, b);
const roi = (im, box) => {
    const [x, y, w, h] = box.map((n, i) => Math.floor(n * (i % 2 ? im.height : im.width)));
    const pixels = Buffer.alloc(w * h * 4);
    let sum = 0;
    for (let j = 0; j < h; j++) {
        const start = 4 * ((y + j) * im.width + x),
            line = im.data.subarray(start, start + w * 4);
        line.copy(pixels, j * w * 4);
        for (let k = 0; k < line.length; k += 4) sum += line[k + 1] + line[k + 2];
    }
    return { hash: hash(pixels), level: sum / (w * h * 2) };
};
async function main() {
    const { HALO, RAIN_TICKS } = await import('./phases.mjs');
    await fs.mkdir(out);
    const sdk = await fetch(new URL('/build/cocosair.module.js', base));
    assert(sdk.ok);
    const sdkSha256 = hash(Buffer.from(await sdk.arrayBuffer()));
    if (process.env.AIR_VFX_EXPECT_SDK_SHA256) equal(sdkSha256, process.env.AIR_VFX_EXPECT_SDK_SHA256);
    const b = await chromium.launch({
        executablePath: process.env.AIR_VFX_CHROMIUM,
        chromiumSandbox: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
        const rows = [];
        for (const [width, height, dpr] of [
            [640, 500, 1],
            [390, 700, 2],
        ]) {
            const first = await run(width, height, dpr, 'a'),
                second = await run(width, height, dpr, 'b');
            equal(
                first.halo.map((x) => x.pixelSha256),
                second.halo.map((x) => x.pixelSha256),
            );
            equal(
                first.rain.map((x) => x.pixelSha256),
                second.rain.map((x) => x.pixelSha256),
            );
            rows.push({ width, height, dpr, first, second });
        }
        await fs.writeFile(
            path.join(out, 'report.json'),
            JSON.stringify(
                {
                    profile: 'native WebGL2 Chromium using ANGLE SwiftShader, not device or performance evidence',
                    browser: b.version(),
                    sdkSource: source,
                    sdkSha256,
                    rows,
                },
                null,
                2,
            ) + '\n',
        );
    } finally {
        await b.close();
    }
    async function run(width, height, dpr, tag) {
        const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: dpr === 2 });
        try {
            const errors = [],
                foreign = [];
            p.on('pageerror', (e) => errors.push(e.message));
            p.on('console', (m) => {
                if (m.type() === 'error') errors.push(m.text());
            });
            await p.route('**/*', (r) => {
                if (new URL(r.request().url()).origin === base.origin) return r.continue();
                foreign.push(r.request().url());
                return r.abort();
            });
            const bundle = p.waitForResponse(
                (r) => r.url() === new URL('/build/cocosair.module.js', base).href && r.ok(),
            );
            await p.goto(new URL('/tools/verify/vfx-review/', base).href);
            equal(hash(await (await bundle).body()), sdkSha256);
            await p.waitForFunction(() => document.querySelector('#status')?.textContent === 'Ready', undefined, {
                timeout: 20000,
            });
            const canvas = p.locator('#GameCanvas'),
                call = (m, ...args) => p.evaluate(([key, params]) => vfxReview[key](...params), [m, args]);
            const measure = async (label) => {
                const before = await call('snapshot');
                const buf = await canvas.screenshot({ animations: 'disabled', scale: 'css' }),
                    im = PNG.sync.read(buf);
                equal(await call('snapshot'), before);
                const duplicate = await canvas.screenshot({ animations: 'disabled', scale: 'css' });
                equal(hash(duplicate), hash(buf));
                equal(await call('snapshot'), before);
                const filename = dpr + '-' + tag + '-' + label + '.png';
                await fs.writeFile(path.join(out, filename), buf);
                return {
                    file: filename,
                    state: before,
                    pngSha256: hash(buf),
                    pixelSha256: hash(im.data),
                    image: [im.width, im.height],
                    field: roi(im, [0.24, 0.28, 0.52, 0.35]),
                    exterior: roi(im, [0.03, 0.06, 0.13, 0.16]),
                    floor: roi(im, [0.41, 0.78, 0.18, 0.037]),
                };
            };
            const halo = [];
            await call('reset', 'halo');
            for (const [tick] of HALO) {
                await call('seekHalo', tick);
                halo.push(await measure('halo-' + tick));
            }
            function haloOracle(xs) {
                const [idle, windup, peak, decay, reset] = xs;
                assert(peak.field.level > windup.field.level + 1 && peak.field.level > decay.field.level + 1);
                assert(decay.field.level > idle.field.level + 1 && windup.field.level > idle.field.level);
                equal(reset.pixelSha256, idle.pixelSha256);
                for (const f of xs) equal(f.exterior.hash, idle.exterior.hash);
            }
            haloOracle(halo);
            await call('reset', 'halo');
            await call('advance', 12);
            equal((await measure('halo-12-replay')).pixelSha256, halo[2].pixelSha256);
            const rain = [];
            await call('reset', 'rain');
            for (const tick of RAIN_TICKS) {
                await call('advance', tick);
                rain.push(await measure('rain-' + tick));
            }
            function rainOracle(xs) {
                const [idle, pre, hit, post, , reset] = xs;
                equal([pre.state.hits, hit.state.hits, post.state.hits, reset.state.hits], [0, 1, 1, 1]);
                assert(pre.state.drop.y > 0.06 && pre.state.drop.y < 0.07);
                equal(hit.state.drop, null);
                equal(pre.floor.hash, idle.floor.hash);
                equal(hit.floor.hash, idle.floor.hash);
                assert(post.floor.level > idle.floor.level + 0.06);
                equal(reset.pixelSha256, idle.pixelSha256);
                for (const f of xs) equal(f.exterior.hash, idle.exterior.hash);
            }
            rainOracle(rain);
            const before = await call('snapshot'),
                zero = await call('draw');
            equal(
                [zero.tick, zero.hits, zero.step, zero.updates],
                [before.tick, before.hits, before.step + 1, before.updates + 1],
            );
            const negatives = {};
            if (tag === 'a') {
                await call('reset', 'halo', 'constant-halo');
                const leak = [];
                for (const [tick] of HALO) {
                    await call('seekHalo', tick);
                    leak.push(await measure('control-halo-' + tick));
                }
                assert.throws(() => haloOracle(leak), { name: 'AssertionError' });
                negatives.constantHaloRejected = true;
                for (const mode of ['early-rain', 'duplicate-rain']) {
                    await call('reset', 'rain', mode);
                    const frames = [];
                    for (const tick of RAIN_TICKS) {
                        await call('advance', tick);
                        frames.push(await measure(mode + '-' + tick));
                    }
                    assert.throws(() => rainOracle(frames), { name: 'AssertionError' });
                    negatives[mode + 'Rejected'] = true;
                }
            }
            if (tag === 'a') {
                const preview = p.getByRole('button', { name: 'Rain preview' });
                if (dpr === 2) await preview.tap();
                else await preview.click();
                await p.waitForFunction(
                    () => document.querySelector('#status').textContent === 'Preview played · rain',
                );
                const ui = await call('snapshot');
                equal([ui.kind, ui.tick, ui.hits], ['rain', 36, 1]);
            }
            await call('dispose');
            await call('dispose');
            equal(errors, []);
            equal(foreign, []);
            return { halo, rain, negatives, zeroDraw: { before, after: zero } };
        } finally {
            await p.close();
        }
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
