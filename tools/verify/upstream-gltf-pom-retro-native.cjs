const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/gltf-pom-retro'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'native.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/native.mjs"></script>');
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
            page.on('console', m => { if (m.type()==='error'||m.type()==='warning') console.error(backend,m.type(),m.text().slice(0,500)); });
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.pomRetroError = msg), err.message).catch(() => {});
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
            await page.waitForFunction(() => !!window.pomRetroReceipt || !!window.pomRetroError, undefined, {
                timeout: 180000,
            });
            const row = await page.evaluate(() => ({ receipt: window.pomRetroReceipt, error: window.pomRetroError }));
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
            const rows=r.receipt.rows,find=n=>rows.find(v=>v.name===n);
            assert.equal(rows.length,18);
            assert.deepEqual(find('pom-no-extension').lit,find('pom-disabled').lit,'POM scale 0 preserves baseline');
            assert.deepEqual(find('retro-no-extension').lit,find('retro-default').lit,'retro 0 preserves baseline');
            for(const row of rows) {
              assert(row.lit.every(Number.isFinite) && row.lit[3]>0, JSON.stringify(row));
              if(row.kind==='pom'&&row.scale>0) {
                assert(row.trace.every(Number.isFinite),JSON.stringify(row));
                assert(Math.hypot(row.trace[0]-row.oracle.uv[0],row.trace[1]-row.oracle.uv[1],row.trace[2]-row.oracle.depth)<.008,JSON.stringify(row));
                assert(Math.abs(row.color[0]-row.oracle.color)<.012,JSON.stringify(row));
                assert(Math.abs(row.trace[3]-row.color[3])<.001,JSON.stringify(row));
              }
              if(row.kind==='retro'&&row.factor>0) {
                assert(Math.abs(row.raw[1]-row.oracle.w)<.002,JSON.stringify(row));
                assert(Math.abs(row.raw[0]-row.oracle.brdf)/Math.max(row.oracle.brdf,1e-5)<.025,JSON.stringify(row));
              }
            }
            assert(find('retro-aligned').raw[0]>find('retro-mirror').raw[0]*8);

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
