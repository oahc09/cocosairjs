'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { chromium, webkit } = require('playwright');
const { verifySourceBinding } = require('../../build/source-binding.cjs');

const root = resolve(__dirname, '../../..');
const bundle = join(root, 'build/cocosair.module.js');
const vendor = 'vendor/builtin-source/generated/';
const routes = new Map([
    ['/build/cocosair.module.js', ['text/javascript', readFileSync(bundle)]],
    [
        '/' + vendor + 'custom-effects.json',
        ['application/json', readFileSync(join(root, vendor, 'custom-effects.json'))],
    ],
    [
        '/' + vendor + 'custom-layout.bin',
        ['application/octet-stream', readFileSync(join(root, vendor, 'custom-layout.bin'))],
    ],
    ['/fixture.mjs', ['text/javascript', readFileSync(join(__dirname, 'e12-lightmap-page.mjs'))]],
    [
        '/',
        [
            'text/html',
            '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="128" height="96"></canvas></div></div><script type="module" src="/fixture.mjs"></script>',
        ],
    ],
]);

function verify(result) {
    const modes = [
        'off',
        'black',
        'color',
        'half',
        'shadow',
        'dark-off',
        'dark-color',
        'static-off',
        'static-black',
        'restored',
    ];
    const views = [0, 0.75];
    assert.equal(result.error, 0, 'GL error');
    assert.equal(result.hdr, false, 'The linear readback decoder requires the non-HDR shader path');
    assert.equal(result.records.length, views.length * modes.length);
    const decode = (byte) => (byte / 255) ** 2;
    const near = (actual, expected, context) => {
        // Nearest byte quantization, plus a small allowance for interpolator/driver rounding.
        assert.ok(Math.abs(actual - expected) <= 0.006, context + ': ' + actual + ' vs ' + expected);
    };
    let first;
    for (const [i, x] of views.entries()) {
        const rows = result.records.slice(i * modes.length, (i + 1) * modes.length);
        for (const [j, row] of rows.entries()) {
            assert.equal(row.name, modes[j]);
            assert.equal(row.x, x);
            assert.equal(row.receiveDirect, row.name !== 'static-black');
            assert.deepEqual(
                row.macros,
                ['off', 'dark-off', 'static-off', 'restored'].includes(row.name)
                    ? []
                    : [{ name: 'CC_USE_LIGHTMAP', value: 2 }],
            );
            assert.equal(row.samples.length, 4);
            for (const rgb of [...row.samples, row.fixedScreen]) {
                assert.equal(rgb.length, 4);
                assert.equal(rgb[3], 255);
            }
        }
        const r = Object.fromEntries(rows.map((row) => [row.name, row]));
        if (first) for (const mode of modes) assert.deepEqual(first[mode].samples, r[mode].samples, mode);
        else first = r;
        assert.deepEqual(
            r.color.fixedScreen,
            r.color.samples[i],
            'The chart boundary must move on screen with its wall',
        );
        assert.deepEqual(r.black.samples, r.off.samples, 'A black map with alpha one must not change direct light');
        assert.deepEqual(r.restored.samples, r.off.samples, 'Removing the map must restore the direct-only output');
        assert.deepEqual(r['static-off'].samples, r.off.samples);
        const irradiance = [
            [96, 0, 0],
            [0, 144, 0],
            [0, 0, 0],
            [0, 0, 0],
        ];
        for (let p = 0; p < 4; p++) {
            const direct = r.off.samples[p];
            assert.ok(direct[0] > 30 && direct[0] < 160 && direct[0] === direct[1] && direct[0] === direct[2]);
            for (const mode of ['shadow', 'dark-off', 'static-black']) {
                assert.deepEqual(r[mode].samples[p], [0, 0, 0, 255], mode);
            }
            for (let c = 0; c < 3; c++) {
                const expected = (irradiance[p][c] / 255) * decode(200);
                const directLinear = decode(direct[c]);
                near(decode(r.color.samples[p][c]) - directLinear, expected, 'linear map contribution');
                near(decode(r.half.samples[p][c]) - directLinear, expected * 0.5, 'half luminance');
                near(decode(r['dark-color'].samples[p][c]), expected, 'linearity without direct');
            }
        }
    }
}

function verifyColored(rows) {
    const direct = [80, 40, 20];
    const indirect = [16, 36, 60];
    const expected = {
        off: [0, 0, 0],
        black: [0, 0, 0],
        direct,
        indirect,
        sum: direct.map((value, i) => value + indirect[i]),
        restored: [0, 0, 0],
    };
    assert.deepEqual(
        rows.map((row) => row.name),
        Object.keys(expected),
    );
    const decode = (value) => (value / 255) ** 2;
    const albedo = [230, 120, 70].map(decode);
    for (const { name, sample } of rows) {
        assert.equal(sample[3], 255);
        for (const [i, value] of expected[name].entries()) {
            if (!value) assert.equal(sample[i], 0, name);
            else assert.ok(Math.abs(decode(sample[i]) - (2 * albedo[i] * value) / 255) <= 0.004, name);
        }
    }
    const linear = Object.fromEntries(rows.map(({ name, sample }) => [name, sample.slice(0, 3).map(decode)]));
    for (let i = 0; i < 3; i++) {
        assert.ok(
            Math.abs(linear.sum[i] - linear.direct[i] - linear.indirect[i]) < 0.007,
            'Diffuse terms are not additive',
        );
    }
}

