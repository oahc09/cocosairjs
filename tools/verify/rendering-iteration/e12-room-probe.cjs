'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { platform, release } = require('node:os');
const { parseArgs } = require('node:util');
const { join, resolve } = require('node:path');
const { chromium, webkit } = require('playwright');
const { verifySourceBinding } = require('../../build/source-binding.cjs');

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const root = resolve(__dirname, '../../..');
const bundle = join(root, 'build/cocosair.module.js');
const vendor = 'vendor/builtin-source/generated/';
const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        hardware: { type: 'string' },
        frames: { type: 'string' },
        headed: { type: 'boolean' },
        'require-product': { type: 'boolean' },
        'presentation-contact': { type: 'boolean' },
        'footprint-floor': { type: 'boolean' },
    },
});
const [executable, input, output] = positionals;
assert.ok(
    executable && input && output && positionals.length === 3,
    'Pass browser executable, bake output and report path [--frames new-dir] [--hardware model] [--headed] [--require-product | --presentation-contact]',
);
const expectedGpu = values.hardware?.trim();
if (values.hardware !== undefined) assert.ok(expectedGpu?.length >= 4, 'Specify an expected physical GPU model');
const wpe = executable.endsWith('pw_run.sh');
assert.ok(!expectedGpu || !wpe, 'Hardware validation requires Chromium GPU process evidence');
const fixture = readFileSync(join(input, 'scene.json'));
const {
    schema,
    camera: { width, height },
    faces,
    size,
    linearScale,
    exposure = 1,
} = JSON.parse(fixture);
const product = schema === 'e12-cornell-product-v1';
const contact = values['presentation-contact'] === true;
if (values['footprint-floor'])
    assert.ok(contact, 'Floor footprint validation requires the contact presentation profile');
