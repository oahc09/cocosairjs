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
        examples = path.join(root, 'examples'),
        out = process.env.AIR_RECEIPT_PNG_DIR;
    if (out) fs.mkdirSync(out, { recursive: true });
    const report = {
        completed: false,
        scope: 'Public Code First examples with controlled frames; Chromium software GPU. Not physical GPU performance or formal example promotion.',
        sourceBinding: verifySourceBinding(root, bundle),
        sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
        rows: [],
    };
    const server = http.createServer((req, res) => {
        let p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = p.startsWith('/build/')
            ? path.resolve(sdk, p.slice(7))
            : /^\/volumetric-(smoke|fire|fog)\//.test(p)
              ? path.resolve(examples, p.slice(1) + (p.endsWith('/') ? 'index.html' : ''))
              : null;
        if (
            !f ||
            (!f.startsWith(sdk + path.sep) && !/^volumetric-(smoke|fire|fog)\//.test(path.relative(examples, f))) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, {
            'Content-Type': f.endsWith('.html')
                ? 'text/html'
                : f.endsWith('.wasm')
                  ? 'application/wasm'
                  : 'text/javascript',
        });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
        assert(report.sourceBinding.matches);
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
        for (const [profile, renderer] of process.env.AIR_EXAMPLE_ONLY
            ? [[process.env.AIR_EXAMPLE_ONLY, 'webgpu']]
            : [
                  ['smoke', 'webgpu'],
                  ['fire', 'webgpu'],
                  ['fog', 'webgpu'],
                  ['smoke', 'webgl2'],
              ]) {
            const page = await browser.newPage({ viewport: { width: 420, height: 480 }, deviceScaleFactor: 1 }),
                row = { profile, renderer, errors: [], external: [], screenshots: [] };
            report.rows.push(row);
            page.on('pageerror', (e) => {
                row.errors.push(e.message);
                console.error(e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    row.errors.push(m.text());
                    console.error(m.text());
                }
            });
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? r.continue()
                    : (row.external.push(r.request().url()), r.abort()),
            );
            await page.goto(origin + '/volumetric-' + profile + '/?step=1&renderer=' + renderer);
            await page.waitForFunction(() => window.__appReady && window.__volumeDemo, undefined, { timeout: 35000 });
            const info = () => page.evaluate(() => __volumeDemo.info),
                step = () => page.evaluate(() => __volumeDemo.step());
            async function capture(label) {
                const b = await page
                    .locator('canvas')
                    .screenshot(out ? { path: path.join(out, renderer + '-' + profile + '-' + label + '.png') } : {});
                const p = PNG.sync.read(b),
                    count = new Set();
                for (let i = 0; i < p.data.length; i += 4)
                    count.add(p.data[i] * 65536 + p.data[i + 1] * 256 + p.data[i + 2]);
                const a = { label, sha256: crypto.createHash('sha256').update(b).digest('hex'), colors: count.size };
                row.screenshots.push(a);
                assert(a.colors > 20, JSON.stringify(a));
                return { a, p };
            }
            if (renderer === 'webgpu') {
                for (let i = 0; i < 3; i++) await step();
                const a = await info();
                row.first = a;
                assert(a.field && a.field.stepCount >= 3);
                const normal = await capture('normal');
                await page.locator('#pause').click();
                await step();
                const paused = await info();
                assert(paused.paused && paused.field.stepCount === a.field.stepCount);
                await page.locator('#lighting').uncheck();
                await step();
                const dark = await capture('lighting-off');
                assert(!dark.p.data.equals(normal.p.data));
                await page.locator('#lighting').check();
                await page.locator('#steps').selectOption('64');
                await step();
                await page.locator('#slice').click();
                await step();
                const atlas = await capture('atlas');
                assert(!atlas.p.data.equals(normal.p.data));
                assert((await info()).debugging);
                await page.locator('#slice').click();
                await page.locator('#move').click();
                await step();
                const moved = await capture('moved');
                assert(!moved.p.data.equals(normal.p.data));
                assert((await info()).shift);
                await page.locator('#reset').click();
                await step();
                assert.equal((await info()).field.stepCount, 0);
                await page.locator('#pause').click();
                await step();
                assert.equal((await info()).field.stepCount, 1);
                row.final = await info();
            } else {
                for (let i = 0; i < 90; i++) await step();
                row.fallback = await info();
                assert.equal(row.fallback.fallback, 'billboard-2d');
                assert(await page.locator('#steps').isDisabled());
                assert(await page.locator('#lighting').isDisabled());
                await capture('fallback');
            }
            assert.equal(row.errors.length, 0);
            assert.equal(row.external.length, 0);
            await page.evaluate(() => __volumeDemo.close());
            await page.close();
            console.error(profile, renderer, 'passed');
        }
        report.completed = true;
    } catch (e) {
        report.failure = e.stack || String(e);
        console.error(report.failure);
        process.exitCode = 1;
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
        console.log(JSON.stringify(report, null, 2));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
