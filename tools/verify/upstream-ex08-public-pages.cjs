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
const out = path.resolve(process.argv[2] || 'test-results/ex08');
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
        ['volumetric-smoke', 'volumetric-fire', 'volumetric-fog'].flatMap((id) =>
            ['index.html', 'example.json', 'src/main.js', ...(id === 'volumetric-smoke' ? ['src/lab.js'] : [])].map(
                (f) => {
                    const key = 'examples/' + id + '/' + f;
                    return [key, sha(fs.readFileSync(path.join(root, key)))];
                },
            ),
        ),
    );
    try {
        for (const [id, backend, api] of ['volumetric-smoke', 'volumetric-fire', 'volumetric-fog'].flatMap((id) =>
            ['webgpu', 'webgl2'].map((b) => [id, b, '__volumeDemo']),
        )) {
            const key = id + '-' + backend;
            if (only && key !== only) continue;
            const page = await browser.newPage({ viewport: { width: 370, height: 465 }, deviceScaleFactor: 1 });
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
                await page.goto(origin + '/examples/' + id + '/index.html?step=1&renderer=' + backend);
                await page.waitForFunction(
                    (k) => (!!window[k] && window.__appReady) || document.body.dataset.error,
                    api,
                    { timeout: 40000 },
                );
                assert.ok(
                    await page.evaluate((k) => !!window[k], api),
                    (await page.locator('#status').innerText()) + ' ' + JSON.stringify(run.errors),
                );
                // Wait for the initial container ResizeObserver and that frame's completion before baseline.
                await page.waitForTimeout(220);
                const imgs = {},
                    st = () => page.evaluate((k) => window[k].info, api);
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
                // The fallback reset intentionally stops and clears every particle. The resulting
                // opaque scene is not a volume photograph. Keep the ordinary nonblank threshold,
                // independently require exact background/floor/blocker samples and two identical
                // empty states. Observed initial failure: 370x261 restart contains 78,970 exact
                // background, 13,988 floor and 3,355 blocker pixels (not a cleared/black canvas).
                const emptyFrame = async (label) => {
                    const state = await st();
                    assert.equal(state.fallbackDetails.count, 0);
                    assert(state.fallbackDetails.paused);
                    assert.equal(state.fallbackDetails.position, 0);
                    await page.evaluate(
                        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
                    );
                    const file = key + '-' + label + '.png',
                        bytes = await page.locator('#GameCanvas').screenshot({ path: path.join(out, file) }),
                        im = PNG.sync.read(bytes);
                    const rgb = (x, y) =>
                        Array.from(
                            im.data.slice(
                                4 * (Math.floor(y * im.height) * im.width + Math.floor(x * im.width)),
                                4 * (Math.floor(y * im.height) * im.width + Math.floor(x * im.width)) + 3,
                            ),
                        );
                    const colors = { background: rgb(0.1, 0.1), floor: rgb(0.2, 0.68), blocker: rgb(0.6, 0.48) };
                    assert.deepEqual(colors.background, [13, 23, 37]);
                    assert.deepEqual(colors.floor, [45, 64, 85]);
                    assert.deepEqual(colors.blocker, [107, 142, 165]);
                    imgs[label] = im.data;
                    run.frames.push({
                        label,
                        file,
                        sha256: sha(bytes),
                        dimensions: [im.width, im.height],
                        state,
                        opaqueSceneSamples: colors,
                    });
                    return state;
                };
                const cmp = (a, b) => (run.comparisons[a + '__' + b] = delta(imgs[a], imgs[b]));
                const select = (id, v) => page.selectOption('#' + id, v);
                const range = (id, v) => page.locator('#' + id).fill(v);

                const step = () => page.evaluate(() => __volumeDemo.step());
                const steps = async (n) => {
                    for (let i = 0; i < n; i++) await step();
                };
                await page.click('#pause');
                await page.click('#reset');
                await step();
                if (backend === 'webgl2') await emptyFrame('empty-baseline');
                await page.click('#pause');
                if (backend === 'webgpu') {
                    await steps(5);
                    await page.click('#pause');
                    await step();
                    const initial = await frame('initial');
                    assert(initial.native);
                    assert.equal(initial.field.stepCount, 5);
                    assert.equal(
                        initial.field.count,
                        { 'volumetric-smoke': 1000, 'volumetric-fire': 10000, 'volumetric-fog': 50000 }[id],
                    );
                    const overview = key + '-full-page.png',
                        pg = await page.screenshot({ path: path.join(out, overview), fullPage: true });
                    run.overview = { file: overview, sha256: sha(pg) };
                    await page.uncheck('#lighting');
                    await step();
                    const dark = await frame('dark');
                    assert(cmp('initial', 'dark').pixels > 20);
                    assert.equal(dark.field.stepCount, 5);
                    await page.check('#lighting');
                    await select('steps', '64');
                    await step();
                    const rays = await frame('ray64');
                    assert.equal(rays.steps, 64);
                    await page.click('#slice');
                    await step();
                    const atlas = await frame('atlas');
                    assert(atlas.debugging);
                    assert(cmp('ray64', 'atlas').pixels > 100);
                    await page.click('#slice');
                    await page.click('#move');
                    await step();
                    const moved = await frame('moved');
                    assert(moved.shift);
                    assert(cmp('ray64', 'moved').pixels > 100);
                    await page.click('#reset');
                    await step();
                    const zero = await frame('reset-seed');
                    assert.equal(zero.field.stepCount, 0);
                    assert.equal(zero.steps, 32);
                    assert(!zero.shift && !zero.debugging);
                    await page.click('#pause');
                    await steps(5);
                    await page.click('#pause');
                    await step();
                    const replay = await frame('replay');
                    assert.equal(replay.field.stepCount, 5);
                    assert.equal(cmp('initial', 'replay').pixels, 0);
                    const g = replay.field.generation;
                    await select('resolution', '.75');
                    await step();
                    const high = await frame('resolution75');
                    assert(high.field.generation > g);
                    assert(high.field.lowWidth > replay.field.lowWidth);
                    assert.equal(high.field.stepCount, 5);
                    await page.setViewportSize({ width: 430, height: 490 });
                    await page.waitForTimeout(200);
                    await step();
                    const resized = await frame('resize');
                    assert(resized.field.generation > high.field.generation);
                    assert.notDeepEqual(resized.size, high.size);
                    assert.notEqual(resized.field.width, high.field.width);
                    assert.equal(resized.field.stepCount, 5);
                    const released = await page.evaluate(() => __volumeDemo.close());
                    run.released = released;
                    assert.equal(released.nativeDisposed, true);
                    assert.equal(released.fieldBytes, 0);
                    assert(released.callbacksRemoved);
                } else {
                    await steps(75);
                    const initial = await frame('initial');
                    assert(!initial.native);
                    assert.equal(initial.fallback, 'billboard-2d');
                    assert(initial.fallbackDetails.count > 10);
                    assert(!initial.fallbackDetails.opticalDepth && !initial.fallbackDetails.selfShadow);
                    const overview = key + '-full-page.png',
                        pg = await page.screenshot({ path: path.join(out, overview), fullPage: true });
                    run.overview = { file: overview, sha256: sha(pg) };
                    for (const control of ['lighting', 'steps', 'slice', 'resolution'])
                        assert(await page.locator('#' + control).isDisabled());
                    assert.equal(await page.locator('#reset').innerText(), 'Restart emitter');
                    await page.click('#pause');
                    await step();
                    const paused = await frame('pause');
                    assert(paused.fallbackDetails.paused);
                    assert.equal(paused.fallbackDetails.count, initial.fallbackDetails.count);
                    await page.click('#move');
                    await page.click('#pause');
                    await steps(40);
                    const moved = await frame('moved');
                    assert.equal(moved.fallbackDetails.position, 0.6);
                    assert(cmp('initial', 'moved').pixels > 100);
                    await page.click('#pause');
                    await page.click('#reset');
                    await step();
                    const restarted = await emptyFrame('restart');
                    assert.equal(cmp('empty-baseline', 'restart').pixels, 0);
                    assert.equal(restarted.fallbackDetails.count, 0);
                    assert(restarted.fallbackDetails.paused);
                    assert.equal(restarted.fallbackDetails.position, 0);
                    await page.click('#pause');
                    await steps(40);
                    const replay = await frame('resumed');
                    assert(replay.fallbackDetails.count > 10);
                    await page.setViewportSize({ width: 430, height: 490 });
                    await page.waitForTimeout(200);
                    await step();
                    const resized = await frame('resize');
                    assert.notDeepEqual(resized.size, replay.size);
                    const released = await page.evaluate(() => __volumeDemo.close());
                    run.released = released;
                    assert(released.disposed && released.callbacksRemoved);
                }
                assert(run.frames.every((f) => !f.state.error));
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
        report.autoplay = [];
        for (const id of ['volumetric-smoke', 'volumetric-fire', 'volumetric-fog']) {
            for (const backend of ['webgpu', 'webgl2']) {
                const p = await browser.newPage({ viewport: { width: 370, height: 465 }, deviceScaleFactor: 1 }),
                    errors = [],
                    external = [];
                p.on('pageerror', (e) => errors.push(e.message));
                p.on('console', (m) => {
                    if (m.type() === 'error') errors.push(m.text());
                });
                await p.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/')
                        ? r.continue()
                        : (external.push(r.request().url()), r.abort()),
                );
                try {
                    await p.goto(origin + '/examples/' + id + '/index.html?renderer=' + backend);
                    await p.waitForFunction(() => window.__appReady && window.__volumeDemo, undefined, {
                        timeout: 40000,
                    });
                    await p.waitForFunction(
                        () => {
                            const d = __volumeDemo.info;
                            return d.field ? d.field.stepCount >= 5 : d.fallbackDetails.count >= 10;
                        },
                        undefined,
                        { timeout: 40000 },
                    );
                    const before = await p.evaluate(() => __volumeDemo.info);
                    await p.click('#pause');
                    await p.waitForTimeout(150);
                    const after = await p.evaluate(() => __volumeDemo.info);
                    assert(after.paused);
                    assert(after.frames >= before.frames);
                    assert(!after.error);
                    if (after.field) assert(after.field.stepCount >= before.field.stepCount);
                    else assert(after.fallbackDetails.paused);
                    const file = id + '-' + backend + '-autoplay.png',
                        bytes = await p.screenshot({ path: path.join(out, file), fullPage: true });
                    const released = await p.evaluate(() => __volumeDemo.close());
                    assert(released.disposed);
                    assert.deepEqual(errors, []);
                    assert.deepEqual(external, []);
                    report.autoplay.push({
                        id,
                        backend,
                        before,
                        after,
                        released,
                        file,
                        sha256: sha(bytes),
                        errors,
                        external,
                    });
                } finally {
                    await p.close();
                }
            }
        }
        // Capability injection checks dispatch semantics only; real WebGL2 rendering is
        // already covered by the six measured pages.
        const absent = await browser.newPage();
        try {
            await absent.addInitScript(() =>
                Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true }),
            );
            await absent.goto(origin + '/examples/volumetric-smoke/index.html?renderer=webgpu');
            await absent.waitForFunction(() => document.getElementById('status').value.includes('WebGPU unavailable'));
            report.unsupportedExplicit = await absent.locator('#status').textContent();
            assert.match(report.unsupportedExplicit, /WebGPU unavailable/);
            assert.equal(await absent.evaluate(() => typeof window.__volumeDemo), 'undefined');
        } finally {
            await absent.close();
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
