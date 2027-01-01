const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright'),
    { PNG } = require('pngjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    out = process.env.AIR_SCREENSHOTS,
    id = 'shader-loading-laboratory';
const sha = (p) => crypto.createHash('sha256').update(p).digest('hex');
async function main() {
    const bundle = path.join(sdk, 'cocosair.module.js'),
        binding = JSON.parse(fs.readFileSync(bundle + '.sources.json'));
    const source = require('../../tools/build/source-binding.cjs').verifySourceBinding(
        process.env.AIR_SOURCE_ROOT || root,
        bundle,
    );
    assert(source.matches, JSON.stringify(source));
    for (const e of binding.sources) assert.equal(sha(fs.readFileSync(path.join(root, e.path))), e.sha256, e.path);
    if (out) fs.mkdirSync(out, { recursive: true });
    const assetRequests = [];
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://localhost'),
            p = u.pathname;
        let base, f;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        if (p.startsWith('/build/')) {
            base = sdk;
            f = path.resolve(base, p.slice(7));
        } else if (p === '/examples/shared/asset-lifecycle.js') {
            base = path.join(root, 'examples/shared');
            f = path.join(base, 'asset-lifecycle.js');
        } else if (p.startsWith('/examples/' + id + '/')) {
            base = path.join(root, 'examples', id);
            f = path.resolve(base, p.slice(id.length + 11) || 'index.html');
        }
        if (!f || !f.startsWith(base + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile())
            return res.writeHead(404).end();
        res.setHeader(
            'content-type',
            f.endsWith('.html')
                ? 'text/html'
                : f.endsWith('.png')
                  ? 'image/png'
                  : f.endsWith('.json')
                    ? 'application/json'
                    : f.endsWith('.wasm')
                      ? 'application/wasm'
                      : 'text/javascript',
        );
        res.setHeader('cache-control', 'no-store');
        if (f.endsWith('probe.png') || f.endsWith('particles.json')) {
            const mode = u.searchParams.get('mode'),
                delay = mode === 'slow' || mode === 'timeout' ? 750 : 0;
            assetRequests.push({ mode, delay });
            return setTimeout(() => fs.createReadStream(f).pipe(res), delay);
        }
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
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
        const origin = 'http://127.0.0.1:' + server.address().port,
            rows = [];
        const cases = [
            ['webgl2', 'cold', 20],
            ['webgl2', 'cold', 100],
            ['webgl2', 'cold', 200],
            ['webgl2', 'slow', 20],
            ['webgl2', 'timeout', 20],
            ['webgl2', 'fault', 20],
            ['webgpu', 'cold'],
            ['webgpu', 'slow'],
            ['webgpu', 'timeout'],
            ['webgpu', 'fault'],
        ];
        for (const [backend, mode, n] of cases.filter(
            (x) => !process.env.AIR_EX01_BACKEND || x[0] === process.env.AIR_EX01_BACKEND,
        )) {
            const page = await browser.newPage({ viewport: { width: 920, height: 900 }, deviceScaleFactor: 1 }),
                errors = [];
            const name = [backend, mode, n].filter(Boolean).join('-'),
                row = { backend, mode, n, errors, name };
            try {
                page.on('pageerror', (e) => {
                    errors.push(e.message);
                    console.error('PAGE', name, e.message);
                });
                page.on('console', (m) => {
                    if (m.type() === 'error') console.error(name, m.text().slice(0, 500));
                });
                await page.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/') || r.request().url().startsWith('data:')
                        ? r.continue()
                        : r.abort(),
                );
                await page.goto(origin + '/examples/' + id + '/index.html?backend=' + backend + '&manual=1');
                await page.waitForFunction(() => !!window.lab, undefined, { timeout: 30000 });
                await page.locator('#mode').selectOption(mode);
                if (n) await page.locator('#variants').selectOption(String(n));
                const before = assetRequests.length;
                await page.locator('#start').click();
                if (mode === 'slow') {
                    await page.locator('#cancel').click();
                    if (backend === 'webgpu') {
                        await page.waitForFunction(() => window.lab.state().a?.state === 'cancelled');
                        row.pending = await page.evaluate(() => window.lab.state());
                    }
                    await page.locator('#release').click();
                }
                await page.waitForFunction(() => !!window.lab.snapshot() && !window.lab.state().busy, undefined, {
                    timeout: 90000,
                });
                row.result = await page.evaluate(() => window.lab.snapshot());
                row.requests = assetRequests.slice(before);
                if (row.result.status === 'SUBMITTED') {
                    const selector = backend === 'webgl2' ? '#stage' : '#preview';
                    const locker = page.locator(selector),
                        frame = await locker.screenshot();
                    const png = PNG.sync.read(frame);
                    row.compositor = { width: png.width, height: png.height, hash: sha(frame) };
                    if (backend === 'webgl2') {
                        const { width, height, pixels } = row.result.first;
                        row.compositor.tiles = pixels.map((p) => {
                            const x = Math.floor(((p.x + 0.5) * png.width) / width),
                                y = Math.floor(((height - p.y - 0.5) * png.height) / height);
                            const rgba = Array.from(
                                png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4),
                            );
                            return { i: p.i, rgba, match: rgba.every((v, j) => Math.abs(v - p.rgba[j]) <= 3) };
                        });
                        row.compositor.allMatch = row.compositor.tiles.every((p) => p.match);
                        row.compositor.frameAfter = await page.evaluate(() => window.lab.state().frameOrdinal);
                    } else {
                        let bright = 0;
                        for (let i = 0; i < png.data.length; i += 4) if (png.data[i + 2] > 30) bright++;
                        row.compositor.bright = bright;
                        row.compositor.samples = row.result.first.samples.map((p) => {
                            const x = Math.floor(((p.x + 0.5) * png.width) / row.result.first.width),
                                y = Math.floor(((p.y + 0.5) * png.height) / row.result.first.height);
                            const rgba = Array.from(
                                png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4),
                            );
                            return { x: p.x, y: p.y, rgba, match: rgba.every((v, j) => Math.abs(v - p.rgba[j]) <= 3) };
                        });
                        row.compositor.allMatch = row.compositor.samples.every((p) => p.match);
                    }
                    if (out) fs.writeFileSync(path.join(out, name + '-frame.png'), frame);
                    if (mode === 'cold' && (!n || n === 20)) {
                        const held = await page.evaluate(() => window.__lifecycleHold());
                        assert(held > 0, 'actual recipe owns resources');
                        await page.locator('#lifecycle').click();
                        row.lifecycle = await page.evaluate(() => window.__lifecycle());
                        const l = row.lifecycle;
                        assert.equal(l.schemaVersion, 'example-asset-lifecycle/1');
                        assert.equal(l.held, held);
                        assert.equal(l.runs, 1);
                        assert(l.released && l.reloaded, JSON.stringify(l));
                        assert.deepEqual(l.errors, []);
                        assert.deepEqual(l.leaked, []);
                        assert(l.observations.released.every((x) => x.released));
                        assert(l.observations.reacquired.every((x) => x.valid && !x.released));
                        for (const phase of ['release', 'reacquire']) {
                            const p = l.settlement[phase];
                            assert.equal(p.source, 'director-update-then-draw');
                            assert.equal(p.cycles, 2);
                            assert(p.completed && p.frames[1] > p.frames[0] && p.elapsedMs < 8000);
                        }
                        assert(l.settlement.reacquire.frames[0] > l.settlement.release.frames[1]);
                        assert.equal(await page.evaluate(() => window.__lifecycleHold()), held);
                        row.lifecycleFrame = await page.evaluate(() => window.lab.lifecycleFrame);
                        assert.equal(
                            row.lifecycleFrame.hash,
                            backend === 'webgl2' ? row.result.first.nativeHash : row.result.first.hash,
                        );
                        const post = await locker.screenshot();
                        assert.deepEqual(PNG.sync.read(post).data, png.data, 'lifecycle actual composited output');
                        if (out) {
                            fs.writeFileSync(path.join(out, name + '-lifecycle-frame.png'), post);
                            await page.screenshot({ path: path.join(out, name + '-lifecycle.png'), fullPage: true });
                        }
                    }
                }
                if (out) await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
                await page.locator('#close').click();
                await page.waitForFunction(() => !!window.lab.closed, undefined, { timeout: 30000 });
                row.closed = await page.evaluate(() => window.lab.closed);
                if (mode === 'cold' && (!n || n === 20)) {
                    await Promise.all([page.waitForNavigation(), page.locator('#reset').click()]);
                    await page.waitForFunction(() => !!window.lab);
                    await page.locator('#start').click();
                    await page.waitForFunction(() => !!window.lab.snapshot() && !window.lab.state().busy, undefined, {
                        timeout: 90000,
                    });
                    row.reset = await page.evaluate(() => window.lab.snapshot());
                    if (out) await page.screenshot({ path: path.join(out, name + '-reset.png'), fullPage: true });
                    await page.locator('#close').click();
                    await page.waitForFunction(() => !!window.lab.closed);
                    row.resetClosed = await page.evaluate(() => window.lab.closed);
                }
                console.log(
                    name,
                    JSON.stringify({
                        status: row.result.status,
                        first: row.result.first && {
                            programCount: row.result.first.programCount,
                            drawCount: row.result.first.drawCount,
                            bright: row.result.first.bright,
                            linked: row.result.first.linked,
                            frameOrdinal: row.result.first.frameOrdinal,
                        },
                        allTiles: row.result.allTiles,
                        compositor: row.compositor && {
                            allMatch: row.compositor.allMatch,
                            bright: row.compositor.bright,
                        },
                        assetStates: row.result.assetStates,
                        shared: row.result.shared,
                        nativeFailure: row.result.nativeFailure,
                        nativeShaderFailure: row.result.nativeShaderFailure,
                        error: row.result.error,
                        requests: row.requests,
                        closed: row.closed,
                    }),
                );
                rows.push(row);
            } finally {
                await page.close();
            }
        }
        // The Gallery's normal entry point owns a real initial cold recipe,
        // rather than requiring the validator to fabricate a click before hold().
        let autoplay;
        if (!process.env.AIR_EX01_BACKEND || process.env.AIR_EX01_BACKEND === 'webgl2') {
            const page = await browser.newPage({ viewport: { width: 920, height: 900 }, deviceScaleFactor: 1 });
            try {
                await page.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/') || r.request().url().startsWith('data:')
                        ? r.continue()
                        : r.abort(),
                );
                await page.goto(origin + '/examples/' + id + '/index.html');
                await page.waitForFunction(
                    () => window.lab?.snapshot()?.status === 'SUBMITTED' && window.__lifecycleHold?.() > 0,
                    null,
                    { timeout: 90000 },
                );
                autoplay = await page.evaluate(() => ({
                    held: window.__lifecycleHold(),
                    status: window.lab.snapshot().status,
                    n: window.lab.snapshot().n,
                    nativeHash: window.lab.snapshot().first.nativeHash,
                }));
                assert.equal(autoplay.n, 20);
                assert.equal(
                    autoplay.nativeHash,
                    rows.find((x) => x.backend === 'webgl2' && x.mode === 'cold' && x.n === 20).result.first.nativeHash,
                );
                const l = await page.evaluate(() => window.__lifecycle());
                assert(l.released && l.reloaded && !l.errors.length);
                autoplay.lifecycle = l;
                if (out)
                    await page.screenshot({ path: path.join(out, 'webgl2-autoplay-lifecycle.png'), fullPage: true });
                await page.locator('#close').click();
                await page.waitForFunction(() => !!window.lab.closed);
                autoplay.closed = await page.evaluate(() => window.lab.closed);
                assert.equal(autoplay.closed.final.status, 'released');
            } finally {
                await page.close();
            }
        }
        const report = {
            sourceCount: source.compared,
            sdkSha256: binding.bundleSha256,
            chromium: browser.version(),
            scope: 'software GPU WebGL2 and WebGPU',
            rows,
            autoplay,
        };
        if (out) fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
        for (const row of rows) {
            const r = row.result;
            assert.deepEqual(row.errors, [], row.name);
            assert.equal(row.closed.final.status, 'released');
            assert.equal(row.closed.final.pending.length, 0);
            assert.equal(row.closed.final.failures.length, 0);
            if (row.backend === 'webgl2') {
                assert.equal(row.requests.length, 1, row.name + ' actual network requests');
                assert.equal(row.closed.bank.size, 0);
                assert.equal(row.closed.bank.inFlight, 0);
                assert(!row.closed.sceneValid);
                assert(row.closed.resources.every((v) => !v));
                if (row.mode === 'timeout') {
                    assert.equal(r.status, 'TIMED_OUT');
                    assert.equal(r.frames, 0);
                    assert.equal(r.bank.inFlight, 0);
                } else if (row.mode === 'fault') {
                    assert.equal(r.status, 'FAILED');
                    assert(r.nativeShaderFailure);
                    assert.equal(r.frames, 0);
                } else {
                    assert.equal(r.status, 'SUBMITTED', row.name);
                    assert(r.allTiles);
                    assert.equal(r.first.programCount, row.n);
                    assert.equal(r.first.frameOrdinal, 1);
                    assert(r.first.linked);
                    assert.equal(r.first.error, 0);
                    assert(row.compositor.allMatch);
                    assert.equal(r.cache.afterDraw.linkCount, row.n);
                    assert.equal(r.cache.afterDraw.compileCount, 2 * row.n);
                    assert.equal(r.first.drawCount, row.n + 1);
                    if (row.reset) {
                        assert.equal(row.reset.status, 'SUBMITTED');
                        assert.equal(row.reset.first.nativeHash, r.first.nativeHash);
                        assert.equal(row.resetClosed.final.status, 'released');
                    }
                    assert.equal(row.compositor.frameAfter, 1);
                    assert.equal(r.flight, 1);
                    assert.equal(r.cache.preDuplicate.linkCount, r.cache.afterDuplicate.linkCount);
                    assert.equal(r.cache.preDuplicate.compileCount, r.cache.afterDuplicate.compileCount);
                    if (row.mode === 'slow') {
                        assert.deepEqual(r.assetStates, ['failed', 'ready']);
                        assert.equal(r.bank.refs, 1);
                        assert.equal(row.requests[0].delay, 750);
                    } else {
                        assert(r.shared);
                        assert.deepEqual(r.assetStates, ['ready', 'ready']);
                        assert.equal(r.bank.refs, 2);
                    }
                }
            } else {
                assert(row.closed.fields.every(Boolean));
                assert.equal(row.requests.length, 1);
                assert.equal(row.closed.bank.size, 0);
                assert.equal(row.closed.bank.inFlight, 0);
                if (row.mode === 'timeout') {
                    assert.equal(r.status, 'TIMED_OUT');
                    assert.equal(r.after.buffers, 0);
                    assert.equal(r.a.state, 'cancelled');
                    assert.equal(r.b.state, 'cancelled');
                    assert.equal(r.a.notifications, 1);
                    assert.equal(r.b.notifications, 1);
                } else {
                    assert.equal(r.status, 'SUBMITTED', row.name);
                    assert(r.first.bright > 0);
                    assert.equal(r.first.stepCount, 0);
                    assert(row.compositor.bright > 0);
                    assert(row.compositor.samples.length > 24);
                    assert(row.compositor.allMatch);
                    if (row.reset) {
                        assert.equal(row.reset.status, 'SUBMITTED');
                        assert.equal(row.reset.first.hash, r.first.hash);
                        assert.equal(row.resetClosed.final.status, 'released');
                    }
                    if (row.pending) {
                        assert.equal(row.pending.a.state, 'cancelled');
                        assert.equal(row.pending.b.state, 'pending');
                        assert.equal(row.pending.a.notifications, 1);
                        assert.equal(row.pending.b.notifications, 0);
                        assert.equal(row.pending.counts.buffers, 0);
                        assert.equal(row.pending.counts.actualCompute, 0);
                        assert.equal(row.pending.counts.actualRender, 0);
                    }
                    assert.equal(r.startedCounts.compute, 3);
                    assert.equal(r.startedCounts.render, 2);
                    assert(r.nativeFailure);
                    assert.equal(r.retry.state, 'ready');
                    if (row.mode === 'fault') {
                        assert.equal(r.a.state, 'failed');
                        assert.equal(r.b.state, 'failed');
                    } else {
                        assert.equal(r.b.state, 'ready');
                        assert.equal(r.a.state, row.mode === 'slow' ? 'cancelled' : 'ready');
                        assert.equal(r.a.notifications, 1);
                        assert.equal(r.b.notifications, 1);
                        assert.equal(r.cached.state, 'ready');
                        for (const k of ['compute', 'render']) assert.equal(r.cacheBefore[k], r.cacheAfter[k]);
                        assert.equal(r.changedAfter.compute, r.cacheAfter.compute);
                        assert.equal(r.changedAfter.render - r.cacheAfter.render, 2);
                        assert.equal(r.failed.state, 'failed');
                        assert.equal(r.retryCounts.render - r.changedAfter.render, 4);
                    }
                }
            }
        }
        console.log('PASS ' + rows.length + ' EX01 user-facing native shader/pipeline modes');
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
