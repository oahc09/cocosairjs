const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    example = 'examples/sunlit-water-laboratory',
    out = process.env.AIR_RECEIPT_PNG_DIR;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function main() {
    const binding = verifySourceBinding(root, path.join(sdk, 'cocosair.module.js'));
    assert(binding.matches, JSON.stringify(binding));
    const types = {
        '.js': 'application/javascript',
        '.mjs': 'application/javascript',
        '.json': 'application/json',
        '.html': 'text/html',
        '.wasm': 'application/wasm',
        '.bin': 'application/octet-stream',
        '.png': 'image/png',
    };
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost'),
            rel = decodeURIComponent(url.pathname).replace(/^\//, '');
        const allowed =
            rel.startsWith(example + '/') ||
            rel.startsWith('vendor/builtin-source/generated/') ||
            rel.startsWith('build/');
        if (!allowed) return res.writeHead(404).end();
        const base = rel.startsWith('build/') ? sdk : root,
            f = path.resolve(
                base,
                rel.startsWith('build/') ? rel.slice(6) : rel.endsWith('/') ? rel + 'index.html' : rel,
            );
        if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    const result = { sdkSha256: sha(fs.readFileSync(path.join(sdk, 'cocosair.module.js'))), binding, rows: [] };
    try {
        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.CHROME_BIN,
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
        result.browser = browser.version();
        for (const backend of process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgpu', 'webgl2']) {
            const viewport = process.env.AIR_TEST_SMALL ? { width: 364, height: 384 } : { width: 640, height: 400 };
            const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
            const row = { backend, viewport, errors: [], warnings: [], external: [], shots: [], steps: [] };
            result.rows.push(row);
            page.on('pageerror', (e) => {
                row.errors.push(e.message);
                console.error(backend, 'PAGE', e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    row.errors.push(m.text().slice(0, 2500));
                    console.error(backend, 'CONSOLE', m.text().slice(0, 2500));
                } else if (m.type() === 'warning') {
                    row.warnings.push(m.text().slice(0, 1000));
                    console.error(backend, 'WARN', m.text().slice(0, 1000));
                }
            });
            page.on('response', (r) => {
                if (r.status() >= 400) console.error(backend, r.status(), r.url());
            });
            await page.route('**/*', (r) => {
                if (
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/')
                )
                    return r.continue();
                row.external.push(r.request().url());
                return r.abort();
            });
            async function screenshot(name) {
                const image = await page.locator('canvas').screenshot({ timeout: 30000 });
                if (out) {
                    fs.mkdirSync(out, { recursive: true });
                    fs.writeFileSync(path.join(out, backend + '-' + name + '.png'), image);
                }
                row.shots.push({ name, sha256: sha(image), bytes: image.length });
            }
            async function step(name, n = 1, set = null) {
                const t = Date.now();
                if (set) await page.evaluate(async ([k, v]) => await window.__airSunlit.set(k, v), set);
                await page.evaluate(async (n) => window.__airSunlit.step(n), n);
                const state = await page.evaluate(() => window.__airSunlit.state());
                row.steps.push({ name, millis: Date.now() - t, state });
                assert(!state.error, state.error);
                await screenshot(name);
                return state;
            }
            try {
                await page.goto(origin + '/' + example + '/?step=1&renderer=' + backend);
                await Promise.race([
                    page.waitForFunction(() => !!window.__airSunlit, undefined, { timeout: 90000 }),
                    new Promise((_, reject) => page.once('pageerror', reject)),
                ]);
                if (backend === 'webgpu')
                    await page.evaluate(() => {
                        window.__sunlitNativeErrors = [];
                        window.__airSunlit.device.addEventListener('uncapturederror', (e) =>
                            window.__sunlitNativeErrors.push(e.error.message),
                        );
                    });
                const initial = await step('initial', 3);
                assert(initial.frames > 0);
                if (!process.env.AIR_PILOT) {
                    if (backend === 'webgpu') {
                        assert(initial.giProgress?.ready);
                        assert(initial.temporal?.active);
                        assert(initial.historyAvailable);
                        assert(initial.depthInfo?.width === viewport.width);
                        for (const [key, value] of [
                            ['reflection', false],
                            ['refraction', false],
                            ['caustics', false],
                            ['gi', false],
                            ['volume', false],
                            ['waves', false],
                            ['bloom', false],
                        ]) {
                            await step(key + '-off', 3, [key, value]);
                            await step(key + '-restored', 3, [key, true]);
                        }
                        for (const channel of [
                            'scene',
                            'history',
                            'reflection',
                            'refraction',
                            'caustics',
                            'depth',
                            'gi',
                            'ui',
                        ])
                            await step('channel-' + channel, 1, ['debug', channel]);
                        await step('native-100', 8, ['debug', 'final']);
                        await step('native-67', 8, ['scale', 0.67]);
                        await step('native-50', 8, ['scale', 0.5]);
                        await step('pose-cut', 4, ['pose', 1]);
                        await step('motion', 8, ['playing', true]);
                        await step('motion-paused', 2, ['playing', false]);
                        await page.setViewportSize({ width: 364, height: 384 });
                        await page.waitForFunction(
                            () => {
                                const s = window.__airSunlit.state();
                                return s.extent[0] === 364 && s.extent[1] === 384;
                            },
                            undefined,
                            { timeout: 12000 },
                        );
                        await step('resized', 4);
                        await page.evaluate(() => window.__airSunlit.reset());
                        await step('reset', 4);
                        row.nativeErrors = await page.evaluate(() => window.__sunlitNativeErrors);
                        assert.deepEqual(row.nativeErrors, []);
                    } else {
                        assert.equal(initial.capability.native, false);
                        assert.equal(initial.capability.gi, false);
                        await step('fallback-motion', 4, ['playing', true]);
                    }
                }
                await page.evaluate(() => window.__airSunlit.close());
                row.closed = true;
            } catch (e) {
                row.failure = e.stack || String(e);
                console.error(row.failure);
                try {
                    await screenshot('failure');
                } catch {}
                try {
                    row.lastState = await page.evaluate(() => window.__airSunlit?.state());
                } catch {}
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
        console.log(JSON.stringify(result, null, 2));
    }
    for (const row of result.rows) {
        assert(!row.failure, row.failure);
        assert.deepEqual(row.errors, []);
        assert.deepEqual(row.external, []);
        assert(row.closed);
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
