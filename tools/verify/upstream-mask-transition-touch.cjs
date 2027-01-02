const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/mask-transition-touch'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'probe.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end(
                    '<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}#host{position:absolute;left:20px;top:30px;width:364px;height:384px}canvas{width:364px!important;height:384px!important;display:block}</style><div id="host"><canvas></canvas></div><script type="module" src="/fixture/probe.mjs"></script>',
                );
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
            const page = await browser.newPage({
                    viewport: { width: 420, height: 450 },
                    deviceScaleFactor: 2,
                    hasTouch: true,
                    isMobile: false,
                }),
                errors = [],
                external = [];
            page.on('pageerror', (e) => {
                errors.push(e.message);
                void page.evaluate((msg) => (window.transitionError = msg), e.message).catch(() => {});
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
            await page.goto(uri + '/?backend=' + backend);
            await page.waitForFunction(() => window.transitionReady || window.transitionError, undefined, {
                timeout: 30000,
            });
            const row = { backend, checks: [], errors, external };
            try {
                const cdp = await page.context().newCDPSession(page),
                    evalp = (fn, arg) => page.evaluate(fn, arg);
                const start = async (x, y, id) => {
                    const c = await evalp(([x, y]) => window.transitionProbe.client(x, y), [x, y]);
                    await cdp.send('Input.dispatchTouchEvent', {
                        type: 'touchStart',
                        touchPoints: [{ x: c.x, y: c.y, id }],
                    });
                };
                const end = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await start(0, 0, 1);
                const admitted = await evalp(() => window.transitionProbe.begin());
                await end();
                const during = await evalp(() => ({
                    state: window.transitionProbe.state(),
                    logs: window.transitionProbe.logs(),
                    raw: window.transitionProbe.raw(),
                }));
                row.checks.push({
                    name: 'trusted held touch retired during scene transition',
                    admitted,
                    ...during,
                    status:
                        admitted &&
                        during.state.inTransition &&
                        during.state.blocked > 0 &&
                        during.logs.map((l) => l.page + ':' + l.type).join(',') === 'A:touch-start,A:touch-cancel' &&
                        during.raw.some((e) => e.type === 'touchend' && e.trusted)
                            ? 'PASS'
                            : 'FAIL',
                });
                await page.waitForFunction(() => !window.transitionProbe.state().inTransition, undefined, {
                    timeout: 5000,
                });
                await evalp(() => window.transitionProbe.step());
                await start(0, 0, 2);
                await end();
                const fresh = await evalp(() => ({
                    state: window.transitionProbe.state(),
                    logs: window.transitionProbe.logs(),
                    raw: window.transitionProbe.raw(),
                }));
                row.checks.push({
                    name: 'fresh touch belongs only to B after transition',
                    ...fresh,
                    status:
                        fresh.logs.map((l) => l.page + ':' + l.type).join(',') ===
                        'A:touch-start,A:touch-cancel,B:touch-start,B:touch-end'
                            ? 'PASS'
                            : 'FAIL',
                });
                await evalp(() => window.transitionProbe.move());
                const coords = await evalp(() => [
                    window.transitionProbe.coordinate(0, 0),
                    window.transitionProbe.coordinate(90, 0),
                ]);
                await start(0, 0, 3);
                await end();
                await start(90, 0, 4);
                await end();
                const moved = await evalp(() => ({
                    state: window.transitionProbe.state(),
                    logs: window.transitionProbe.logs(),
                    raw: window.transitionProbe.raw(),
                }));
                row.checks.push({
                    name: 'camera move UI hit equals 3D ray plane and trusted touch',
                    coords,
                    ...moved,
                    status:
                        coords.every((c) => c.error < 0.01) &&
                        coords[0].hit &&
                        !coords[1].hit &&
                        moved.logs.length === fresh.logs.length + 2 &&
                        moved.logs
                            .slice(-2)
                            .map((l) => l.page + ':' + l.type)
                            .join(',') === 'B:touch-start,B:touch-end'
                            ? 'PASS'
                            : 'FAIL',
                });
                await evalp(() => window.transitionProbe.close());
            } catch (e) {
                row.error = String(e.stack || e);
            }
            rows.push(row);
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
            assert.equal(r.checks.length, 3);
            for (const c of r.checks) {
                assert.equal(c.status, 'PASS', JSON.stringify(c));
                const rect = c.state.rect;
                assert.equal(rect.x, 20);
                assert.equal(rect.y, 30);
                assert.equal(rect.width, 364);
                assert.equal(rect.height, 384);
                assert.deepEqual(c.state.canvas, [728, 768]);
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
