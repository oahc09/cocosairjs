const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/upstream-material-readiness'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.mjs'));
    const sourceBinding = require('../build/source-binding.cjs').verifySourceBinding(
        path.resolve(__dirname, '../..'),
        path.join(sdk, 'cocosair.module.js'),
    );
    assert(sourceBinding.matches, JSON.stringify(sourceBinding));
    const fixtures = new Map();
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        const fixture = fixtures.get(p);
        if (fixture) {
            fixture.requests++;
            const status = fixture.fail ? 503 : 200;
            fixture.history.push(status);
            return setTimeout(() => {
                if (!res.destroyed)
                    res.writeHead(status, { 'Content-Type': 'model/gltf+json', 'Cache-Control': 'no-store' }).end(
                        status === 200 ? fixture.doc : 'controlled asset unavailable',
                    );
            }, 220);
        }
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas id="GameCanvas"></canvas><script type="module" src="/fixture/probe.mjs"></script>');
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const vendor = new Map([
            [
                '/vendor/custom-effects.json',
                path.resolve(__dirname, '../../vendor/builtin-source/generated/custom-effects.json'),
            ],
            [
                '/vendor/custom-layout.bin',
                path.resolve(__dirname, '../../vendor/builtin-source/generated/custom-layout.bin'),
            ],
        ]);
        const f =
            vendor.get(p) ??
            (p.startsWith('/fixture/') && files.includes(p.slice(9))
                ? path.join(dir, p.slice(9))
                : p.startsWith('/build/')
                  ? path.resolve(sdk, p.slice(7))
                  : null);
        if (
            !f ||
            (!vendor.has(p) && !f.startsWith(dir + path.sep) && !f.startsWith(sdk + path.sep)) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, {
            'Content-Type': f.endsWith('.wasm')
                ? 'application/wasm'
                : f.endsWith('.json') || f.endsWith('.gltf')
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
        for (const backend of process.env.AIR_DEPTH_BACKEND ? [process.env.AIR_DEPTH_BACKEND] : ['webgl2', 'webgpu']) {
            const page = await browser.newPage();
            const bankRows = [];
            await page.exposeFunction('publishFixture', (doc, i) => {
                const p = '/models/' + backend + '-' + i + '.gltf';
                const f = { doc, fail: i === 1, requests: 0, history: [] };
                fixtures.set(p, f);
                bankRows.push(f);
                return uri + p;
            });
            await page.exposeFunction('repairFixture', (i) => {
                const f = fixtures.get('/models/' + backend + '-' + i + '.gltf');
                f.fail = false;
                f.requests = 0;
            });
            await page.exposeFunction('awaitRequest', async (i) => {
                const f = fixtures.get('/models/' + backend + '-' + i + '.gltf');
                const until = Date.now() + 5000;
                while (!f.requests && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
                if (!f.requests) throw Error('No native HTTP request observed');
            });
            const errors = [],
                external = [];
            page.on('console', (m) => {
                if (m.type() === 'warning' || m.type() === 'error') console.error(backend, m.text().slice(0, 1600));
            });
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.cameraError = msg), err.message).catch(() => {});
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
            const [sdkResponse] = await Promise.all([
                page.waitForResponse(uri + '/build/cocosair.module.js', { timeout: 20000 }),
                page.goto(uri + '/?backend=' + backend),
            ]);
            const sdkSha = crypto
                .createHash('sha256')
                .update(await sdkResponse.body())
                .digest('hex');
            assert(sdkResponse.ok());
            assert.equal(
                sdkSha,
                crypto
                    .createHash('sha256')
                    .update(fs.readFileSync(path.join(sdk, 'cocosair.module.js')))
                    .digest('hex'),
            );
            await page.waitForFunction(() => !!window.cameraDone || !!window.cameraError, undefined, {
                timeout: 180000,
            });
            const row = await page.evaluate(() => ({
                receipt: window.cameraReceipt,
                error: window.cameraError,
                diagnostics: window.cameraDiagnostics,
            }));
            if (row.receipt?.captures) {
                const entries = Object.entries(row.receipt.captures);
                row.images = [];
                if (process.env.AIR_RECEIPT_PNG_DIR) {
                    fs.mkdirSync(process.env.AIR_RECEIPT_PNG_DIR, { recursive: true });
                    for (const [key, png] of entries) {
                        const bytes = Buffer.from(png, 'base64'),
                            name = key + '.png';
                        fs.writeFileSync(path.join(process.env.AIR_RECEIPT_PNG_DIR, name), bytes);
                        row.images.push({ name, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
                    }
                }
                delete row.receipt.captures;
            }
            rows.push({
                ...row,
                backend,
                errors,
                external,
                http: bankRows.map((f) => ({ requests: f.requests, history: f.history })),
            });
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
                    sourceBinding,
                    fixtureHashes: Object.fromEntries(
                        files.map((name) => [
                            name,
                            crypto
                                .createHash('sha256')
                                .update(fs.readFileSync(path.join(dir, name)))
                                .digest('hex'),
                        ]),
                    ),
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
            assert.deepEqual(r.receipt.cleanup, { bank: [0, 0], closed: true });
            const loads = r.receipt.loadReceipts.filter((l) => l.sameAsset);
            assert.equal(loads.length, 2);
            for (const l of loads) {
                assert.equal(l.flight, 1);
                assert.equal(l.cancelled, 'AIR_E_ABORTED');
                assert.equal(l.refs, 2);
            }
            assert.equal(r.http[0].requests, 1);
            assert.equal(r.http[1].requests, 1);
            assert(r.http[1].history.includes(503));
            assert.equal(r.receipt.loadReceipts.find((l) => l.failure)?.failure, 'rejected');
            assert(r.receipt.native.some((n) => n.kind === 'engine-pso' && n.stage.startsWith('frame-')));
            if (r.backend === 'webgpu')
                assert(r.receipt.native.some((n) => n.kind === 'createRenderPipeline' && n.stage.startsWith('frame-')));
            if (r.backend === 'webgl2')
                assert(r.receipt.native.some((n) => n.kind === 'native-draw' && n.stage.startsWith('frame-')));
            for (const row of r.receipt.rows) assert.equal(row.status, 'PASS', JSON.stringify(row));
            const [opaque, mask] = r.receipt.modelShaders.map((m) =>
                m[0].find((s) => s.passProgram.includes('shadow-caster')),
            );
            assert.notEqual(opaque.typedID, mask.typedID, 'real shadow shader variants must be distinct');
            assert.notEqual(r.receipt.keys[0], r.receipt.keys[1], 'real native shader keys must be independent');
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
