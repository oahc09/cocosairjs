// EX02: run with AIR_SDK_DIR set to a fresh, same-source build. No external requests or writes to the release SDK.
const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        example = path.resolve(__dirname, '../benchmark/upstream-examples/layered-texture');
    const bundle = path.join(sdk, 'cocosair.module.js');
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex');
    const srv = http.createServer((req, res) => {
        const name = new URL(req.url, 'http://localhost').pathname;
        if (name === '/favicon.ico') {
            res.writeHead(204).end();
            return;
        }
        let base, rel;
        if (name.startsWith('/build/')) {
            base = sdk;
            rel = name.slice(7);
        } else if (name === '/' || name === '/consumer.mjs') {
            base = example;
            rel = name === '/' ? 'index.html' : 'consumer.mjs';
        } else {
            res.writeHead(404).end();
            return;
        }
        const file = path.resolve(base, rel);
        if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404).end();
            return;
        }
        res.setHeader(
            'Content-Type',
            file.endsWith('.html')
                ? 'text/html'
                : file.endsWith('.wasm')
                  ? 'application/wasm'
                  : file.endsWith('.json')
                    ? 'application/json'
                    : 'text/javascript',
        );
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROMIUM_PATH || undefined,
            args:
                process.env.SOFTWARE_GPU === '1'
                    ? [
                          '--use-gl=angle',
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
        const origin = 'http://127.0.0.1:' + srv.address().port,
            rows = [];
        for (const renderer of ['webgl2', 'webgpu']) {
            const ctx = await browser.newContext(),
                page = await ctx.newPage(),
                errors = [],
                outside = [];
            try {
                await ctx.route('**/*', (r) => {
                    const u = new URL(r.request().url());
                    if (u.origin === origin || u.protocol === 'blob:' || u.protocol === 'data:') return r.continue();
                    outside.push(u.origin);
                    return r.abort();
                });
                page.on('pageerror', (e) => errors.push(String(e)));
                page.on('console', (msg) => {
                    if (msg.type() === 'error') console.error(renderer + ' console: ' + msg.text().slice(0, 240));
                });
                await page.goto(origin + '/?renderer=' + renderer);
                await page.waitForFunction(() => window.layerArchive || window.layerArchiveError, null, {
                    timeout: 90000,
                });
                const error = await page.evaluate(() => window.layerArchiveError);
                if (error) throw Error(renderer + ': ' + error);
                if (process.env.AIR_SCREENSHOTS) {
                    fs.mkdirSync(process.env.AIR_SCREENSHOTS, { recursive: true });
                    await page.screenshot({
                        fullPage: true,
                        path: path.join(process.env.AIR_SCREENSHOTS, renderer + '-before.png'),
                    });
                }
                await page.selectOption('#layer', '3');
                await page.click('#advance');
                await page.waitForFunction(() => window.layerArchive.lastUpdate, null, { timeout: 90000 });
                if (process.env.AIR_SCREENSHOTS) {
                    await page.screenshot({
                        fullPage: true,
                        path: path.join(process.env.AIR_SCREENSHOTS, renderer + '-after.png'),
                    });
                }
                const result = await page.evaluate(async () => {
                    const a = window.layerArchive;
                    const before = a.initial,
                        after = a.lastUpdate,
                        rejected = await a.rejectedBatch();
                    await a.close();
                    return { before, after, rejected };
                });
                const { before, after, rejected } = result;
                assert.equal(before.verifiedBytes, 33554432);
                assert.equal(after.verifiedBytes, 33554432);
                assert.equal(after.submittedPayloadBytes - before.submittedPayloadBytes, 4194304);
                assert.deepEqual(
                    before.hashes.map((h, i) => h === after.hashes[i]),
                    [true, true, true, false, true, true, true, true],
                );
                assert.deepEqual(after.hashes, rejected.hashes);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
                rows.push({ backend: renderer, ...result, pageErrors: errors, outside });
                if (process.env.AIR_SCREENSHOTS) {
                    fs.writeFileSync(
                        path.join(process.env.AIR_SCREENSHOTS, renderer + '-receipt.json'),
                        JSON.stringify(
                            {
                                sdkSHA256: sha256,
                                browser: browser.version(),
                                softwareRequested: process.env.SOFTWARE_GPU === '1',
                                ...rows[rows.length - 1],
                            },
                            null,
                            2,
                        ),
                    );
                }
            } finally {
                await ctx.close();
            }
        }
        console.log(
            JSON.stringify(
                {
                    sdkSHA256: sha256,
                    browser: browser.version(),
                    softwareRequested: process.env.SOFTWARE_GPU === '1',
                    rows,
                },
                null,
                2,
            ),
        );
    } finally {
        if (browser) await browser.close();
        await new Promise((ok) => srv.close(ok));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
