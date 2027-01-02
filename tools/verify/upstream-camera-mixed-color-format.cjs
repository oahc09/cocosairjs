const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build'));
async function main() {
    const bundle = path.join(sdk, 'cocosair.module.js'),
        binding = verifySourceBinding(root, bundle);
    assert(binding.matches, JSON.stringify(binding));
    const routes = new Map([
        ['/probe.mjs', path.join(root, 'test/fixtures/camera-mixed-color-format/probe.mjs')],
        ['/vendor/custom-effects.json', path.join(root, 'vendor/builtin-source/generated/custom-effects.json')],
        ['/vendor/custom-layout.bin', path.join(root, 'vendor/builtin-source/generated/custom-layout.bin')],
    ]);
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<!doctype html><link rel="icon" href="data:,"><canvas id="GameCanvas" width=160 height=160></canvas><script type="module" src="/probe.mjs"></script>',
                );
        let f = routes.get(p);
        if (p.startsWith('/build/')) {
            f = path.resolve(sdk, p.slice(7));
            if (!f.startsWith(sdk + path.sep)) f = null;
        }
        if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end();
        res.writeHead(200, {
            'Content-Type': f.endsWith('.json')
                ? 'application/json'
                : f.endsWith('.bin')
                  ? 'application/octet-stream'
                  : f.endsWith('.wasm')
                    ? 'application/wasm'
                    : 'text/javascript',
        });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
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
        const origin = 'http://127.0.0.1:' + server.address().port,
            rows = [];
        for (const backend of ['webgl2', 'webgpu'])
            for (const reverse of [false, true]) {
                const page = await browser.newPage({ viewport: { width: 160, height: 160 } }),
                    errors = [];
                page.on('pageerror', (e) => errors.push(e.message));
                await page.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/') || r.request().url().startsWith('data:')
                        ? r.continue()
                        : r.abort(),
                );
                await page.goto(origin + '/?renderer=' + backend + '&reverse=' + +reverse);
                await page.waitForFunction(() => !!window.done, undefined, { timeout: 60000 });
                const data = await page.evaluate(() => ({ receipt: window.receipt, failure: window.failure }));
                if (data.receipt?.captures) {
                    for (const [name, png] of Object.entries(data.receipt.captures)) {
                        if (process.env.AIR_ARTIFACT_DIR) {
                            fs.mkdirSync(process.env.AIR_ARTIFACT_DIR, { recursive: true });
                            fs.writeFileSync(
                                path.join(process.env.AIR_ARTIFACT_DIR, backend + '-' + name + '.png'),
                                Buffer.from(png, 'base64'),
                            );
                        }
                    }
                    delete data.receipt.captures;
                }
                rows.push({ backend, reverse, errors, ...data });
                await page.close();
            }
        console.log(
            JSON.stringify(
                {
                    browser: browser.version(),
                    sdkSha256: crypto.createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
                    binding,
                    rows,
                },
                null,
                2,
            ),
        );
        for (const r of rows) {
            assert(!r.failure, r.failure);
            assert.deepEqual(r.errors, []);
            assert(r.receipt.ok, JSON.stringify(r));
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
