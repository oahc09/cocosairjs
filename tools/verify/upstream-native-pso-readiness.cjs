const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/upstream-native-pso-readiness'),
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
        for (const backend of ['webgpu']) {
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
                page.goto(uri + '/?backend=webgpu'),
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
            assert(!r.error, r.error);
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.external, []);
            assert.equal(r.receipt.rows.length, 4);
            for (const row of r.receipt.rows) assert.equal(row.status, 'PASS', JSON.stringify(row));
            const [opaque, mask] = r.receipt.modelShaders.map((m) =>
                m[0].find((s) => s.passProgram.includes('shadow-caster')),
            );
            assert.notEqual(opaque.typedID, mask.typedID, 'real shadow shader variants must be distinct');
            assert.notEqual(r.receipt.keys[0], r.receipt.keys[1], 'real native shader keys must be independent');
            assert.deepEqual(r.receipt.nativePSO.validationErrors, []);
            const controls = r.receipt.nativePSO.controls;
            assert.equal(controls.length, 2);
            for (const c of controls) {
                assert(c.sameFrameBytes);
                assert.equal(c.use.length, 2);
                assert(c.use.every((x) => x.normalDraw && x.nativeSetPipeline && x.synchronousCreations === 0));
                assert(
                    c.controls.some(
                        (x) => x.kind === 'native-invalid-retry' && x.failure.status === 'rejected' && !x.published,
                    ),
                );
                assert(
                    c.controls.some(
                        (x) => x.kind === 'all-cancel' && x.abandoned.name === 'AbortError' && x.validSlotRetained,
                    ),
                );
                assert.equal(
                    c.controls.filter(
                        (x) => x.kind === 'shared-valid' && x.nativeRequests === 1 && x.cancelled.name === 'AbortError',
                    ).length,
                    2,
                );
                assert.equal(c.packets.length, 2);
                assert(c.packets.every((p) => p.sourceIds.length === 3 && p.descriptor.buffers.length > 0));
                assert(c.packets.some((p) => p.descriptor.targets.some((t) => t?.format === 'r32float')));
                assert(c.packets.some((p) => p.descriptor.targets.some((t) => t?.format === 'rgba8unorm')));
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
