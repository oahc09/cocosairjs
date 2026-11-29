'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { chromium, webkit } = require('playwright');
const { verifySourceBinding } = require('../../build/source-binding.cjs');

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const root = resolve(__dirname, '../../..');
const bundle = join(root, 'build/cocosair.module.js');
const vendor = 'vendor/builtin-source/generated/';
const [executable, input, output] = process.argv.slice(2);
assert.ok(
    executable && input && output && process.argv.length === 5,
    'Pass browser executable, --bake-room output and new report path',
);
const fixture = readFileSync(join(input, 'scene.json'));
const {
    schema,
    camera: { width, height },
    faces,
    size,
    linearScale,
} = JSON.parse(fixture);
assert.equal(schema, 'e12-cornell-two-box-v1');
assert.equal(width, 160);
assert.equal(height, 160);
assert.equal(size, 32);
assert.ok(linearScale >= 1 && linearScale <= 14);
assert.equal(faces.length, 15);
const page = readFileSync(join(__dirname, 'e12-room-page.mjs'));
const routes = new Map([
    [
        '/',
        [
            'text/html',
            '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="160" height="160"></canvas></div></div><script type="module" src="/fixture.mjs"></script>',
        ],
    ],
    ['/fixture.mjs', ['text/javascript', page]],
    ['/build/cocosair.module.js', ['text/javascript', readFileSync(bundle)]],
    [
        '/' + vendor + 'custom-effects.json',
        ['application/json', readFileSync(join(root, vendor, 'custom-effects.json'))],
    ],
    [
        '/' + vendor + 'custom-layout.bin',
        ['application/octet-stream', readFileSync(join(root, vendor, 'custom-layout.bin'))],
    ],
    ['/room/scene.json', ['application/json', fixture]],
]);
const chartHashes = {};
for (const { id } of faces) {
    assert.match(id, /^[a-z-]+$/);
    for (const term of ['direct', 'indirect', 'full']) {
        const name = id + '-' + term + '.rgba';
        assert.ok(!Object.hasOwn(chartHashes, name));
        const bytes = readFileSync(join(input, name));
        assert.equal(bytes.length, size * size * 4);
        assert.ok(bytes.every((byte, i) => i % 4 !== 3 || byte === 255));
        chartHashes[name] = sha(bytes);
        routes.set('/room/' + name, ['application/octet-stream', bytes]);
    }
}
const facesCenter = readFileSync(join(input, 'eye-center-face.u8'));
assert.equal(facesCenter.length, width * height);
function pfm(name) {
    const data = readFileSync(join(input, name + '.pfm'));
    const little = Buffer.from(`PF\n${width} ${height}\n-1.0\n`);
    const big = Buffer.from(`PF\n${width} ${height}\n1.0\n`);
    const le = data.subarray(0, little.length).equals(little);
    const header = le ? little : big;
    assert.ok(data.subarray(0, header.length).equals(header));
    assert.equal(data.length, header.length + width * height * 3 * 4);
    return { hash: sha(data), value: (i) => data[le ? 'readFloatLE' : 'readFloatBE'](header.length + 4 * i) };
}
const eye = { direct: pfm('eye-direct'), full: pfm('eye-full') };
const chart = {
    direct: pfm('chart-direct-center'),
    indirect: pfm('chart-indirect-center'),
    full: pfm('chart-full-center'),
};

