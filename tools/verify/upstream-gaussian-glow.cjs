const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
async function main() {
    const root = path.resolve(__dirname, '../..'),
        sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        bundle = path.join(sdk, 'cocosair.module.js'),
        fixture = path.join(root, 'test/fixtures/gaussian-glow-native/probe.mjs');
    const out = process.env.AIR_RECEIPT_PNG_DIR;
    if (out) fs.mkdirSync(out, { recursive: true });
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<style>html,body{width:100%;height:100%;margin:0;background:black}canvas{display:block;width:128px;height:128px}</style><canvas></canvas><script type="module" src="/fixture.mjs"></script>',
                );
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const file = p === '/fixture.mjs' ? fixture : p.startsWith('/build/') ? path.resolve(sdk, p.slice(7)) : null;
        if (
            !file ||
            (file !== fixture && !file.startsWith(sdk + path.sep)) ||
            !fs.existsSync(file) ||
            !fs.statSync(file).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    const report = {
        completed: false,
        scope: 'actual WebGL2 software compositor + RGBA16F readback; no physical GPU',
        sourceBinding: verifySourceBinding(root, bundle),
        sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
        rows: [],
        errors: [],
        external: [],
        images: [],
    };
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
            args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        });
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 128, height: 128 }, deviceScaleFactor: 1 });
        page.on('pageerror', (e) => report.errors.push(e.message));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.route('**/*', (r) =>
            r
                .request()
                .url()
                .startsWith(origin + '/')
                ? r.continue()
                : (report.external.push(r.request().url()), r.abort()),
        );
        await page.goto(origin);
        await page.waitForFunction(() => window.gaussianReady, undefined, { timeout: 30000 });
        report.device = await page.evaluate(() => window.gaussianReady);
        assert.deepEqual(report.device.dimensions, [128, 128]);
        const pictures = new Map();
        const screenshot = async (label, reference) => {
            await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
            const file = out ? path.join(out, label + '.png') : undefined;
            const bytes = await page.locator('canvas').screenshot(file ? { path: file } : {});
            const image = PNG.sync.read(bytes);
            pictures.set(label, image);
            report.images.push({
                label,
                sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
                width: image.width,
                height: image.height,
            });
            if (reference) {
                const before = pictures.get(reference);
                let max = 0,
                    mean = 0,
                    changed = 0;
                for (let i = 0; i < image.data.length; i++) {
                    const d = Math.abs(image.data[i] - before.data[i]);
                    max = Math.max(max, d);
                    mean += d;
                    if (d) changed++;
                }
                return { reference, max, mean: mean / image.data.length, changed };
            }
        };
        const init = async (s, r, m, l, step = 1, threshold = 0) =>
            page.evaluate((p) => gaussian.init(...p), [s, r, m, l, step, threshold]);
        const run = async (label, pattern, x = 30, y = 41, mode = 'unknown', ref = null, image = false) => {
            const row = await page.evaluate((p) => gaussian.run(...p), [label, pattern, x, y, mode]);
            if (ref) row.against = await page.evaluate((name) => gaussian.against(name), ref);
            await page.evaluate((name) => gaussian.remember(name), label);
            if (image) row.presentation = await screenshot(label, ref);
            report.rows.push(row);
            return row;
        };
        for (const [sigma, radius, count, paired] of [
            [4, 10, 21, 11],
            [10, 22, 45, 23],
        ]) {
            await init(sigma, radius, 'reference', false);
            for (const p of [0, 1, 2, 3, 4])
                await run(sigma + '-exact-' + p, p, 30, 41, 'unknown', null, p === 3 || p === 4);
            if (sigma === 4) report.timingReference = await page.evaluate(() => gaussian.timing(8));
            await init(sigma, radius, 'paired', false);
            for (const p of [0, 1, 2, 3, 4])
                await run(sigma + '-paired-' + p, p, 30, 41, 'unknown', sigma + '-exact-' + p, p === 3 || p === 4);
            if (sigma === 4) report.timingPaired = await page.evaluate(() => gaussian.timing(8));
            assert.equal(report.rows.find((x) => x.label === sigma + '-exact-0').info.taps, count);
            assert.equal(report.rows.find((x) => x.label === sigma + '-paired-0').info.taps, paired);
        }
        // Complete conservative sparse bounds versus exact full frame; same-mode movement then clear.
        await init(4, 10, 'paired', true);
        await run('sparse-local', 4, 30, 41, 'sparse', '4-paired-4', true);
        report.timingLocal = await page.evaluate(() => gaussian.timing(8));
        await run('sparse-moved-local', 4, 89, 79, 'sparse', null, true);
        await run('empty-local', 5, 0, 0, 'sparse', null, true);
        await run('dense-fallback', 1, 0, 0, 'sparse', '4-paired-1');
        await run('transparent-fallback', 2, 0, 0, 'transparent', '4-paired-2');
        await run('edge-local', 3, 0, 0, 'sparse', '4-paired-3', true);
        await init(4, 10, 'paired', false);
        await run('sparse-moved-full', 4, 89, 79, 'unknown', 'sparse-moved-local', true);
        await run('empty-full', 5, 0, 0, 'unknown', 'empty-local', true);
        // Non-unit stride remains uncompacted. CPU oracle samples its original positions.
        await init(4, 10, 'paired', false, 1.5);
        await run('nonunit-full', 1);
        await init(4, 10, 'paired', false, 1, 1);
        await run('threshold-background-full', 6, 30, 41, 'unknown', null, true);
        await init(4, 10, 'paired', true, 1, 1);
        await run('threshold-background-local', 6, 30, 41, 'sparse', 'threshold-background-full', true);
        report.disabled = await page.evaluate(() => gaussian.disabled());
        for (const row of report.rows) {
            const limit = row.oracle.peak > 1 ? Math.max(row.oracle.peak * 0.02, 2 / 255) : 2 / 255;
            assert(
                row.oracle.nonfinite === 0 &&
                    row.oracle.max.slice(0, 3).every((v) => v <= limit) &&
                    row.oracle.max[3] <= 2 / 255,
                JSON.stringify(row),
            );
            if (row.against) {
                assert(
                    row.against.source.max.every((v) => v === 0),
                    JSON.stringify(row),
                );
                assert(
                    row.against.glow.max.slice(0, 3).every((v) => v <= limit) && row.against.glow.max[3] <= 2 / 255,
                    JSON.stringify(row),
                );
            }
            if (row.presentation) assert(row.presentation.max <= 2, JSON.stringify(row));
            assert.equal(row.glError, 0);
        }
        assert.equal(report.rows.find((r) => r.label === 'sparse-local').info.coverage.reason, 'sparse');
        assert(report.rows.find((r) => r.label === 'sparse-local').info.shadedPixels < 128 * 128 * 3 * 0.2);
        assert.equal(report.rows.find((r) => r.label === 'empty-local').info.shadedPixels, 0);
        assert.equal(report.rows.find((r) => r.label === 'empty-local').glowNonzero, 0);
        assert.equal(report.rows.find((r) => r.label === 'dense-fallback').info.coverage.reason, 'dense');
        assert.equal(report.rows.find((r) => r.label === 'transparent-fallback').info.coverage.reason, 'transparent');
        assert.equal(report.rows.find((r) => r.label === 'nonunit-full').info.taps, 21);
        assert.equal(report.rows.find((r) => r.label === '4-exact-3').sourceMax, 32);
        assert(report.disabled.rejected && report.disabled.gaussian.shadedPixels === 0);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.external, []);
        await page.evaluate(() => gaussian.close());
        report.completed = true;
        await page.close();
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
