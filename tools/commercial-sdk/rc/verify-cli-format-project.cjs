// A real installed CLI's verified output contains the concrete resource formats, not merely file-name acceptance.
const fs = require('fs'),
    assert = require('node:assert/strict'),
    { spawn } = require('node:child_process'),
    { once } = require('node:events'),
    { chromium } = require('playwright');
const [cli, built, manifest, pin, output, mode = 'full'] = process.argv.slice(2);
(async () => {
    const server = spawn(process.execPath, [cli, 'serve', built, '0', '--release', manifest, pin], {
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    const exit = once(server, 'exit');
    let browser;
    try {
        const url = await Promise.race([
            once(server.stdout, 'data').then(([d]) => d.toString().trim()),
            exit.then(([c]) => {
                throw Error('server ' + c);
            }),
        ]);
        assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const p = await browser.newPage({ viewport: { width: 400, height: 200 } });
        const served = {},
            errors = [];
        p.on('response', (r) => {
            if (r.url().startsWith(url + 'assets/'))
                served[r.url().slice(url.length)] = { status: r.status(), mime: r.headers()['content-type'] };
        });
        p.on('pageerror', (e) => {
            errors.push(String(e));
            console.error('PAGE', e.message);
        });
        await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        const firstError = once(p, 'pageerror').then(([error]) => ({ error: String(error), stack: error.stack }));
        await p.goto(url);
        const outcome = await Promise.race([
            p.waitForFunction(() => window.ready === true, null, { timeout: 45000 }).then(() => ({ ready: true })),
            firstError,
        ]);
        if (mode === 'blocked') {
            assert(outcome.error?.includes('unsafe-eval'));
            fs.writeFileSync(
                output + '.json',
                JSON.stringify(
                    {
                        scope: 'Strict existing CLI CSP; decoder initialization blocked and not signed',
                        outcome,
                        served,
                    },
                    null,
                    2,
                ) + '\n',
                { flag: 'wx' },
            );
            return;
        }
        assert(outcome.ready, outcome.error);

        const r = await p.evaluate(() => window.result);
        assert.deepEqual(r.atlasFrames, [16, 16]);
        assert.deepEqual(r.vertices, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
        if (mode === 'transport') {
            assert.deepEqual(r.ktx2Transport, [
                1280,
                'b41770d69de232d4534a03931339ac5d8cc47a4df1430dc748aeab4fab4f5279',
            ]);
        } else assert.deepEqual(r.ktx2, [32, 32, 4096, 0]);
        for (const [n, m] of [
            ['atlas.atlas', 'text/plain;charset=utf-8'],
            ['font.fnt', 'text/plain;charset=utf-8'],
            ['triangle.gltf', 'model/gltf+json'],
            ['checker.ktx2', 'image/ktx2'],
            ['basis_transcoder.wasm', 'application/wasm'],
            ['tri.bin', 'application/octet-stream'],
        ]) {
            assert.equal(served['assets/' + n]?.status, 200);
            assert.equal(served['assets/' + n]?.mime, m);
        }
        assert.deepEqual(errors, []);
        await p.screenshot({ path: output + '.png' });
        fs.writeFileSync(
            output + '.json',
            JSON.stringify(
                {
                    scope:
                        mode === 'transport'
                            ? 'True strict CLI build: Atlas/font/glTF actual native loads, KTX2 raw delivery only; decode blocked in separate strict test'
                            : 'True packaged CLI output, actual SDK assets and native browser loads; software WebGL2 only',
                    result: r,
                    served,
                    errors,
                },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    } finally {
        if (browser) await browser.close();
        server.kill();
        await exit;
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