function inspect(images) {
    const raw = Object.fromEntries(Object.entries(images).map(([term, bytes]) => [term, Buffer.from(bytes, 'base64')]));
    assert.deepEqual(Object.keys(raw), ['off', 'direct', 'indirect', 'full', 'ids']);
    for (const bytes of Object.values(raw)) assert.equal(bytes.length, width * height * 4);
    const summary = Object.fromEntries(
        ['direct', 'indirect', 'full'].map((name) => [
            name,
            { transferMaxByte: 0, transferSquare: 0, transferBudgetRatio: 0, bakeSquare: 0, bakeMaximum: 0 },
        ]),
    );
    const coverage = Array(faces.length).fill(0);
    const floor = { shadow: { count: 0, squared: 0 }, edge: { count: 0, squared: 0 }, other: { count: 0, squared: 0 } };
    const bleed = { left: { count: 0, margin: 0 }, right: { count: 0, margin: 0 } };
    let pixels = 0,
        mismatch = 0,
        offLeak = 0;
    const matches = (face, actual) => actual === (face === 255 ? 0 : face === 254 ? 238 : 14 * (face + 1));
    for (let y = 1; y < height - 1; y++)
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x,
                face = facesCenter[i];
            if (![i - 1, i + 1, i - width, i + width].every((other) => facesCenter[other] === face)) continue;
            const offset = ((height - 1 - y) * width + x) * 4;
            if (!matches(face, raw.ids[offset])) mismatch++;
            if (face >= faces.length) continue;
            pixels++;
            coverage[face]++;
            if (faces[face].id === 'floor') {
                const energy = (j) => eye.direct.value(j * 3);
                const center = energy(offset / 4);
                const neighbors = [offset / 4 - 1, offset / 4 + 1, offset / 4 - width, offset / 4 + width].map(energy);
                const range = Math.max(center, ...neighbors) - Math.min(center, ...neighbors);
                const region = range > 0.008 ? floor.edge : center < 0.005 ? floor.shadow : floor.other;
                region.count++;
                region.squared += (chart.direct.value((offset / 4) * 3) - center) ** 2;
            }
            if (faces[face].id === 'back' && ((x >= 42 && x <= 62) || (x >= 100 && x <= 117)) && y >= 56 && y <= 86) {
                const left = x < 80;
                const region = left ? bleed.left : bleed.right;
                const red = (raw.indirect[offset] / 255) ** 2,
                    green = (raw.indirect[offset + 1] / 255) ** 2;
                region.count++;
                region.margin += left ? red - green : green - red;
            }
            for (let c = 0; c < 3; c++) {
                offLeak = Math.max(offLeak, raw.off[offset + c]);
                const sample = (name) => raw[name][offset + c];
                for (const name of ['direct', 'indirect', 'full']) {
                    const src = chart[name].value((offset / 4) * 3 + c);
                    const target = 255 * Math.sqrt(src);
                    const row = summary[name];
                    row.transferMaxByte = Math.max(row.transferMaxByte, Math.abs(sample(name) - Math.round(target)));
                    const byte = sample(name);
                    const error = Math.abs((byte / 255) ** 2 - src);
                    // UNORM bilinear interpolation can round at both axes (two
                    // half-code errors). Add the RGBA8 output half-code in
                    // the engine's square-root domain, converted to linear.
                    const maxInputQuantization = (linearScale * faces[face].albedo[c]) / 255;
                    const maxOutputQuantization = ((byte + 0.5) ** 2 - byte ** 2) / 255 ** 2;
                    const ratio = error / (maxInputQuantization + maxOutputQuantization + 1e-6);
                    if (ratio > row.transferBudgetRatio) {
                        row.transferBudgetRatio = ratio;
                        row.worstTransfer = {
                            face: faces[face].id,
                            x,
                            y,
                            c,
                            byte,
                            prediction: src,
                            linearError: error,
                        };
                    }
                    row.transferSquare += error ** 2;
                    if (name !== 'indirect') {
                        const delta = src - eye[name].value((offset / 4) * 3 + c);
                        row.bakeSquare += delta ** 2;
                        row.bakeMaximum = Math.max(row.bakeMaximum, Math.abs(delta));
                    }
                }
            }
        }
    for (const [name, row] of Object.entries(summary)) {
        row.transferRms = Math.sqrt(row.transferSquare / (3 * pixels));
        if (name !== 'indirect') row.bakeRms = Math.sqrt(row.bakeSquare / (3 * pixels));
        else delete row.bakeMaximum;
        delete row.transferSquare;
        delete row.bakeSquare;
    }
    return {
        summary,
        pixels,
        mismatch,
        offLeak,
        bleed: Object.fromEntries(
            Object.entries(bleed).map(([key, { count, margin }]) => [
                key,
                { count, meanMargin: count ? margin / count : null },
            ]),
        ),
        coverage: Object.fromEntries(faces.map(({ id }, i) => [id, coverage[i]])),
        floor: Object.fromEntries(
            Object.entries(floor).map(([key, { count, squared }]) => [
                key,
                { count, rms: count ? Math.sqrt(squared / count) : null },
            ]),
        ),
        images: Object.fromEntries(Object.entries(raw).map(([name, b]) => [name, sha(b)])),
    };
}

async function main() {
    const source = verifySourceBinding(root, bundle);
    assert.ok(source.matches);
    const server = createServer((req, res) => {
        const row = routes.get(new URL(req.url, 'http://localhost').pathname);
        if (!row) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': row[0], 'Cache-Control': 'no-store' }).end(row[1]);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let browser;
    try {
        const wpe = executable.endsWith('pw_run.sh');
        browser = await (wpe ? webkit : chromium).launch({
            executablePath: executable,
            ...(wpe ? {} : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
        });
        const tab = await browser.newPage();
        const errors = [];
        tab.on('pageerror', (error) => {
            errors.push(String(error));
            console.error(error);
        });
        tab.on('console', (message) => {
            if (message.type() === 'error') errors.push(message.text());
        });
        await tab.goto('http://127.0.0.1:' + server.address().port);
        await tab.waitForFunction(() => typeof window.__probe === 'function', null, { timeout: 30000 });
        const result = inspect(await tab.evaluate(() => window.__probe()));
        const evidence = {
            browser: browser.version(),
            binding: source.receiptSha256,
            fixture: sha(fixture),
            page: sha(page),
            chartHashes,
            ids: sha(facesCenter),
            reference: [eye.direct.hash, eye.full.hash, chart.direct.hash, chart.indirect.hash, chart.full.hash],
            errors,
            ...result,
        };
        writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
        console.log(JSON.stringify(result));
        assert.deepEqual(errors, []);
        assert.ok(result.pixels > 22000, 'Insufficient stable pixel coverage');
        for (const id of ['left', 'right', 'floor', 'ceiling', 'back', 'tall-front', 'short-front', 'short-top']) {
            assert.ok(result.coverage[id] >= 100, 'Missing camera-facing geometry: ' + id);
        }
        assert.ok(result.floor.shadow.count && result.floor.edge.count, 'Missing floor shadow controls');
        for (const { count, meanMargin } of Object.values(result.bleed))
            assert.ok(count >= 100 && meanMargin > 0.005, 'Missing expected colored wall bounce');
        assert.equal(result.mismatch, 0, 'Engine projected a different surface in stable interiors');
        assert.equal(result.offLeak, 0, 'Lighting with maps disabled must stay black');
        for (const row of Object.values(result.summary))
            assert.ok(
                row.transferBudgetRatio <= 1,
                'Linear chart transfer exceeded the input/output quantization budget',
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
