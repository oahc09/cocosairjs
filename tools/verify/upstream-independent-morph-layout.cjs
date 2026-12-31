const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/independent-morph-layout'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'probe.mjs');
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
                : f.endsWith('.gltf')
                  ? 'application/json'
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
            await page.waitForFunction(() => !!window.ktxReceipt || !!window.ktxError, undefined, { timeout: 180000 });
            const row = await page.evaluate(() => ({ receipt: window.ktxReceipt, error: window.ktxError }));
            if (process.env.AIR_RECEIPT_PNG_DIR) {
                const pixels = await page.evaluate(() => window.firstMorphFrame);
                if (pixels) {
                    const { PNG } = require('pngjs'),
                        output = path.resolve(process.env.AIR_RECEIPT_PNG_DIR);
                    fs.mkdirSync(output, { recursive: true });
                    assert.equal(pixels.length, 128 * 128 * 4);
                    const png = new PNG({ width: 128, height: 128 }),
                        raw = Buffer.from(pixels);
                    for (let y = 0; y < 128; y++) {
                        const src = (backend === 'webgl2' ? 127 - y : y) * 512;
                        raw.copy(png.data, y * 512, src, src + 512);
                    }
                    const name = backend + '-' + (process.env.AIR_RECEIPT_PNG_STAGE || 'current') + '.png';
                    const encoded = PNG.sync.write(png);
                    fs.writeFileSync(path.join(output, name), encoded);
                    row.image = {
                        name,
                        width: 128,
                        height: 128,
                        sha256: crypto.createHash('sha256').update(encoded).digest('hex'),
                    };
                }
            }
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
            assert.equal(r.receipt.rows.length, 4);
            for (const row of r.receipt.rows) assert.equal(row.status, 'PASS', JSON.stringify(row));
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