function verifyBaked(rows, rgba) {
    if (!rgba) {
        assert.equal(rows.length, 0);
        return;
    }
    assert.equal(rows.length, 6);
    const decode = (byte) => (byte / 255) ** 2;
    const coordinates = [
        [34, 22],
        [94, 22],
        [34, 70],
        [94, 70],
    ];
    // Independent bilinear estimate in decoded texture units. At camera x=0
    // the two-world-unit wall spans screen x=[16,112], y=[0,96].
    function sample(u, v, c) {
        const x = (u + 0.5 - 16) / 3 - 0.5;
        const y = (v + 0.5) / 3 - 0.5;
        const x0 = Math.floor(x),
            y0 = Math.floor(y);
        const tx = x - x0,
            ty = y - y0;
        const texel = (i, j) => rgba[(j * 32 + i) * 4 + c] / 255;
        return (
            (texel(x0, y0) * (1 - tx) + texel(x0 + 1, y0) * tx) * (1 - ty) +
            (texel(x0, y0 + 1) * (1 - tx) + texel(x0 + 1, y0 + 1) * tx) * ty
        );
    }
    for (const [i, x] of [0, 0.5].entries()) {
        const [off, baked, restored] = rows.slice(i * 3, i * 3 + 3);
        assert.deepEqual([off.name, baked.name, restored.name], ['off', 'baked', 'restored']);
        assert.deepEqual([off.x, baked.x, restored.x], [x, x, x]);
        assert.deepEqual(off.samples, restored.samples);
        if (i) assert.deepEqual(baked.samples, rows[1].samples, 'Moving view changed world-space wall samples');
        for (const [p, [u, v]] of coordinates.entries()) {
            const pixel = baked.samples[p];
            assert.equal(pixel[3], 255);
            for (let c = 0; c < 3; c++) {
                const actual = decode(pixel[c]) - decode(off.samples[p][c]);
                assert.ok(Math.abs(actual - sample(u, v, c) * decode(200)) <= 0.006, 'Linear bake transfer mismatch');
            }
            const margin = pixel[0] - pixel[1];
            assert.ok(p % 2 ? margin < -2 : margin > 2, 'Expected red-left and green-right wall bleed');
        }
    }
}

async function main() {
    const [executablePath, output, bakePath] = process.argv.slice(2);
    if (!executablePath || !output || process.argv.length > 5)
        throw new Error('Pass browser executable, a new report path and optional generated back-wall-indirect.rgba');
    const bake = bakePath && readFileSync(bakePath);
    if (bake) {
        assert.equal(bake.length, 32 * 32 * 4);
        assert.ok(
            bake.every((byte, i) => i % 4 !== 3 || byte === 255),
            'Expected indirect-only alpha of 255',
        );
        routes.set('/back-wall-indirect.rgba', ['application/octet-stream', bake]);
    }
    const receipt = verifySourceBinding(root, bundle);
    if (!receipt.matches) throw new Error('Probe requires source-bound SDK');
    const server = createServer((req, res) => {
        const row = routes.get(new URL(req.url, 'http://localhost').pathname);
        if (!row) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': row[0], 'Cache-Control': 'no-store' }).end(row[1]);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let browser;
    try {
        const wpe = executablePath.endsWith('pw_run.sh');
        browser = await (wpe ? webkit : chromium).launch({
            executablePath,
            ...(wpe ? {} : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
        });
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (e) => {
            errors.push(String(e));
            console.error(e);
        });
        page.on('console', (message) => {
            if (message.type() === 'error') errors.push(message.text());
        });
        await page.goto('http://127.0.0.1:' + server.address().port + (bake ? '/?baked' : '/'));
        await page.waitForFunction(() => typeof window.__probe === 'function', null, { timeout: 30000 });
        const result = await page.evaluate(() => window.__probe());
        const report = {
            browser: browser.version(),
            bakeSha256: bake ? createHash('sha256').update(bake).digest('hex') : null,
            fixtureSha256: createHash('sha256').update(routes.get('/fixture.mjs')[1]).digest('hex'),
            sourceBindingSha256: receipt.receiptSha256,
            errors,
            ...result,
        };
        writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
        assert.deepEqual(errors, [], 'Browser reported errors');
        verify(result);
        verifyBaked(result.baked, bake);
        verifyColored(result.colored);
        console.log(
            JSON.stringify({
                browser: report.browser,
                renderer: report.renderer,
                direct: result.records[0].samples[0],
                red: result.records[2].samples[0],
                green: result.records[2].samples[1],
                staticDirectSuppressed: true,
                surfaceLockedViews: 2,
                colored: result.colored,
            }),
        );
    } finally {
        await browser?.close();
        server.close();
        await once(server, 'close');
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
