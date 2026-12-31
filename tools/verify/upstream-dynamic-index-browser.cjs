// Reuses the static-index mesh/camera/material fixture with its production dynamic-mesh consumer.
const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { PNG } = require('pngjs');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        bundle = path.join(sdk, 'cocosair.module.js'),
        fixture = path.join(__dirname, '../../test/fixtures/static-mesh-index/index.html');
    const origin = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = p === '/' ? fixture : p.startsWith('/build/') ? path.resolve(sdk, p.slice(7)) : null;
        if (!f || (f !== fixture && !f.startsWith(sdk + path.sep)) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        res.setHeader(
            'Content-Type',
            p === '/' ? 'text/html' : p.endsWith('.wasm') ? 'application/wasm' : 'application/javascript',
        );
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => origin.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + origin.address().port;
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
            args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        });
        const rows = [];
        for (const n of [65534, 65535, 65536]) {
            const page = await browser.newPage({ viewport: { width: 128, height: 128 } }),
                errors = [];
            page.on('pageerror', (err) => errors.push(err.message));
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(url + '/')
                    ? r.continue()
                    : r.abort(),
            );
            await page.goto(url + '/?dynamic=1&index=' + n);
            await page.waitForFunction(() => window.meshBoundary?.glEvents.length >= 1, undefined, { timeout: 45000 });
            const img = PNG.sync.read(await page.locator('canvas').screenshot());
            let orange = 0;
            for (let i = 0; i < img.data.length; i += 4)
                if (img.data[i] > img.data[i + 1] * 1.5 && img.data[i] > img.data[i + 2] * 1.8) orange++;
            const receipt = await page.evaluate(() => window.meshBoundary);
            rows.push({
                n,
                orange,
                stride: receipt.gpuStride,
                indices: receipt.indices,
                renderer: receipt.renderer,
                draw: receipt.glEvents[0],
                pageErrors: errors,
            });
            await page.close();
        }
        console.log(
            JSON.stringify(
                {
                    sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
                    browser: browser.version(),
                    rows,
                },
                null,
                2,
            ),
        );
        assert(rows[0].orange > 1500);
        for (const r of rows) {
            assert.equal(r.orange, rows[0].orange);
            assert.equal(r.draw.error, 0);
            assert.equal(r.draw.count, 3);
            assert.deepEqual(r.indices, [0, 1, r.n]);
            assert.deepEqual(r.pageErrors, []);
        }
    } finally {
        await browser?.close();
        await new Promise((r) => origin.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