assert.ok(product || schema === 'e12-cornell-two-box-v1');
if (contact) assert.ok(product && !values['require-product'], 'Contact presentation is a separate product probe');
if (values['require-product']) assert.ok(product, 'E12_PRODUCT_PROFILE_REQUIRED: use the --bake-product output');
const sceneProfile = { schema, width, height, chartSize: size };
assert.deepEqual([width, height, size], product ? [320, 180, contact ? 128 : 64] : [160, 160, 32]);
assert.ok(faces.every((face) => (face.chartSize ?? size) === (contact && face.id === 'floor' ? 256 : size)));
assert.equal(exposure, product ? 1.75 : 1);
assert.ok(linearScale >= 1 && linearScale <= 14);
assert.equal(faces.length, 15);
const page = readFileSync(join(__dirname, 'e12-room-page.mjs'));
const routes = new Map([
    [
        '/',
        [
            'text/html',
            `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="${width}" height="${height}"></canvas></div></div><script type="module" src="/fixture.mjs"></script>`,
        ],
    ],
    ['/fixture.mjs', ['text/javascript', page]],
    [
        '/lightmap-reconstruction.mjs',
        ['text/javascript', readFileSync(join(__dirname, 'e12-lightmap-reconstruction.mjs'))],
    ],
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
for (const { id, chartSize = size } of faces) {
    assert.match(id, /^[a-z-]+$/);
    for (const term of ['direct', 'indirect', 'full']) {
        const name = id + '-' + term + '.rgba';
        assert.ok(!Object.hasOwn(chartHashes, name));
        const bytes = readFileSync(join(input, name));
        assert.equal(bytes.length, chartSize * chartSize * 4);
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

const knownSoftware = /swiftshader|llvmpipe|softpipe|software|basic render|\bwarp\b|virtualbox|vmware|parallels|virgl/i;

function saveReport(evidence) {
    writeFileSync(output, JSON.stringify({ sceneProfile, ...evidence }, null, 2) + '\n', { flag: 'wx' });
}

function inspect(images) {
    const raw = Object.fromEntries(Object.entries(images).map(([term, bytes]) => [term, Buffer.from(bytes, 'base64')]));
    assert.deepEqual(Object.keys(raw), ['off', 'direct', 'indirect', 'full', 'ids']);
    for (const bytes of Object.values(raw)) assert.equal(bytes.length, width * height * 4);
    const summary = Object.fromEntries(
        ['direct', 'indirect', 'full'].map((name) => [
            name,
            {
                transferMaxByte: 0,
                transferSquare: 0,
                highGradient: 0,
                maxLinearError: 0,
                transferBudgetRatio: 0,
                bakeSquare: 0,
                bakeMaximum: 0,
            },
        ]),
    );
    const coverage = Array(faces.length).fill(0);
    const floor = { shadow: { count: 0, squared: 0 }, edge: { count: 0, squared: 0 }, other: { count: 0, squared: 0 } };
    const roi = product
        ? { left: [112, 139], right: [181, 208], y: [58, 91] }
        : { left: [42, 62], right: [100, 117], y: [56, 86] };
    const between = (v, [a, b]) => v >= a && v <= b;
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
            if (faces[face].id === 'back' && (between(x, roi.left) || between(x, roi.right)) && between(y, roi.y)) {
                const left = x < width / 2;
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
                    const target = 255 * Math.sqrt(Math.min(1, src * exposure));
                    const row = summary[name];
                    row.transferMaxByte = Math.max(row.transferMaxByte, Math.abs(sample(name) - Math.round(target)));
                    const byte = sample(name);
                    const displayedLinear = Math.min(1, src * exposure) / exposure;
                    const error = Math.abs((byte / 255) ** 2 / exposure - displayedLinear);
                    row.maxLinearError = Math.max(row.maxLinearError, error);
                    // UNORM bilinear interpolation can round at both axes (two
                    // half-code errors). Add the RGBA8 output half-code in
                    // the engine's square-root domain, converted to linear.
                    const maxInputQuantization = (linearScale * faces[face].albedo[c]) / 255;
                    const maxOutputQuantization = ((byte + 0.5) ** 2 - byte ** 2) / 255 ** 2;
                    const ratio = error / (maxInputQuantization + maxOutputQuantization / exposure + 1e-6);
                    const chartGradient =
                        product &&
                        [-1, 1, -width, width].some(
                            (delta) => Math.abs(chart[name].value((offset / 4 + delta) * 3 + c) - src) > 0.025,
                        );
                    if (chartGradient) row.highGradient++;
                    else if (ratio > row.transferBudgetRatio) {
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
        browser = await (wpe ? webkit : chromium).launch({
            executablePath: executable,
            headless: !values.headed,
            ...(wpe || expectedGpu
                ? {}
                : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
        });
        let gpu;
        if (expectedGpu) {
            const session = await browser.newBrowserCDPSession();
            gpu = (await session.send('SystemInfo.getInfo')).gpu;
            await session.detach();
            if (
                !/^enabled/.test(gpu?.featureStatus?.webgl ?? '') ||
                knownSoftware.test(gpu?.auxAttributes?.glRenderer ?? '')
            ) {
                const failure = 'E12_HARDWARE_REQUIRED: Chromium reports no hardware-accelerated WebGL';
                saveReport({
                    status: 'FAIL',
                    failure,
                    browser: browser.version(),
                    platform: platform(),
                    expectedGpu,
                    binding: source.receiptSha256,
                    fixture: sha(fixture),
                    renderer: gpu?.auxAttributes?.glRenderer ?? null,
                    webglStatus: gpu?.featureStatus?.webgl ?? null,
                });
                throw Error(failure);
            }
        }
        const tab = await browser.newPage();
        const errors = [];
        tab.on('pageerror', (error) => {
            errors.push(String(error));
            console.error(error);
        });
        tab.on('console', (message) => {
            if (message.type() === 'error') errors.push(message.text());
        });
        const query = new URLSearchParams();
        if (values.frames) query.set('preview', '1');
        if (values['footprint-floor']) query.set('footprint', 'floor');
        await tab.goto('http://127.0.0.1:' + server.address().port + '/?' + query);
        await tab.waitForFunction(() => typeof window.__probe === 'function', null, { timeout: 30000 });
        const capture = await tab.evaluate(() => window.__probe());
        const result = inspect(capture.images);
        const graphics = {
            platform: platform(),
            release: release(),
            mode: expectedGpu ? 'hardware-required' : 'diagnostic',
            expectedGpu: expectedGpu ?? null,
            context: capture.context,
            devices:
                gpu?.devices.map(({ vendorId, deviceId, vendorString, deviceString, driverVersion }) => ({
                    vendorId,
                    deviceId,
                    vendorString,
                    deviceString,
                    driverVersion,
                })) ?? [],
            featureStatus: gpu?.featureStatus ?? null,
            gpuProcessRenderer: gpu?.auxAttributes?.glRenderer ?? null,
        };
        const modelMatches = (name) =>
            typeof name === 'string' && name.toLowerCase().includes(expectedGpu.toLowerCase());
        const hardwareVerified = Boolean(
            expectedGpu &&
            modelMatches(graphics.context.renderer) &&
            !knownSoftware.test(graphics.context.renderer) &&
            /^enabled/.test(gpu?.featureStatus?.webgl ?? '') &&
            graphics.devices.some(
                (d) =>
                    [0x10de, 0x1002, 0x8086, 0x106b, 0x5143, 0x13b5].includes(d.vendorId) &&
                    d.deviceId > 0 &&
                    (modelMatches(d.deviceString) || modelMatches(graphics.gpuProcessRenderer)) &&
                    !knownSoftware.test(d.deviceString ?? '') &&
                    !knownSoftware.test(graphics.gpuProcessRenderer ?? ''),
            ),
        );
        if (values.frames) mkdirSync(values.frames);
        const previews = Object.fromEntries(
            Object.entries(capture.previews).map(([term, encoded]) => {
                const bytes = Buffer.from(encoded, 'base64');
                assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
                writeFileSync(join(values.frames, term + '.png'), bytes, { flag: 'wx' });
                return [term, sha(bytes)];
            }),
        );
        const evidence = {
            browser: browser.version(),
            graphics,
            hardwareVerified,
            previews,
            binding: source.receiptSha256,
            fixture: sha(fixture),
            page: sha(page),
            chartHashes,
            ids: sha(facesCenter),
            reference: [eye.direct.hash, eye.full.hash, chart.direct.hash, chart.indirect.hash, chart.full.hash],
            errors,
            ...result,
        };
        try {
            assert.deepEqual(errors, []);
            if (expectedGpu)
                assert.ok(hardwareVerified, 'E12_HARDWARE_REQUIRED: browser did not verify the requested physical GPU');
            assert.ok(result.pixels > (product ? 30000 : 22000), 'Insufficient stable pixel coverage');
            for (const id of [
                'left',
                'right',
                'floor',
                'ceiling',
                'back',
                'tall-front',
                'short-front',
                'short-top',
                ...(product ? ['tall-right', 'short-left'] : []),
            ]) {
                assert.ok(result.coverage[id] >= 100, 'Missing camera-facing geometry: ' + id);
            }
            assert.ok(result.floor.shadow.count && result.floor.edge.count, 'Missing floor shadow controls');
            for (const { count, meanMargin } of Object.values(result.bleed))
                assert.ok(count >= 100 && meanMargin > 0.005, 'Missing expected colored wall bounce');
            assert.equal(result.mismatch, 0, 'Engine projected a different surface in stable interiors');
            assert.equal(result.offLeak, 0, 'Lighting with maps disabled must stay black');
            for (const row of Object.values(result.summary)) {
                // The wider perspective and 64px maps expose steep interior texture
                // transitions. Keep the single-code ratio as a diagnostic; gate the
                // product profile on a uniform linear bound across all pixels.
                if (product) {
                    assert.ok(
                        row.transferRms < 0.0015 && row.maxLinearError < 0.012,
                        'Product transfer mismatch including high-gradient pixels',
                    );
                } else {
                    assert.ok(
                        row.transferBudgetRatio <= 1,
                        'Linear chart transfer exceeded the input/output quantization budget',
                    );
                }
            }
        } catch (error) {
            saveReport({ status: 'FAIL', failure: error.message, ...evidence });
            throw error;
        }
        saveReport({ status: 'PASS', ...evidence });
        console.log(JSON.stringify({ status: 'PASS', hardwareVerified, ...result }));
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
