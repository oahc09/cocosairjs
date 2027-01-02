const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/upstream-auto-raster-prepare'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.mjs'));
    const sourceBinding = require('../build/source-binding.cjs').verifySourceBinding(
        path.resolve(process.env.AIR_SOURCE_ROOT || path.resolve(__dirname, '../..')),
        path.join(sdk, 'cocosair.module.js'),
    );
    assert(sourceBinding.matches, JSON.stringify(sourceBinding));
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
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
        for (const mode of (process.env.AIR_GRAPH_MODES || 'cold,cancel,stale,unsupported').split(',')) {
            const backend = 'webgpu-' + mode;
            const page = await browser.newPage();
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
                page.goto(uri + '/?mode=' + mode),
            ]);
            assert(sdkResponse.ok());
            const sdkHash = crypto
                .createHash('sha256')
                .update(await sdkResponse.body())
                .digest('hex');
            assert.equal(
                sdkHash,
                crypto
                    .createHash('sha256')
                    .update(fs.readFileSync(path.join(sdk, 'cocosair.module.js')))
                    .digest('hex'),
            );
            if (process.env.AIR_EXPECT_SDK_SHA) assert.equal(sdkHash, process.env.AIR_EXPECT_SDK_SHA);

            await page.waitForFunction(() => !!window.cameraDone, undefined, {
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
                            name = mode + '-' + key + '.png';
                        fs.writeFileSync(path.join(process.env.AIR_RECEIPT_PNG_DIR, name), bytes);
                        row.images.push({ name, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
                    }
                }
                delete row.receipt.captures;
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
                    sourceBinding,
                    fixtureHashes: Object.fromEntries(
                        files.map((f) => [
                            f,
                            crypto
                                .createHash('sha256')
                                .update(fs.readFileSync(path.join(dir, f)))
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
            assert(!r.error, r.error + '\n' + JSON.stringify(r.diagnostics));
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.external, []);
            const result = r.receipt;
            assert(result.closed && result.clockPaused);
            assert.equal(
                result.preGraphDrawCount,
                0,
                'native draw occurred before explicit graph (discovery forbidden)',
            );
            assert.deepEqual(result.validationErrors, []);
            assert.equal(result.rows.length, result.mode === 'cold' ? 3 : 2);
            const success = result.rows.filter((row) => row.receipt);
            for (const row of result.rows) {
                assert(row.consumed);
                assert.equal(row.before, result.frameBefore, 'game advanced before graph');
                assert.equal(row.after, row.before, 'render-only execution advanced Director');
                const logs = row.events,
                    draws = logs.filter((x) => x.kind === 'draw' || x.kind === 'drawIndexed');
                if (!row.receipt) {
                    assert(
                        row.error &&
                            draws.length === 0 &&
                            !logs.some((x) => x.kind === 'submit' || x.kind === 'set-pipeline'),
                    );
                    if (row.label === 'unsupported') assert.match(row.error.message, /AIR_E_GRAPH_PREPARE_UNSUPPORTED/);
                    if (row.label === 'cancel' || row.label === 'warm-cancel')
                        assert.match(row.error.message, /AIR_E_GRAPH_PREPARE_ABORTED/);
                    if (row.label === 'stale') assert.match(row.error.message, /AIR_E_GRAPH_PREPARE_STALE/);
                    if (row.label === 'cancel' || row.label === 'stale')
                        assert(
                            logs.some((x) => x.kind === 'async-start'),
                            'failure must originate after real native preparation',
                        );
                    if (row.label !== 'warm-cancel')
                        assert(row.owner.passes === 0 && row.owner.textures === 0, 'failed own resources leaked');
                    continue;
                }
                assert(row.receipt.rendered && row.receipt.packetCount === 2 && row.receipt.pipelineCount > 0);
                assert.equal(draws.length, row.receipt.packetCount);
                assert(draws.every((x) => x.prepared));
                assert(!logs.some((x) => x.kind === 'sync-create'));
                const firstWork = logs.findIndex(
                    (x) =>
                        x.kind === 'draw' ||
                        x.kind === 'drawIndexed' ||
                        x.kind === 'set-pipeline' ||
                        x.kind === 'submit',
                );
                const starts = logs.filter((x) => x.kind === 'async-start').length,
                    settledBefore = logs.slice(0, firstWork).filter((x) => x.kind === 'async-ready').length;
                assert(
                    firstWork >= 0 && starts === settledBefore,
                    'every native async must settle before first graphics work',
                );
                if (row.label === 'cold') assert(starts >= 1, 'not a real cold graph');
                assert(
                    row.pixel?.counts.leftRed > 900 &&
                        row.pixel?.counts.rightGreen > 400 &&
                        row.pixel.counts.rightGreen < row.pixel.counts.leftRed,
                    JSON.stringify(row.pixel),
                );
                assert(row.owner.texture && row.owner.nativeTexture && row.owner.framebuffer && row.owner.renderPass);
            }
            if (result.mode === 'cold') {
                const [cold, cancel, recovered] = result.rows;
                assert.equal(success.length, 2);
                assert.deepEqual(cancel.owner, cold.owner, 'cancel destroyed a prior native target/framebuffer');
                assert.deepEqual(recovered.owner, cold.owner, 'warm graph replaced previously successful owner');
                assert.equal(cold.pixel.hash, cancel.pixel.hash);
                assert.equal(cold.pixel.hash, recovered.pixel.hash);
            }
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
