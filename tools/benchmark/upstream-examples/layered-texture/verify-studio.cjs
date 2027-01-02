// Run from repo root. AIR_SOURCE_ROOT may identify the original compilation workspace;
// verify every bound source against this checkout as well before launching the demo.
const fs = require('node:fs'),
    path = require('node:path'),
    crypto = require('node:crypto'),
    http = require('node:http'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
const root = path.resolve(__dirname, '../../../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
    bundle = path.join(sdk, 'cocosair.module.js'),
    hash = (x) => crypto.createHash('sha256').update(x).digest('hex');
async function main() {
    const sourceBinding = require(path.join(root, 'tools/build/source-binding.cjs')).verifySourceBinding(
        process.env.AIR_SOURCE_ROOT || root,
        bundle,
    );
    assert.equal(sourceBinding.matches, true, JSON.stringify(sourceBinding));
    const receipt = JSON.parse(fs.readFileSync(bundle + '.sources.json'));
    for (const source of receipt.sources)
        assert.equal(hash(fs.readFileSync(path.join(root, source.path))), source.sha256, source.path);
    const out = process.env.AIR_SCREENSHOTS;
    if (out) fs.mkdirSync(out, { recursive: true });
    const server = http.createServer((req, res) => {
        let p = new URL(req.url, 'http://localhost').pathname;
        const base = p.startsWith('/build/') ? sdk : root;
        if (base === sdk) p = p.slice(6);
        const f = path.resolve(base, '.' + p);
        if (!f.startsWith(base + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile())
            return res.writeHead(404).end();
        res.setHeader(
            'content-type',
            /\.html$/.test(f)
                ? 'text/html'
                : /\.wasm$/.test(f)
                  ? 'application/wasm'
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
                          '--use-angle=swiftshader',
                          '--enable-unsafe-swiftshader',
                          '--ignore-gpu-blocklist',
                          '--use-webgpu-adapter=swiftshader',
                          '--use-vulkan=swiftshader',
                          '--enable-features=Vulkan',
                          '--disable-vulkan-surface',
                          '--enable-unsafe-webgpu',
                      ]
                    : [],
        });
        const rows = [];
        for (const renderer of ['webgl2', 'webgpu']) {
            const errors = [],
                origin = 'http://127.0.0.1:' + server.address().port,
                page = await browser.newPage({ viewport: { width: 900, height: 720 } });
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? r.continue()
                    : r.abort(),
            );
            page.on('pageerror', (e) => errors.push(e.message));
            try {
                await page.goto(
                    origin + '/tools/benchmark/upstream-examples/layered-texture/studio.html?renderer=' + renderer,
                );
                const get = async () => {
                    await page.waitForFunction(() => window.studioResult || window.studioError, null, {
                        timeout: 45000,
                    });
                    const r = await page.evaluate(() => ({ r: window.studioResult, e: window.studioError }));
                    assert(!r.e, r.e);
                    return r.r;
                };
                const clear = () => page.evaluate(() => delete window.studioResult);
                const click = async (id) => {
                    await clear();
                    await page.click('#' + id);
                    return get();
                };
                const select = async (id, val) => {
                    await clear();
                    await page.selectOption('#' + id, val);
                    return get();
                };
                const initial = await get();
                assert.equal(initial.verified, 20480);
                const rowsForShape = [];
                for (const shape of ['array', 'volume']) {
                    const first = shape === 'array' ? initial : await select('kind', shape);
                    for (const mip of ['0', '1']) {
                        const m = Number(mip);
                        const before =
                            (await page.locator('#mip').inputValue()) === mip ? await get() : await select('mip', mip);
                        const after = await click('edit');
                        for (let i = 0; i < 2; i++) {
                            const changed = after.hashes[i].map((v, z) => v !== before.hashes[i][z]);
                            assert.deepEqual(
                                changed,
                                i !== m
                                    ? changed.map(() => false)
                                    : changed.length === 2
                                      ? [true, true]
                                      : [false, true, true, false],
                            );
                        }
                        rowsForShape.push({ shape, mip: m, verified: after.verified, changed: 2 });
                    }
                    if (out)
                        await page.screenshot({
                            path: path.join(out, renderer + '-' + shape + '.png'),
                            fullPage: true,
                        });
                    const reset = await click('reset');
                    assert.deepEqual(reset.hashes, first.hashes);
                }
                const handoff = await click('handoff');
                assert.equal(handoff.retired, 100);
                assert.equal(handoff.baseline, handoff.bytesAfter);
                const formats = await click('formats');
                assert.equal(formats.ktx2.mode, 'native');
                assert(['native', 'unsupported'].includes(formats.astc.mode));
                await page.evaluate(() => window.textureStudio.close());
                await page.click('#materials');
                await page.waitForFunction(() => window.materialReceipt || window.materialError, null, {
                    timeout: 30000,
                });
                const A = await page.evaluate(() => window.materialReceipt);
                assert.equal(A.phase, 'A');
                assert.equal(A.state.leases, 2);
                async function plate(id) {
                    const stage = page.locator('#host canvas'),
                        r = await stage.boundingBox(),
                        data = await page.screenshot({
                            clip: {
                                x: Math.round(r.x),
                                y: Math.round(r.y),
                                width: Math.round(r.width),
                                height: Math.round(r.height),
                            },
                            ...(out ? { path: path.join(out, renderer + '-material-' + id + '.png') } : {}),
                        });
                    const p = require('pngjs').PNG.sync.read(data),
                        unique = new Set(),
                        bg = p.data.subarray(0, 3).toString('hex');
                    let painted = 0;
                    for (let i = 0; i < p.data.length; i += 4) {
                        const c = p.data.subarray(i, i + 3).toString('hex');
                        if (c !== bg) {
                            unique.add(c);
                            painted++;
                        }
                    }
                    return { colors: unique.size, painted, hash: hash(p.data) };
                }
                const plateA = await plate('A');
                assert(plateA.painted > 10000 && plateA.colors >= 4, JSON.stringify(plateA));
                await page.click('#handoff');
                await page.waitForFunction(() => window.materialReceipt?.phase === 'B' || window.materialError);
                const B = await page.evaluate(() => window.materialReceipt);
                assert.equal(B.phase, 'B');
                assert.equal(B.state.ownerReleased, true);
                assert.equal(B.state.leases, 1);
                assert.equal(B.activeScene, 'Material B');
                assert.equal(B.receiptA.status, 'released');
                const plateB = await plate('B');
                assert(plateB.colors > 100 && plateB.colors > plateA.colors * 2, JSON.stringify({ plateA, plateB }));
                assert(Math.abs(plateA.painted - plateB.painted) < 40);
                await page.click('#retire');
                await page.waitForFunction(() => window.materialReceipt?.phase === 'retired' || window.materialError);
                const retired = await page.evaluate(() => window.materialReceipt);
                assert.equal(retired.state.leases, 0);
                assert.equal(retired.state.destroyed, true);
                assert.equal(retired.receiptB.status, 'released');
                await page.click('#reset');
                await page.waitForFunction(() => window.materialReceipt?.phase === 'A');
                const restart = await plate('reset');
                assert.equal(plateA.hash, restart.hash);
                assert.deepEqual(errors, []);
                rows.push({
                    renderer,
                    rows: rowsForShape,
                    handoff,
                    formats,
                    materialScenes: { plateA, plateB, retired },
                    errors,
                });
            } finally {
                await page.close();
            }
        }
        const report = {
            sha256: receipt.bundleSha256,
            sourceCount: sourceBinding.compared,
            chromium: browser.version(),
            softwareGPU: process.env.SOFTWARE_GPU === '1',
            rows,
        };
        if (out) fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
        console.log(JSON.stringify(report));
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
