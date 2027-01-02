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
const sourceRoot = path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || root);
const binding = verifySourceBinding(sourceRoot, bundle);
assert(binding.matches, JSON.stringify(binding));
const entries = JSON.parse(fs.readFileSync(bundle + '.sources.json')).sources;
assert.deepEqual(
    entries.filter(
        (e) => !e.path.startsWith('src/') || sha(fs.readFileSync(path.join(sourceRoot, e.path))) !== e.sha256,
    ),
    [],
);
const out = process.argv[2] || 'test-results/u07-auto-combined';
fs.mkdirSync(out, { recursive: true });
const report = {
    completed: false,
    binding,
    worktreeSourceMatches: entries.length,
    bundleSha256: sha(fs.readFileSync(bundle)),
    scope: 'Native Custom WebGPU actual combined GPU POSITION morph plus pure real-time LBS; independent native morph-first and wrong-order raster, auto prior/reset. No hardware or performance claim.',
    fixtureHashes: Object.fromEntries(
        ['combined-geometry.mjs', 'combined-probe.mjs'].map((f) => [f, sha(fs.readFileSync(path.join(fixture, f)))]),
    ),
    rows: [],
};
const routes = new Map([
    ['/fixture.mjs', path.join(fixture, 'combined-probe.mjs')],
    ['/combined-geometry.mjs', path.join(fixture, 'combined-geometry.mjs')],
    ['/vendor/custom-effects.json', path.join(sourceRoot, 'vendor/builtin-source/generated/custom-effects.json')],
    ['/vendor/custom-layout.bin', path.join(sourceRoot, 'vendor/builtin-source/generated/custom-layout.bin')],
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
        for (const kind of process.env.AIR_DEFORM_ONLY ? [process.env.AIR_DEFORM_ONLY] : ['combined']) {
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
                const [a, b, reverse, w, c, hidden, first, stable] = run.rows;
                assert.equal(run.rows.length, 8);
                assert(a.maskCount > 100 && b.maskCount > 100);
                assert.deepEqual(a.world, b.world);
                assert.equal(a.rendererModel, 'SkinningModel');
                assert(a.hasMorph && a.skin);
                assert.equal(a.weight, 0);
                assert.equal(b.weight, 1);
                assert.equal(reverse.weight, 0.25);
                assert(a.modelPatches.some((p) => p.name === 'CC_USE_SKINNING' && p.value));
                assert(a.modelPatches.some((p) => p.name === 'CC_USE_MORPH' && p.value));
                assert(a.modelPatches.some((p) => p.name === 'CC_MORPH_TARGET_USE_TEXTURE' && p.value));
                assert.deepEqual(a.joint, [0, 0, 0]);
                assert(Math.abs(b.joint[0] - 0.15) < 1e-5 && Math.abs(b.joint[1] - 0.1) < 1e-5);
                assert(Math.abs(b.rotation[2] - Math.sin((35 * Math.PI) / 360)) < 1e-5);
                const expected = rasterOracle(b, ...run.dimensions);
                const wrong = rasterOracle(
                    { ...b, geometry: b.wrongGeometry, authored: b.wrongOrder },
                    ...run.dimensions,
                );
                const correctMask = expected.mask,
                    wrongMask = wrong.mask;
                delete expected.mask;
                delete wrong.mask;
                run.orderWitness = {
                    correct: compare(correctMask, run.masks[1]),
                    wrong: compare(wrongMask, run.masks[1]),
                    independentCorrect: expected,
                    independentWrong: wrong,
                };
                assert.equal(run.orderWitness.correct.iou, 1);
                assert(run.orderWitness.wrong.changed > 100);
                for (const [label, row, silhouette] of [
                    ['forward', b, run.masks[1]],
                    ['return', reverse, run.masks[2]],
                ]) {
                    const independent = rasterOracle(row, ...run.dimensions);
                    const imask = independent.mask;
                    delete independent.mask;
                    assert.equal(compare(imask, silhouette).iou, 1);
                    assert(independent.nonzero > 500 && independent.error <= 0.001 && independent.depthError < 0.02);
                    if (row.automatic) {
                        const actual = rasterOracle({ ...row, authored: row.automatic }, ...run.dimensions);
                        const amask = actual.mask;
                        delete actual.mask;
                        const nativeComparison = compare(amask, silhouette),
                            independentComparison = compare(amask, imask);
                        assert.equal(nativeComparison.iou, 1);
                        assert.equal(independentComparison.iou, 1);
                        assert(actual.nonzero > 500 && actual.error <= 0.001 && actual.depthError < 0.02);
                        let max = 0;
                        for (let i = 0; i < row.automatic.length; i++) {
                            if (i % 4 === 3) assert.equal(row.automatic[i], row.authored[i]);
                            else max = Math.max(max, Math.abs(row.automatic[i] - row.authored[i]));
                        }
                        assert(max < 0.02);
                        (run.autoFields ??= {})[label] = { actual, independentComparison, nativeComparison, max };
                    }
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
                run.reprojectedSilhouetteComparison = compare(run.masks[4], mask);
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
                run.authoredMeasured = true;
                run.automaticDeformationSupported = !!run.autoFields?.forward && !!run.autoFields?.return;
                for (const row of [a, b, reverse, first, stable]) {
                    assert.equal(row.status.motionReason, 'native combined morph and skin raster');
                    assert(row.draws.some((x) => x.mode === 2));
                }
                assert(run.automaticDeformationSupported, 'actual combined auto field absent');
                assert(a.draws.some((d) => d.mode === 2 && d.feedback === 0));
                assert(b.draws.some((d) => d.mode === 2 && d.feedback > 0.85));
                assert(reverse.draws.some((d) => d.mode === 2 && d.feedback > 0.85));
                const pixels = (r) =>
                    Array.from({ length: r.automatic.length / 4 }, (_, i) =>
                        r.automatic.slice(i * 4, i * 4 + 4),
                    ).filter((o) => o[3] !== 0);
                const f = pixels(first),
                    g = pixels(stable);
                run.reset = {
                    firstPixels: f.length,
                    stablePixels: g.length,
                    firstInvalid: f.filter((v) => v[3] < 0).length,
                    stableValid: g.filter((v) => v[3] > 0.5).length,
                    stableMaxUV: Math.max(...g.map((v) => Math.hypot(v[0], v[1]))),
                };
                assert(first.draws.some((d) => d.mode === 2 && d.feedback === 0));
                assert(stable.draws.some((d) => d.mode === 2 && d.feedback > 0.85));
                assert(f.length > 100 && f.every((v) => v[3] < 0));
                assert(g.length === f.length && g.every((v) => v[3] > 0.5 && Math.hypot(v[0], v[1]) < 0.001));
                run.measured = true;
                run.authoredGate = true;
                console.error(
                    kind,
                    'measured actual deforming geometry, mode checked and native authored witness passed',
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
