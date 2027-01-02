// Verify the public page and UI, not the isolated mathematical fixtures. No physical performance claim.
const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto');
const assert = require('node:assert/strict'),
    { chromium } = require('playwright'),
    { PNG } = require('pngjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build'));
const bundle = path.join(sdk, 'cocosair.module.js'),
    sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const binding = verifySourceBinding(path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || root), bundle);
assert.ok(binding.matches, JSON.stringify(binding));
const entries = JSON.parse(fs.readFileSync(bundle + '.sources.json')).sources;
assert.deepEqual(
    entries.filter((e) => !e.path.startsWith('src/') || sha(fs.readFileSync(path.join(root, e.path))) !== e.sha256),
    [],
);
const out = path.resolve(process.argv[2] || 'test-results/ex06-ex07');
fs.mkdirSync(out, { recursive: true });
const only = process.env.AIR_EXAMPLE_CASE,
    report = {
        completed: false,
        binding,
        worktreeSourceMatches: entries.length,
        bundleSha256: sha(fs.readFileSync(bundle)),
        scope: 'User-facing controls and actual canvas captures on Chromium software backends. Not hardware or formal benchmark acceptance.',
        runs: [],
    };
const server = http.createServer((q, r) => {
    const url = new URL(q.url, 'http://localhost'),
        p = decodeURIComponent(url.pathname),
        sdkReq = p.startsWith('/build/'),
        base = sdkReq ? sdk : root;
    const f = path.resolve(base, '.' + (sdkReq ? p.slice(6) : p));
    if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
        r.writeHead(404).end();
        return;
    }
    const type = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.wasm': 'application/wasm',
    };
    r.writeHead(200, { 'Content-Type': type[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
});
const delta = (a, b) => {
    assert.equal(a.length, b.length);
    let n = 0,
        max = 0;
    for (let i = 0; i < a.length; i += 4) {
        let d = 0;
        for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(a[i + k] - b[i + k]));
        if (d) n++;
        max = Math.max(max, d);
    }
    return { pixels: n, max };
};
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
    report.exampleInputs = Object.fromEntries(
        ['gaussian-glow-stress', 'metaball-isosurface'].flatMap((id) =>
            [
                'index.html',
                'example.json',
                'style.css',
                'src/main.js',
                ...(id === 'metaball-isosurface' ? ['src/field.js'] : []),
            ].map((f) => {
                const key = 'examples/' + id + '/' + f;
                return [key, sha(fs.readFileSync(path.join(root, key)))];
            }),
        ),
    );
    try {
        for (const [id, backend, api] of [
            ['gaussian-glow-stress', 'webgl2', '__glowLab'],
            ['metaball-isosurface', 'webgl2', '__surfaceLab'],
            ['metaball-isosurface', 'webgpu', '__surfaceLab'],
        ]) {
            const key = id + '-' + backend;
            if (only && key !== only) continue;
            const page = await browser.newPage({ viewport: { width: 640, height: 620 }, deviceScaleFactor: 1 });
            const run = { id, backend, errors: [], external: [], frames: [], comparisons: {}, passed: false };
            report.runs.push(run);
            page.on('pageerror', (e) => run.errors.push(e.message));
            page.on('console', (m) => {
                if (m.type() === 'error') run.errors.push(m.text());
            });
            await page.route('**/*', (route) =>
                route
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? route.continue()
                    : (run.external.push(route.request().url()), route.abort()),
            );
            try {
                await page.goto(origin + '/examples/' + id + '/index.html?renderer=' + backend);
                await page.waitForFunction((k) => !!window[k] || document.body.dataset.error, api, { timeout: 40000 });
                assert.ok(
                    await page.evaluate((k) => !!window[k], api),
                    (await page.locator('#status').innerText()) + ' ' + JSON.stringify(run.errors),
                );
                // Wait for the initial container ResizeObserver and that frame's completion before baseline.
                await page.waitForTimeout(220);
                const imgs = {},
                    st = () => page.evaluate((k) => window[k].settled(), api);
                const frame = async (label) => {
                    const state = await st();
                    await page.evaluate(
                        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
                    );
                    const file = key + '-' + label + '.png',
                        bytes = await page.locator('#GameCanvas').screenshot({ path: path.join(out, file) }),
                        image = PNG.sync.read(bytes);
                    const bins = new Set();
                    for (let i = 0; i < image.data.length; i += 16)
                        bins.add((image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2]);
                    assert.ok(bins.size > 8, 'blank screenshot: ' + label + '/' + bins.size);
                    imgs[label] = image.data;
                    run.frames.push({
                        label,
                        file,
                        sha256: sha(bytes),
                        uniqueQuarterSample: bins.size,
                        dimensions: [image.width, image.height],
                        state,
                    });
                    return state;
                };
                const cmp = (a, b) => (run.comparisons[a + '__' + b] = delta(imgs[a], imgs[b]));
                const select = (id, v) => page.selectOption('#' + id, v);
                const range = (id, v) => page.locator('#' + id).fill(v);
                const initial = await frame('initial');
                if (id === 'gaussian-glow-stress') {
                    assert.equal(initial.mode, 'legacy');
                    await select('mode', 'reference');
                    const exact = await frame('reference');
                    assert.equal(exact.taps, 21);
                    await select('mode', 'paired');
                    const paired = await frame('paired');
                    assert.equal(paired.taps, 11);
                    assert.equal(paired.reason, 'sparse');
                    assert(paired.pixels < paired.whole);
                    assert(cmp('reference', 'paired').max <= 3);
                    await page.uncheck('#roi');
                    const full = await frame('full');
                    assert.equal(full.reason, 'unknown');
                    assert(cmp('full', 'paired').max <= 3);
                    await page.check('#roi');
                    await select('field', 'dense');
                    const dense = await frame('dense');
                    assert.equal(dense.reason, 'dense');
                    assert(cmp('paired', 'dense').pixels > 50);
                    await select('field', 'edge');
                    const edge = await frame('edge');
                    assert.equal(edge.reason, 'sparse');
                    assert(edge.pixels < paired.pixels);
                    await page.uncheck('#roi');
                    await frame('edge-full');
                    assert(cmp('edge', 'edge-full').max <= 3);
                    await page.check('#roi');
                    await page.check('#alpha');
                    const alpha = await frame('alpha');
                    assert.equal(alpha.reason, 'transparent');
                    assert(cmp('edge', 'alpha').pixels > 60);
                    await range('exposure', '1.6');
                    await select('radius', '22');
                    const wide = await frame('wide');
                    assert.equal(wide.taps, 23);
                    assert.equal(wide.exposure, 1.6);
                    assert(cmp('wide', 'alpha').pixels > 10);
                    await page.click('#seed');
                    assert.notEqual((await frame('seed')).seed, 7);
                } else {
                    assert.equal(initial.indices, initial.triangles * 3);
                    assert(initial.triangles > 50);
                    await page.click('#step');
                    const step = await frame('step');
                    assert(step.phase > 0);
                    assert(cmp('initial', 'step').pixels > 100);
                    const box = await page.locator('canvas').boundingBox();
                    await page.mouse.move(box.x + box.width * 0.48, box.y + box.height * 0.5);
                    await page.mouse.down();
                    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.4, { steps: 3 });
                    await page.mouse.up();
                    const drag = await frame('drag');
                    assert(drag.drag[0] > 0.1);
                    assert(cmp('step', 'drag').pixels > 30);
                    await select('field', 'liquid');
                    await frame('liquid');
                    assert(cmp('drag', 'liquid').pixels > 200);
                    await range('threshold', '0.8');
                    await frame('threshold');
                    assert(cmp('liquid', 'threshold').pixels > 80);
                    await range('scale', '1.25');
                    await frame('scale');
                    assert(cmp('threshold', 'scale').pixels > 100);
                    await select('grid', '40');
                    assert.equal((await frame('grid')).resolution, 40);
                    await page.click('#seed');
                    assert.notEqual((await frame('seed')).seed, 7);
                    await page.click('#play');
                    await page.waitForFunction((k) => window[k].state().phase > 0.3, api);
                    await page.click('#play');
                    await frame('pause');
                }
                await page.click('#reset');
                await frame('reset');
                assert.equal(cmp('initial', 'reset').pixels, 0, 'deterministic reset');
                await page.setViewportSize({ width: 550, height: 500 });
                await page.waitForTimeout(300);
                await frame('resize');
                assert.notDeepEqual(run.frames.at(-1).dimensions, run.frames[0].dimensions);
                assert.equal(await page.evaluate((k) => window[k].dispose(), api), true);
                if (id === 'gaussian-glow-stress') assert(run.frames.every((f) => f.state.error === 0));
                assert.deepEqual(run.errors, []);
                assert.deepEqual(run.external, []);
                run.passed = true;
            } catch (e) {
                run.failure = String(e.stack || e);
                throw e;
            } finally {
                await page.close();
            }
        }
        // Negative support gate is checked at the true public URL, not by silently converting into WebGL2.
        const fallback = await browser.newPage();
        try {
            await fallback.goto(origin + '/examples/gaussian-glow-stress/index.html?renderer=webgpu');
            await fallback.waitForFunction(() => document.body.dataset.error === 'true');
            report.unsupportedWebGpuGlow = await fallback.locator('#status').innerText();
            assert.match(report.unsupportedWebGpuGlow, /requires WebGL2/);
            assert.equal(await fallback.evaluate(() => typeof window.__glowLab), 'undefined');
        } finally {
            await fallback.close();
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
