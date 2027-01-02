const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/native-ktx2'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.ktx2') || n === 'probe.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>');
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f =
            p.startsWith('/fixture/') && files.includes(p.slice(9))
                ? path.join(dir, p.slice(9))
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
        res.writeHead(200, {
            'Content-Type': f.endsWith('.wasm')
                ? 'application/wasm'
                : f.endsWith('.ktx2')
                  ? 'image/ktx2'
                  : 'application/javascript',
        });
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
        const rows = [];
        for (const backend of ['webgl2', 'webgpu']) {
            const page = await browser.newPage();
            const errors = [],
                external = [];
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.ktxError = msg), err.message).catch(() => {});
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
            await page.goto(uri + '/?backend=' + backend + (process.env.AIR_UNALIGNED === '1' ? '&unaligned=1' : ''));
            await page.waitForFunction(() => !!window.ktxReceipt || !!window.ktxError, undefined, { timeout: 80000 });
            const row = await page.evaluate(() => ({ receipt: window.ktxReceipt, error: window.ktxError }));
            rows.push({ ...row, errors, external });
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
            assert.equal(r.receipt.rows.length, 7);
            for (const row of r.receipt.rows) assert.notEqual(row.status, 'FAIL', row.name + ': ' + row.detail);
            if (r.receipt.nativeBC5)
                assert.equal(
                    r.receipt.rows.find((v) => v.name === 'bc5_unorm')?.status,
                    'PASS',
                    'Native BC5 support must be usable through GFX',
                );
            for (const n of ['rgba', 'array', 'cube', 'volume'])
                assert.equal(r.receipt.rows.find((v) => v.name === n)?.status, 'PASS');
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
