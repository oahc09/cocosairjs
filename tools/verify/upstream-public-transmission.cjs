const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { prepareCustomPipelineWorkspace, relative: customAssets } = require('./upstream-custom-pipeline-workspace.cjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    out = process.env.AIR_SCREENSHOTS,
    id = 'shared-transmission-studio';
async function main() {
    const bundle = path.join(sdk, 'cocosair.module.js'),
        source = require('../build/source-binding.cjs').verifySourceBinding(
            process.env.AIR_SOURCE_ROOT || root,
            bundle,
        );
    assert(source.matches, JSON.stringify(source));
    const binding = JSON.parse(fs.readFileSync(bundle + '.sources.json'));
    for (const e of binding.sources)
        assert.equal(
            crypto
                .createHash('sha256')
                .update(fs.readFileSync(path.join(root, e.path)))
                .digest('hex'),
            e.sha256,
            e.path,
        );
    const stage = prepareCustomPipelineWorkspace(root, id);
    if (out) fs.mkdirSync(out, { recursive: true });
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        let base, f;
        if (p.startsWith('/build/')) {
            base = sdk;
            f = path.resolve(base, p.slice(7));
        } else if (p.startsWith('/examples/' + id + '/')) {
            base = path.join(stage.serveRoot, 'examples', id);
            f = path.resolve(base, p.slice(id.length + 11) || 'index.html');
        } else if (p === '/examples/shared/asset-lifecycle.js') {
            base = path.join(stage.serveRoot, 'examples/shared');
            f = path.join(base, 'asset-lifecycle.js');
        } else if (
            ['/' + customAssets + '/custom-effects.json', '/' + customAssets + '/custom-layout.bin'].includes(p)
        ) {
            base = path.join(stage.serveRoot, customAssets);
            f = path.join(base, path.basename(p));
        }
        if (!f || !f.startsWith(base + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile())
            return res.writeHead(404).end();
        res.setHeader(
            'content-type',
            f.endsWith('.html')
                ? 'text/html'
                : f.endsWith('.json')
                  ? 'application/json'
                  : /\.(m?js)$/.test(f)
                    ? 'text/javascript'
                    : 'application/octet-stream',
        );
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
            args:
                process.env.SOFTWARE_GPU === '1'
                    ? [
                          '--no-sandbox',
                          '--use-angle=swiftshader',
                          '--enable-unsafe-swiftshader',
                          '--ignore-gpu-blocklist',
                      ]
                    : [],
        });
        const origin = 'http://127.0.0.1:' + server.address().port,
            rows = [];
        for (const pipeline of ['legacy', 'custom']) {
            const page = await browser.newPage({ viewport: { width: 920, height: 1060 }, deviceScaleFactor: 1 }),
                errors = [];
            try {
                page.on('pageerror', (e) => {
                    console.error(pipeline, e.message);
                    errors.push(e.message);
                });
                page.on('console', (m) => {
                    if (m.type() === 'error') console.error(pipeline, m.text().slice(0, 500));
                });
                await page.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/') || r.request().url().startsWith('data:')
                        ? r.continue()
                        : r.abort(),
                );
                await page.goto(origin + '/examples/' + id + '/index.html?pipeline=' + pipeline);
                await page.waitForFunction(() => !!window.studio?.snapshot?.() || !!window.studioError, null, {
                    timeout: 90000,
                });
                const receipts = {};
                async function snap(name) {
                    const row = await page.evaluate(async () => {
                        await window.studio.settled();
                        return window.studio.snapshot();
                    });
                    receipts[name] = row;
                    console.log(
                        pipeline,
                        name,
                        JSON.stringify({
                            count: row.count,
                            cameras: row.captureCameras,
                            drawCalls: row.drawCalls,
                            difference: [row.a.different, row.b.different],
                            a: row.a.captureColors,
                            b: row.b.captureColors,
                            mainA: row.a.mainColors,
                            shared: row.authoredShared,
                            distinct: row.distinctLive,
                            mixed: row.mixedSlots,
                            restored: row.materialBindings.every((x) => x.external),
                            retired: row.retired.every(Boolean),
                        }),
                    );
                    if (out) {
                        await page.screenshot({ path: path.join(out, pipeline + '-' + name + '.png'), fullPage: true });
                    }
                    return row;
                }
                const initial = await snap('dual-10');
                await page.locator('#capture-b').uncheck();
                await snap('single-A');
                await page.locator('#capture-b').check();
                await page.locator('#capture-a').uncheck();
                await snap('single-B');
                await page.locator('#capture-a').check();
                await snap('dual-restored');
                await page.locator('#duplicate').click();
                await snap('duplicate');
                await page.locator('#resize').click();
                await snap('resize');
                await page.locator('#rebind').click();
                await snap('rebind');
                await page.locator('#rebind').click();
                await snap('rebind-return');
                await page.locator('#optics').selectOption('refract');
                await snap('optics');
                await page.locator('#count').selectOption('100');
                await snap('dual-100');
                await page.locator('#capture-a').uncheck();
                await snap('single-B-100');
                await page.locator('#capture-b').uncheck();
                await snap('off-100');
                await page.locator('#reset').click();
                await snap('reset');
                const held = await page.evaluate(() => window.__lifecycleHold());
                assert(held >= 25);
                await page.locator('#lifecycle').click();
                const lifecycle = await page.evaluate(() => window.__lifecycle());
                assert.equal(lifecycle.schemaVersion, 'example-asset-lifecycle/1');
                assert.equal(lifecycle.held, held);
                assert.equal(lifecycle.runs, 1);
                assert(lifecycle.released && lifecycle.reloaded, JSON.stringify(lifecycle));
                assert.deepEqual(lifecycle.leaked, []);
                assert.deepEqual(lifecycle.errors, []);
                assert(lifecycle.observations.released.every((x) => x.released));
                assert(lifecycle.observations.reacquired.every((x) => x.valid && !x.released));
                for (const phase of ['release', 'reacquire']) {
                    const p = lifecycle.settlement[phase];
                    assert.equal(p.source, 'director-update-then-draw');
                    assert.equal(p.cycles, 2);
                    assert(p.completed && p.frames[1] > p.frames[0] && p.elapsedMs < 8000);
                }
                assert(lifecycle.settlement.reacquire.frames[0] > lifecycle.settlement.release.frames[1]);
                assert.equal(await page.evaluate(() => window.__lifecycleHold()), held);
                await snap('lifecycle-reloaded');
                await page.locator('#close').click();
                await page.waitForFunction(() => !!window.studio.closed);
                const closed = await page.evaluate(() => window.studio.closed);
                rows.push({ pipeline, receipts, lifecycle, closed, errors });
            } finally {
                await page.close();
            }
        }
        const page = await browser.newPage();
        await page.goto(origin + '/examples/' + id + '/index.html?backend=webgpu');
        await page.waitForFunction(() => window.studio?.unsupported === true);
        const unsupported = await page.evaluate(() => window.studio);
        await page.close();
        const report = {
            sourceCount: source.compared,
            workspace: stage.receipt,
            sdkSha256: binding.bundleSha256,
            chromium: browser.version(),
            softwareGPU: process.env.SOFTWARE_GPU === '1',
            rows,
            unsupported,
        };
        if (out) fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
        for (const { pipeline, receipts: r, closed, errors } of rows) {
            assert.deepEqual(errors, [], pipeline);
            for (const k of [
                'dual-10',
                'dual-restored',
                'duplicate',
                'resize',
                'rebind',
                'rebind-return',
                'optics',
                'dual-100',
                'reset',
            ]) {
                assert.equal(r[k].captureCameras, 2, pipeline + ' ' + k);
                assert.equal(r[k].sceneMainCameras, 2);
                assert(r[k].uniqueTargets);
                assert(r[k].a.different > 100 && r[k].b.different > 100);
                assert(r[k].authoredShared && r[k].untouchedTemplate);
                assert.notEqual(r[k].a.captureHash, r[k].b.captureHash);
                assert.notEqual(r[k].a.mainHash, r[k].b.mainHash);
                assert.equal(r[k].mixedLayer, r[k].sourceLayer);
                assert.equal(r[k].distinctLive, r[k].count);
                assert.equal(r[k].mixedSlots, 5);
                assert(
                    r[k].materialBindings.every((m) => {
                        const v = m.a ? r[k].a : m.b ? r[k].b : null;
                        return v && m.info[0] === v.captureExtent[0] && m.info[1] === v.captureExtent[1];
                    }),
                );
                assert(r[k].drawCalls > r[k].count);
                for (const v of [r[k].a, r[k].b]) {
                    assert(v.captureColors.green > 10);
                    assert(v.captureColors.yellow > 10);
                    assert.equal(v.captureColors.red, 0);
                    assert.equal(v.captureColors.magenta, 0);
                    assert(v.mainColors.magenta > 10);
                }
            }
            for (const k of ['single-A', 'single-B', 'single-B-100']) assert.equal(r[k].captureCameras, 1);
            for (const k of ['dual-restored', 'duplicate', 'reset', 'lifecycle-reloaded'])
                for (const v of ['a', 'b'])
                    for (const h of ['mainHash', 'captureHash'])
                        assert.equal(r[k][v][h], r['dual-10'][v][h], pipeline + ' exact ' + k + ' ' + v + ' ' + h);
            assert.equal(r['single-A'].a.mainHash, r['dual-10'].a.mainHash);
            assert.equal(r['single-B'].b.mainHash, r['dual-10'].b.mainHash);
            assert.equal(r['single-B-100'].b.mainHash, r['dual-100'].b.mainHash);
            assert(r.duplicate.duplicate?.includes('main camera'));
            assert.deepEqual(r.resize.b.captureExtent, [336, 216]);
            assert.equal(r.resize.a.mainHash, r['dual-10'].a.mainHash);
            assert.equal(r.rebind.aCamera, 'Spare jade camera');
            assert.notEqual(r.rebind.a.mainHash, r.resize.a.mainHash);
            assert.equal(r['rebind-return'].a.mainHash, r.resize.a.mainHash);
            assert.equal(r.rebind.b.mainHash, r.resize.b.mainHash);
            assert.notEqual(r.optics.a.mainHash, r['rebind-return'].a.mainHash);
            assert.equal(r.optics.a.captureHash, r['rebind-return'].a.captureHash);
            assert.equal(r['dual-100'].count, 100);
            assert.equal(r['off-100'].captureCameras, 0);
            assert(
                r['off-100'].materialBindings.every(
                    (m) =>
                        m.external &&
                        m.info.every((i) => i === 1) &&
                        JSON.stringify(m.optics) === JSON.stringify([0, 0.8, 1.2, 1.4]),
                ),
            );
            assert.equal(r['off-100'].cachedDisabledTargets, 2);
            assert.equal(r['off-100'].a.visibility, r['dual-10'].a.visibility);
            assert.equal(r['off-100'].b.visibility, r['dual-10'].b.visibility);
            assert.equal(r['off-100'].a.captureExtent, null);
            assert.equal(r['off-100'].b.captureExtent, null);
            assert(r['off-100'].retired.every(Boolean));
            assert(closed.restoration && closed.retired && closed.retiredCount === 6 && !closed.remainingSceneValid);
        }
        console.log('PASS: native Legacy and Custom EX10 studio; explicit deferred WebGPU unsupported');
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
