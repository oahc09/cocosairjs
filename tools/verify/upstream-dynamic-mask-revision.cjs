const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/dynamic-mask-revision');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{width:100%;height:100%;display:block}</style><canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>',
                );
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f =
            p === '/fixture/probe.mjs'
                ? path.join(dir, 'probe.mjs')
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
        res.writeHead(200, { 'Content-Type': f.endsWith('.wasm') ? 'application/wasm' : 'application/javascript' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const uri = 'http://127.0.0.1:' + server.address().port;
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
        const rows = [],
            backends = process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgl2', 'webgpu'],
            profiles =
                process.env.AIR_MASK_FULL === '1'
                    ? [
                          ...[0.75, 1, 2].map((dpr) => ({ width: 364, height: 384, dpr })),
                          ...[0.75, 1, 2].map((dpr) => ({ width: 390, height: 844, dpr })),
                      ]
                    : [{ width: 364, height: 384, dpr: 1 }];
        for (const backend of backends)
            for (const profile of profiles) {
                const { width, height, dpr } = profile,
                    captureFrames =
                        !!process.env.AIR_RECEIPT_PNG_DIR &&
                        (process.env.AIR_MASK_FULL !== '1' || (width === 364 && dpr === 1)),
                    page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Math.max(1, dpr) }),
                    errors = [],
                    external = [];
                page.on('pageerror', (e) => {
                    errors.push(e.message);
                    void page.evaluate((msg) => (window.maskError = msg), e.message).catch(() => {});
                });
                await page.route('**/*', (r) => {
                    if (
                        r
                            .request()
                            .url()
                            .startsWith(uri + '/')
                    )
                        return r.continue();
                    external.push(r.request().url());
                    return r.abort();
                });
                await page.goto(
                    uri +
                        '/?backend=' +
                        backend +
                        '&dpr=' +
                        dpr +
                        '&width=' +
                        width +
                        '&height=' +
                        height +
                        (captureFrames ? '&frames=1' : ''),
                );
                await page.waitForFunction(() => window.maskReady || window.maskError, undefined, { timeout: 30000 });
                const row = { backend, ...profile, checks: [], errors, external };
                if (await page.evaluate(() => window.maskReady)) {
                    for (const [key, opts] of [
                        ['circle', {}],
                        ['small', {}],
                        ['sector', {}],
                        ['empty', {}],
                        ['circle', { inverted: true }],
                        ['small', { enabled: false }],
                        ['sector', {}],
                    ]) {
                        row.checks.push(await page.evaluate(([k, o]) => window.maskProbe.inspect(k, o), [key, opts]));
                        if (key === 'small' && opts.enabled !== false)
                            for (const [x, y] of [
                                [0, 0],
                                [75, 0],
                            ]) {
                                const c = await page.evaluate(([x, y]) => window.maskProbe.client(x, y), [x, y]);
                                await page.mouse.click(c.x, c.y);
                                const logs = await page.evaluate(() => window.maskProbe.logs()),
                                    want = x === 0;
                                const sequence = [
                                    ['capture', 'touch-start', 1],
                                    ['target', 'touch-start', 2],
                                    ['bubble', 'touch-start', 3],
                                    ['capture', 'touch-end', 1],
                                    ['target', 'touch-end', 2],
                                    ['bubble', 'touch-end', 3],
                                ];
                                row.checks.push({
                                    kind: 'trusted mouse',
                                    point: [x, y],
                                    logs,
                                    status:
                                        JSON.stringify(logs) === JSON.stringify(want ? sequence : []) ? 'PASS' : 'FAIL',
                                });
                            }
                    }
                    if (captureFrames) {
                        const dst = path.resolve(process.env.AIR_RECEIPT_PNG_DIR);
                        fs.mkdirSync(dst, { recursive: true });
                        const frames = await page.evaluate(() => window.maskFrames);
                        row.images = [];
                        for (const [name, png] of Object.entries(frames)) {
                            const file = backend + '-' + width + 'x' + height + '-dpr' + dpr + '-' + name + '.png',
                                bytes = Buffer.from(png, 'base64');
                            fs.writeFileSync(path.join(dst, file), bytes);
                            row.images.push({ file, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
                        }
                    }
                    await page.evaluate(() => window.maskProbe.close());
                } else row.error = await page.evaluate(() => window.maskError);
                rows.push(row);
                await page.close();
            }
        console.log(
            JSON.stringify(
                {
                    chromium: browser.version(),
                    sdkSha256: crypto
                        .createHash('sha256')
                        .update(fs.readFileSync(path.join(sdk, 'cocosair.module.js')))
                        .digest('hex'),
                    rows,
                },
                null,
                2,
            ),
        );
        for (const r of rows) {
            assert(!r.error, r.error);
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.external, []);
            assert.equal(r.checks.length, 9);
            for (const c of r.checks) assert.equal(c.status, 'PASS', JSON.stringify(c));
        }
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
