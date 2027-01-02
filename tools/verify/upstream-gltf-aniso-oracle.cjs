const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/gltf-aniso-oracle'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'probe.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>');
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
        const sourceBinding = require('../build/source-binding.cjs').verifySourceBinding(
            path.resolve(__dirname, '../..'),
            path.join(sdk, 'cocosair.module.js'),
        );
        if (!sourceBinding.matches) throw Error(JSON.stringify(sourceBinding));
        for (const backend of ['webgl2', 'webgpu']) {
            const page = await browser.newPage();
            const errors = [],
                external = [];
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.anisoError = msg), err.message).catch(() => {});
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
            await page.goto(uri + '/?backend=' + backend + (process.env.AIR_TEST_ENERGY === '1' ? '&energy=1' : ''));
            await page.waitForFunction(() => !!window.anisoReceipt || !!window.anisoError, undefined, {
                timeout: 180000,
            });
            const row = await page.evaluate(() => ({ receipt: window.anisoReceipt, error: window.anisoError }));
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
            const values = r.receipt.rows;
            if (process.env.AIR_TEST_ENERGY === '1') {
                assert.equal(values.length, 11);
                for (const v of values) {
                    assert.equal(v.effect, 'air-gltf-physical');
                    assert(
                        v.energy.every(Number.isFinite) &&
                            v.lit.every(Number.isFinite) &&
                            v.lit[0] > 0 &&
                            v.relative < 0.03,
                        JSON.stringify(v),
                    );
                    if (v.coat)
                        assert(
                            Math.abs(v.coatAttenuationActual - v.coatAttenuationReference) < 0.002,
                            JSON.stringify(v),
                        );
                    if (v.metallic !== 0) {
                        assert(
                            Math.abs(v.energy[2] - 1) < 0.002 && Math.abs(v.whiteEnergy - 1) < 0.03,
                            JSON.stringify(v),
                        );
                    } else {
                        assert(
                            Math.abs(v.energy[2] - 0.04) < 0.005 && v.energy[1] > 1 && v.energy[1] < 1.2,
                            JSON.stringify(v),
                        );
                    }
                }
                continue;
            }
            assert.equal(values.length, 9);
            assert(values.every((v) => v.lit.every(Number.isFinite)));
            if (process.env.AIR_EXPECT_RED === '1') {
                const x = values[0],
                    y = values[1];
                assert(x.tError > 0.5 || x.relative > 0.5, JSON.stringify(x));
                assert(
                    x.lit.every((v, i) => Math.abs(v - y.lit[i]) < 1e-5),
                    'Expected historical tangent direction ignored',
                );
            } else {
                for (const v of values.filter((v) => v.oracle)) {
                    assert(v.relative < 0.045 && v.tError < 0.025 && v.bError < 0.025, JSON.stringify(v));
                }
                const x = values[0],
                    y = values[1],
                    rot = values[2];
                assert(Math.abs(x.lit[0] - y.lit[0]) > 0.001, 'Expected real native lit tangent change');
                assert(
                    y.lit.every((v, i) => Math.abs(v - rot.lit[i]) < 0.005),
                    'Rotated explicit X equals supplied Y tangent',
                );
            }
            const zero = values[7],
                plain = values[8];
            assert(
                zero.lit.every((v, i) => Math.abs(v - plain.lit[i]) < 1e-6),
                'identity control changed',
            );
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
