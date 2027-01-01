// Scoped real Custom pipeline deformation negative + independent authored native GPU raster.
const fs = require('node:fs'),
    http = require('node:http'),
    path = require('node:path'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    fixture = path.join(root, 'test/fixtures/u07-deformation-motion'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
    bundle = path.join(sdk, 'cocosair.module.js'),
    sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const binding = verifySourceBinding(path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || root), bundle);
assert(binding.matches, JSON.stringify(binding));
const entries = JSON.parse(fs.readFileSync(bundle + '.sources.json')).sources;
assert.deepEqual(
    entries.filter((e) => !e.path.startsWith('src/') || sha(fs.readFileSync(path.join(root, e.path))) !== e.sha256),
    [],
);
const out = process.argv[2] || 'test-results/u07-deform';
fs.mkdirSync(out, { recursive: true });
const report = {
    completed: false,
    binding,
    worktreeSourceMatches: entries.length,
    bundleSha256: sha(fs.readFileSync(bundle)),
    scope: 'Native Custom WebGPU actual glTF deforming scene, unsupported automatic path and independent authored native triangle raster. No automatic deform implementation, physical performance or bbox proxy.',
    fixtureHashes: Object.fromEntries(
        ['geometry.mjs', 'probe.mjs'].map((f) => [f, sha(fs.readFileSync(path.join(fixture, f)))]),
    ),
    rows: [],
};
const routes = new Map([
    ['/fixture.mjs', path.join(fixture, 'probe.mjs')],
    ['/geometry.mjs', path.join(fixture, 'geometry.mjs')],
    ['/vendor/custom-effects.json', path.join(root, 'vendor/builtin-source/generated/custom-effects.json')],
    ['/vendor/custom-layout.bin', path.join(root, 'vendor/builtin-source/generated/custom-layout.bin')],
]);
const server = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://localhost').pathname;
    if (p === '/') {
        r.writeHead(200, { 'Content-Type': 'text/html' }).end(
            '<!doctype html><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="384" height="256"></canvas></div></div><script type="module">import("/fixture.mjs").catch(e=>{window.deformationError=String(e.stack||e);window.deformationResult??={rows:[],masks:[],shots:{}};})</script>',
        );
        return;
    }
    let f = routes.get(p);
    if (p.startsWith('/build/')) {
        f = path.resolve(sdk, p.slice(7));
        if (!f.startsWith(sdk + path.sep)) f = null;
    }
    if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
        r.writeHead(404).end();
        return;
    }
    r.writeHead(200, {
        'Content-Type': f.endsWith('.json')
            ? 'application/json'
            : f.endsWith('.bin')
              ? 'application/octet-stream'
              : f.endsWith('.wasm')
                ? 'application/wasm'
                : 'text/javascript',
    });
    fs.createReadStream(f).pipe(r);
});
function compare(a, b) {
    let intersection = 0,
        union = 0,
        changed = 0;
    for (let i = 0; i < a.length; i++) {
        if (a[i] || b[i]) union++;
        if (a[i] && b[i]) intersection++;
        if (a[i] !== b[i]) changed++;
    }
    return { intersection, union, iou: intersection / union, changed };
}
function rasterOracle(row, W, H) {
    const cur = row.geometry.currentClip.map((v) => [(v[0] / v[3]) * 0.5 + 0.5, (-v[1] / v[3]) * 0.5 + 0.5]);
    const prior = row.geometry.previousClip.map((v) => [(v[0] / v[3]) * 0.5 + 0.5, (-v[1] / v[3]) * 0.5 + 0.5]);
    const inside = [],
        mask = [];
    const denom = (cur[1][1] - cur[2][1]) * (cur[0][0] - cur[2][0]) + (cur[2][0] - cur[1][0]) * (cur[0][1] - cur[2][1]);
    let err = 0,
        bs = 0,
        count = 0,
        nonzero = 0,
        min = Infinity,
        max = -Infinity;
    const samples = [];
    for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
            const u = (x + 0.5) / W,
                v = (y + 0.5) / H,
                j = (y * W + x) * 4,
                a = row.authored.slice(j, j + 4);
            mask.push(a[3] > 0.5 ? 1 : 0);
            const l0 = ((cur[1][1] - cur[2][1]) * (u - cur[2][0]) + (cur[2][0] - cur[1][0]) * (v - cur[2][1])) / denom;
            const l1 = ((cur[2][1] - cur[0][1]) * (u - cur[2][0]) + (cur[0][0] - cur[2][0]) * (v - cur[2][1])) / denom;
            const l2 = 1 - l0 - l1;
            if (Math.min(l0, l1, l2) > 0.05) {
                const ls = [l0, l1, l2],
                    expected = [
                        ls.reduce((s, l, i) => s + l * prior[i][0], 0) - u,
                        ls.reduce((s, l, i) => s + l * prior[i][1], 0) - v,
                        ls.reduce((s, l, i) => s + l * row.geometry.previousDepth[i], 0),
                        1,
                    ];
                assert(a[3] > 0.5, 'interior raster sample absent');
                const d = Math.max(...a.slice(0, 2).map((p, i) => Math.abs(p - expected[i])));
                err = Math.max(err, d);
                bs = Math.max(bs, Math.abs(a[2] - expected[2]));
                count++;
                if (Math.hypot(a[0], a[1]) > 0.002) nonzero++;
                min = Math.min(min, a[0]);
                max = Math.max(max, a[0]);
                if (samples.length < 10 && l2 > 0.25 && l0 > 0.15 && l1 > 0.15)
                    samples.push({ x, y, actual: a, expected });
            }
        }
    return { mask, count, nonzero, min, max, error: err, depthError: bs, samples, cur, prior };
}
async function main() {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port,
        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.CHROME_BIN,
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
    try {
        for (const kind of process.env.AIR_DEFORM_ONLY ? [process.env.AIR_DEFORM_ONLY] : ['morph', 'skin']) {
            const page = await browser.newPage({ viewport: { width: 384, height: 256 }, deviceScaleFactor: 1 }),
                run = { kind, errors: [], external: [] };
            report.rows.push(run);
            page.on('pageerror', (e) => {
                run.errors.push(e.message);
                console.error(e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    run.errors.push(m.text());
                    console.error(m.text().slice(0, 1000));
                }
            });
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? r.continue()
                    : (run.external.push(r.request().url()), r.abort()),
            );
            try {
                await page.goto(origin + '/?kind=' + kind);
                await page.waitForFunction(() => window.deformationReady || window.deformationError, undefined, {
                    timeout: 45000,
                });
                Object.assign(run, await page.evaluate(() => window.deformationResult));
                const error = await page.evaluate(() => window.deformationError);
                if (error) throw Error(error);
                const shots = run.shots;
                delete run.shots;
                run.frames = [];
                for (const [label, data] of Object.entries(shots)) {
                    const buf = Buffer.from(data.split(',')[1], 'base64'),
                        file = kind + '-' + label + '.png';
                    fs.writeFileSync(path.join(out, file), buf);
                    run.frames.push({ label, file, sha256: sha(buf) });
                }
                assert.equal(run.validation, null);
                assert.deepEqual(run.errors, []);
                assert.deepEqual(run.external, []);
                const [a, b, w, c, hidden] = run.rows;
                assert.equal(run.rows.length, 5);
                assert(a.maskCount > 100 && b.maskCount > 100);
                assert.deepEqual(a.world, b.world, 'root transform must not represent deformation');
                for (const row of [a, b]) {
                    assert(row.status.active);
                    assert.equal(row.status.motionReason, 'unsupported-visible-geometry-or-device');
                    assert(row.draws.some((d) => d.mode === 0 && d.feedback === 0));
                }
                if (kind === 'morph') {
                    assert(a.hasMorph);
                    assert.equal(a.weight, 0);
                    assert.equal(b.weight, 1);
                    assert.equal(a.rendererModel, 'MorphModel');
                } else {
                    assert.equal(a.rendererModel, 'SkinningModel');
                    assert.deepEqual(a.joint, [0, 0, 0]);
                    assert(Math.abs(b.joint[0] - 0.45) < 1e-5 && Math.abs(b.joint[1] - 0.25) < 1e-5);
                }
                run.actualDeformation = compare(run.masks[0], run.masks[1]);
                assert(run.actualDeformation.changed > 100);
                for (const row of [w, c]) {
                    assert.equal(row.status.motionReason, 'authored motion takes priority');
                    assert(row.draws.some((d) => d.mode === 1));
                }
                assert(
                    c.draws.some((d) => d.mode === 1 && d.feedback > 0.85),
                    'actual authored data selected with valid accumulated feedback',
                );
                const o = rasterOracle(c, ...run.dimensions);
                const mask = o.mask;
                delete o.mask;
                run.independentRaster = o;
                run.nativeSilhouetteComparison = compare(run.masks[1], mask);
                run.reprojectedSilhouetteComparison = compare(run.masks[3], mask);
                assert(
                    o.count > 100 && o.nonzero > 100 && o.error < 0.001 && o.depthError < 0.006 && o.max - o.min > 0.02,
                );
                assert(
                    run.nativeSilhouetteComparison.iou > 0.9,
                    'authored raster not matching actual deformed native geometry',
                );
                assert(run.reprojectedSilhouetteComparison.iou > 0.9, 'rendered authored motion silhouette mismatch');
                assert.equal(hidden.status.motionReason, 'native rigid raster');
                assert(hidden.draws.some((d) => d.mode === 2));
                run.measured = true;
                run.automaticDeformationSupported = false;
                run.authoredGate = true;
                console.error(
                    kind,
                    'measured actual deforming geometry, rejected auto and native authored witness passed',
                );
            } catch (e) {
                run.failure = String(e.stack || e);
                throw e;
            } finally {
                await page.close();
            }
        }
        report.completed = true;
    } finally {
        await browser.close();
        await new Promise((r) => server.close(r));
        fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
    server.close();
});
