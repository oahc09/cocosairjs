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
const out = path.resolve(process.argv[2] || 'test-results/ex09');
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
    report.sharedLifecycleSha256 = sha(fs.readFileSync(path.join(root, 'examples/shared/asset-lifecycle.js')));
    report.exampleInputs = Object.fromEntries(
        ['physical-material-laboratory'].flatMap((id) =>
            ['index.html', 'example.json', 'style.css', 'src/main.js', 'src/model.js'].map((f) => {
                const key = 'examples/' + id + '/' + f;
                return [key, sha(fs.readFileSync(path.join(root, key)))];
            }),
        ),
    );
    try {
        for (const [id, backend, api] of [
            ['physical-material-laboratory', 'webgl2', '__materialLab'],
            ['physical-material-laboratory', 'webgpu', '__materialLab'],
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
                const overview = key + '-full-page.png',
                    pageBytes = await page.screenshot({ path: path.join(out, overview), fullPage: true });
                run.overview = { file: overview, sha256: sha(pageBytes) };
                assert.equal(initial.materials.length, 9);
                assert(initial.materials[2].defines.USE_AIR_CLEARCOAT);
                assert(initial.materials[3].defines.USE_AIR_ANISOTROPY);
                assert(initial.materials[4].defines.USE_AIR_SHEEN);
                assert(initial.materials[5].defines.USE_AIR_IRIDESCENCE);
                assert(initial.materials[6].defines.USE_AIR_PARALLAX);
                assert(initial.materials[7].defines.USE_AIR_RETROREFLECTION);
                if (backend === 'webgl2') {
                    assert.equal(initial.glass, true);
                    assert(initial.materials[8].defines.USE_AIR_TRANSMISSION);
                } else {
                    assert.equal(initial.glass, false);
                    assert.match(initial.materials[8].name, /dispersion unavailable/);
                }
                await page.uncheck('#point');
                await frame('no-point');
                assert(cmp('initial', 'no-point').pixels > 50);
                await page.uncheck('#direct');
                await frame('env-only');
                assert(cmp('initial', 'env-only').pixels > 100);
                await page.check('#direct');
                await page.check('#point');
                await page.uncheck('#env');
                await frame('direct-only');
                assert(cmp('initial', 'direct-only').pixels > 100);
                await page.check('#env');
                await range('angle', '50');
                await frame('angle');
                assert(cmp('initial', 'angle').pixels > 100);
                await range('angle', '-30');
                await select('sample', '0');
                await range('rough', '0.15');
                await frame('roughness');
                assert(cmp('initial', 'roughness').pixels > 100);
                await range('metal', '0');
                await frame('metallic');
                assert(cmp('roughness', 'metallic').pixels > 100);
                await page.click('#reset');
                await frame('baseline');
                assert.equal(cmp('initial', 'baseline').pixels, 0);
                for (let i = 2; i <= 8; i++) {
                    if (i === 8 && !initial.glass) continue;
                    await select('sample', String(i));
                    await range('strength', '0');
                    const x = await frame('off-' + i);
                    const baseline = initial.materials[i].params,
                        changed = x.materials[i].params;
                    assert.notDeepEqual(baseline, changed);
                    assert(cmp('initial', 'off-' + i).pixels > 50, 'extension did not visibly change: ' + i);
                    await page.click('#reset');
                }
                await page.click('#reset');
                await frame('reset');
                assert.equal(cmp('initial', 'reset').pixels, 0, 'deterministic reset');
                // Deliberately edit a nondefault state before the real Gallery-compatible lifecycle contract.
                await select('sample', '3');
                await range('rough', '0.45');
                await range('strength', '0.6');
                const liveBefore = await frame('lifecycle-before');
                const beforeLifecycle = await page.evaluate(() => ({
                    hold: window.__lifecycleHold(),
                    ...window.__materialLab.lifecycleInfo(),
                }));
                assert(beforeLifecycle.hold > 25);
                assert.equal(beforeLifecycle.hold, beforeLifecycle.live);
                assert(beforeLifecycle.active);
                const lifecycle = await page.evaluate(() => window.__lifecycle());
                run.lifecycle = { before: beforeLifecycle, report: lifecycle };
                assert.equal(lifecycle.schemaVersion, 'example-asset-lifecycle/1');
                assert.equal(lifecycle.held, beforeLifecycle.hold);
                assert(lifecycle.released && lifecycle.reloaded);
                assert.deepEqual(lifecycle.leaked, []);
                assert.deepEqual(lifecycle.errors, []);
                for (const phase of ['release', 'reacquire']) {
                    const proof = lifecycle.settlement[phase];
                    assert(proof.completed && proof.cycles === 2 && proof.frames[1] > proof.frames[0]);
                    assert.equal(proof.source, 'director-update-then-draw');
                }
                const afterLifecycle = await page.evaluate(() => ({
                    hold: window.__lifecycleHold(),
                    ...window.__materialLab.lifecycleInfo(),
                }));
                run.lifecycle.after = afterLifecycle;
                assert(afterLifecycle.active && afterLifecycle.generation === beforeLifecycle.generation + 1);
                assert.equal(afterLifecycle.hold, beforeLifecycle.hold);
                const retired = afterLifecycle.retirement;
                assert(retired.captureDetached && retired.environmentDetached && retired.rootInactive);
                assert.equal(retired.released, retired.count);
                assert.deepEqual(retired.identityOverlap, []);
                assert.deepEqual(retired.staleCache, []);
                assert.equal(retired.retainedOldReferences, 0);
                const reloaded = await frame('lifecycle-reloaded');
                assert.deepEqual(reloaded.materials, liveBefore.materials);
                assert.equal(cmp('lifecycle-before', 'lifecycle-reloaded').pixels, 0);
                const again = await page.evaluate(() => window.__lifecycle());
                assert.deepEqual(again, lifecycle);
                await page.click('#reset');
                await frame('post-lifecycle-reset');
                assert.equal(cmp('initial', 'post-lifecycle-reset').pixels, 0);
                await page.setViewportSize({ width: 550, height: 500 });
                await page.waitForTimeout(300);
                await frame('resize');
                assert.notDeepEqual(run.frames.at(-1).dimensions, run.frames[0].dimensions);
                assert.equal(await page.evaluate((k) => window[k].dispose(), api), true);
                assert.equal(await page.evaluate(() => window.__lifecycleHold()), 0);
                const terminal = await page.evaluate(() => window.__materialLab.lifecycleInfo());
                run.lifecycle.terminal = terminal;
                assert.equal(terminal.retirement.retainedOldReferences, 0);
                assert.equal(terminal.live, 0);
                assert.equal(terminal.retirement.released, terminal.retirement.count);
                assert(run.frames.every((f) => f.state.error === 0));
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
