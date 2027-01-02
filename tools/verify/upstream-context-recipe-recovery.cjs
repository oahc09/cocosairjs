const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const root = path.resolve(__dirname, '../..'),
        sdk = path.resolve(process.env.AIR_SDK_DIR || 'build');
    const explicit = new Map([
        ['/fixture/probe.mjs', path.join(root, 'test/fixtures/context-recipe-generation/probe.mjs')],
        ['/fixture/meshopt-required.glb', path.join(root, 'test/fixtures/gltf/geometry/meshopt-required.glb')],
        ['/decoder/meshopt_decoder.mjs', path.join(root, 'build/gltf-decoders/meshopt/meshopt_decoder.mjs')],
    ]);
    const server = http.createServer((req, res) => {
        let p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>');
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = explicit.get(p) || (p.startsWith('/build/') ? path.resolve(sdk, p.slice(7)) : null);
        if (!f || (!explicit.has(p) && !f.startsWith(sdk + path.sep)) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        const type = f.endsWith('.wasm')
            ? 'application/wasm'
            : f.endsWith('.glb')
              ? 'model/gltf-binary'
              : 'application/javascript';
        res.writeHead(200, { 'Content-Type': type });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + server.address().port;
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
        const backend = process.env.AIR_CONTEXT_BACKEND === 'webgpu' ? 'webgpu' : 'webgl2';
        const page = await browser.newPage(),
            errors = [],
            external = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', (r) => {
            if (
                r
                    .request()
                    .url()
                    .startsWith(url + '/')
            )
                return r.continue();
            external.push(r.request().url());
            return r.abort();
        });
        await page.goto(url + '/?backend=' + backend);
        await page.waitForFunction(() => window.contextProbe?.ready || window.ktxError, undefined, { timeout: 60000 });
        const before = await page.evaluate(() => window.contextProbe.ready);
        let lost;
        if (backend === 'webgl2') {
            await page.evaluate(() => window.contextProbe.lose());
            await page.waitForFunction(() => window.contextProbe.snapshot().state === 'lost', undefined, {
                timeout: 20000,
            });
            lost = await page.evaluate(() => window.contextProbe.snapshot());
            const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 });
            await page.evaluate(() => window.contextProbe.restore());
            await navigation;
        } else {
            const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 });
            await page.evaluate(() => setTimeout(() => window.contextProbe.lose(), 0));
            await navigation;
        }
        await page.waitForFunction(() => window.contextProbe?.ready || window.ktxError, undefined, { timeout: 60000 });
        const after = await page.evaluate(() => window.contextProbe.ready);
        const digest = (a) => crypto.createHash('sha256').update(Buffer.from(a)).digest('hex');
        const countDifferent = (a, b) => a.filter((x, i) => x !== b[i]).length;
        const pixels = before.pixels,
            clear = before.clear;
        let alpha128 = 0,
            alpha255 = 0;
        const colors = new Set();
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] === 128) alpha128++;
            if (pixels[i + 3] === 255) {
                alpha255++;
                colors.add(pixels.slice(i, i + 4).join(','));
            }
        }
        const { pixels: bp, ...beforeSmall } = before,
            { pixels: ap, ...afterSmall } = after;
        const images = [];
        if (process.env.AIR_RECEIPT_PNG_DIR) {
            const { PNG } = require('pngjs'),
                output = path.resolve(process.env.AIR_RECEIPT_PNG_DIR);
            fs.mkdirSync(output, { recursive: true });
            for (const [stage, data] of [
                ['before', bp],
                ['after', ap],
            ]) {
                assert.equal(data.length, 64 * 64 * 4);
                const png = new PNG({ width: 64, height: 64 }),
                    raw = Buffer.from(data);
                for (let y = 0; y < 64; y++) {
                    const src = (backend === 'webgl2' ? 63 - y : y) * 256;
                    raw.copy(png.data, y * 256, src, src + 256);
                }
                const name = backend + '-' + stage + '.png',
                    encoded = PNG.sync.write(png);
                fs.writeFileSync(path.join(output, name), encoded);
                images.push({ name, width: 64, height: 64, sha256: digest(encoded) });
            }
        }
        const receipt = {
            images,
            chromium: browser.version(),
            sdkSha256: digest(fs.readFileSync(path.join(sdk, 'cocosair.module.js'))),
            before: beforeSmall,
            actualLost: lost ?? after.restoration.nativeLoss,
            after: afterSmall,
            rgbaBefore: digest(bp),
            rgbaAfter: digest(ap),
            differentChannels: countDifferent(bp, ap),
            alpha128,
            alpha255,
            distinctOpaqueColors: colors.size,
            errors,
            external,
        };
        console.log(JSON.stringify(receipt, null, 2));
        assert.equal(receipt.differentChannels, 0);
        assert(alpha128 > 100 && alpha255 > 100 && colors.size > 2, 'clear alpha and textured geometry evidence');
        assert.equal(after.health.state, 'healthy');
        assert.notEqual(before.timeOrigin, after.timeOrigin);
        if (backend === 'webgl2') {
            assert.equal(lost.isContextLost, true);
            assert.deepEqual(after.restoration.states, ['lost', 'restoring', 'failed']);
            assert.deepEqual(after.restoration.events, [
                { type: 'webglcontextlost', trusted: true },
                { type: 'webglcontextrestored', trusted: true },
            ]);
        } else {
            assert.equal(after.restoration.nativeLoss.reason, 'destroyed');
            assert.deepEqual(after.restoration.states, ['lost', 'failed']);
            assert.equal(before.validationError, null);
            assert.equal(after.validationError, null);
        }
        assert.equal(after.restoration.cleanup.status, 'released');
        assert.equal(after.restoration.reloadCalls, 1);
        assert.deepEqual(before.positions, after.positions);
        assert.deepEqual(before.indices, after.indices);
        assert(before.decoderAvailable && after.decoderAvailable);
        if (backend === 'webgl2') {
            assert.equal(before.glError, 0);
            assert.equal(after.glError, 0);
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        await page.evaluate(() => window.contextProbe.close());
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
