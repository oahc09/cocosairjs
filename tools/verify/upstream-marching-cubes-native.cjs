const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    assert = require('node:assert/strict'),
    crypto = require('node:crypto'),
    { chromium } = require('playwright'),
    { PNG } = require('pngjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
async function main() {
    const root = path.resolve(__dirname, '../..'),
        sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        bundle = path.join(sdk, 'cocosair.module.js'),
        dir = path.join(root, 'test/fixtures/marching-cubes-native');
    const out = process.env.AIR_RECEIPT_PNG_DIR;
    if (out) fs.mkdirSync(out, { recursive: true });
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<style>html,body{width:100%;height:100%;margin:0;background:black}canvas{display:block;width:192px;height:192px}</style><canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>',
                );
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = p.startsWith('/fixture/')
            ? path.resolve(dir, p.slice(9))
            : p.startsWith('/build/')
              ? path.resolve(sdk, p.slice(7))
              : null;
        if (
            !f ||
            (!f.startsWith(dir + path.sep) && !f.startsWith(sdk + path.sep)) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    const report = {
        completed: false,
        scope: 'native browser render + actual Buffer.update CPU submission bytes; software GPU, not physical bus throughput or performance',
        sourceBinding: verifySourceBinding(root, bundle),
        sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
        backends: [],
    };
    try {
        assert(report.sourceBinding.matches, JSON.stringify(report.sourceBinding));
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
        report.browser = browser.version();
        for (const backend of process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgl2', 'webgpu']) {
            const page = await browser.newPage({ viewport: { width: 192, height: 192 }, deviceScaleFactor: 1 });
            const r = { backend, rows: [], errors: [], external: [] };
            report.backends.push(r);
            page.on('pageerror', (e) => r.errors.push(e.message));
            page.on('console', (m) => {
                if (m.type() === 'error') r.errors.push(m.text());
            });
            await page.route('**/*', (route) =>
                route
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? route.continue()
                    : (r.external.push(route.request().url()), route.abort()),
            );
            await page.goto(origin + '/?backend=' + backend);
            await page.waitForFunction(() => window.surfaceReady, undefined, { timeout: 35000 });
            r.device = await page.evaluate(() => window.surfaceReady);
            const images = new Map();
            const init = async (n, mode) => page.evaluate((p) => surface.init(...p), [n, mode]);
            const render = async (label, phase, kind = 'metaballs', compare = null, capture = true) => {
                const row = await page.evaluate((p) => surface.render(...p), [phase, kind]);
                row.label = label;
                if (capture) {
                    await page.evaluate(
                        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
                    );
                    const bytes = await page
                        .locator('canvas')
                        .screenshot(out ? { path: path.join(out, backend + '-' + label + '.png') } : {});
                    const img = PNG.sync.read(bytes);
                    images.set(label, img);
                    row.imageSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
                    let colored = 0;
                    for (let i = 0; i < img.data.length; i += 4)
                        if (
                            img.data[i + 1] > img.data[i] + 18 &&
                            img.data[i + 2] > img.data[i] + 18 &&
                            img.data[i + 2] > 55
                        )
                            colored++;
                    row.colored = colored;
                    if (compare) {
                        const prev = images.get(compare);
                        let max = 0,
                            mean = 0,
                            changed = 0;
                        for (let i = 0; i < img.data.length; i++) {
                            const d = Math.abs(img.data[i] - prev.data[i]);
                            max = Math.max(max, d);
                            mean += d;
                            if (d) changed++;
                        }
                        row.compare = { name: compare, max, mean: mean / img.data.length, changed };
                    }
                }
                r.rows.push(row);
                return row;
            };
            for (const n of [28, 64, 100]) {
                await init(n, 'reference');
                await render(n + '-reference', 0);
                await render(n + '-reference-moved', 0.12);
                await init(n, 'indexed');
                const a = await render(n + '-indexed', 0, 'metaballs', n + '-reference');
                const repeat = await render(n + '-repeat', 0, 'metaballs', n + '-indexed', false);
                const b = await render(n + '-moved', 0.12, 'metaballs', n + '-reference-moved');
                assert.equal(repeat.upload.calls, 0);
                assert.equal(repeat.actualCalls.length, 0);
                assert(a.colored > 100 && b.colored > 100, JSON.stringify([a, b]));
                assert(a.compare.max <= 2 && b.compare.max <= 2, JSON.stringify([a, b]));
            }
            await page.evaluate(() => surface.resize(64));
            const wide = await render('wide', 0, 'wide', null, false);
            assert(wide.vertices > 65535 && wide.stride === 4 && wide.nativeStride === 4, JSON.stringify(wide));
            await page.evaluate(() => surface.resize(28));
            const shrink = await render('shrink', 0, 'sphere');
            assert(
                shrink.rebuilt &&
                    shrink.stride === 2 &&
                    shrink.nativeStride === 2 &&
                    shrink.allocation < wide.allocation,
                JSON.stringify(shrink),
            );
            const empty = await render('empty', 0, 'empty');
            assert.equal(empty.drawIndices, 0);
            const recovered = await render('recover', 0, 'sphere', 'shrink');
            assert(recovered.compare.max <= 2);
            for (const row of r.rows) {
                assert.equal(row.glError, 0);
                assert.equal(row.validation, null);
                assert.equal(row.drawIndices, row.triangles * 3);
                assert.equal(row.nativeStride, row.stride);
                if (!row.rebuilt) {
                    assert.equal(row.upload.calls, row.actualCalls.length);
                    assert.equal(
                        row.upload.bytes,
                        row.actualCalls.reduce((a, c) => a + c.bytes, 0),
                    );
                }
            }
            if (process.env.AIR_MARCHING_BENCH === '1') {
                r.bench = [];
                const p95 = (values) => values.slice().sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
                for (const n of [64, 100]) {
                    const blocks = [];
                    for (const mode of ['reference', 'indexed', 'indexed', 'reference'])
                        blocks.push(await page.evaluate((p) => surface.benchmark(...p), [n, mode, 4]));
                    const dense = blocks.filter((x) => x.mode === 'reference').flatMap((x) => x.samples);
                    const indexed = blocks.filter((x) => x.mode === 'indexed').flatMap((x) => x.samples);
                    r.bench.push({
                        n,
                        blocks,
                        p95: {
                            reference: {
                                updateMs: p95(dense.map((x) => x.updateMs)),
                                frameMs: p95(dense.map((x) => x.completedFrameMs)),
                            },
                            indexed: {
                                updateMs: p95(indexed.map((x) => x.updateMs)),
                                frameMs: p95(indexed.map((x) => x.completedFrameMs)),
                            },
                        },
                    });
                }
            }
            r.close = await page.evaluate(() => surface.close());
            assert(r.close.unbound && r.close.after < r.close.before);
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.external, []);
            await page.close();
        }
        report.completed = true;
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
        console.log(JSON.stringify(report, null, 2));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
