const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    out = process.env.AIR_SCREENSHOTS;
module.exports = async function run(id, exercise, extraFiles = {}) {
    const bundle = path.join(sdk, 'cocosair.module.js'),
        receipt = JSON.parse(fs.readFileSync(bundle + '.sources.json')),
        source = require('../build/source-binding.cjs').verifySourceBinding(
            process.env.AIR_SOURCE_ROOT || root,
            bundle,
        );
    assert.equal(source.matches, true, JSON.stringify(source));
    for (const e of receipt.sources)
        assert.equal(
            crypto
                .createHash('sha256')
                .update(fs.readFileSync(path.join(root, e.path)))
                .digest('hex'),
            e.sha256,
            e.path,
        );
    const directory = path.join(root, 'examples', id);
    if (out) fs.mkdirSync(out, { recursive: true });
    const s = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost'),
            p = url.pathname;
        let f, base;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        if (extraFiles[p]) f = path.join(root, extraFiles[p]);
        else if (p.startsWith('/build/')) {
            base = sdk;
            f = path.resolve(sdk, p.slice(7));
        } else if (p.startsWith('/examples/' + id + '/')) {
            base = directory;
            f = path.resolve(directory, p.slice(id.length + 11) || 'index.html');
        }
        if (!f || (base && !f.startsWith(base + path.sep)) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile())
            return res.writeHead(404).end();
        res.setHeader(
            'content-type',
            f.endsWith('.html')
                ? 'text/html'
                : f.endsWith('.wasm')
                  ? 'application/wasm'
                  : /\.(m?js)$/.test(f)
                    ? 'text/javascript'
                    : f.endsWith('.json')
                      ? 'application/json'
                      : 'application/octet-stream',
        );
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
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
        const origin = 'http://127.0.0.1:' + s.address().port,
            rows = [];
        for (const backend of ['webgl2', 'webgpu']) {
            const ctx = await browser.newContext({
                    viewport: { width: 740, height: 740 },
                    hasTouch: true,
                    deviceScaleFactor: 1,
                }),
                page = await ctx.newPage(),
                errors = [];
            try {
                await ctx.route('**/*', (r) =>
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/')
                        ? r.continue()
                        : r.abort(),
                );
                page.on('pageerror', (e) => {
                    console.error(backend, e.message);
                    errors.push(e.message);
                });
                await page.goto(origin + '/examples/' + id + '/index.html?backend=' + backend);
                rows.push({ backend, ...(await exercise(page, backend, ctx, out)), errors });
                assert.deepEqual(errors, []);
            } finally {
                await ctx.close();
            }
        }
        const report = {
            sourceCount: source.compared,
            sha256: receipt.bundleSha256,
            chromium: browser.version(),
            softwareGPU: process.env.SOFTWARE_GPU === '1',
            rows,
        };
        console.log(JSON.stringify(report));
        if (out) fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
    } finally {
        await browser?.close();
        await new Promise((r) => s.close(r));
    }
};
