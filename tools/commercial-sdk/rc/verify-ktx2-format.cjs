const fs = require('fs'),
    path = require('path'),
    http = require('http'),
    { chromium } = require('playwright'),
    { createHash } = require('crypto'); // Explicitly supplied local tools and offline SDK. The verifier never fetches or installs a tool or fixture.
const [product, manifest, pin, kbin, directory] = process.argv.slice(2);
if (process.argv.length !== 7 || !process.env.CHROME)
    throw Error(
        'Usage: CHROME=<sandboxed chromium> node verify-ktx2-format.cjs <installed-sdk> <sdk-release.json> <reviewed-sha256> <Khronos-v4.4.2-bin-directory> <new-output>',
    );
const here = path.resolve(directory),
    sdk = path.resolve(product, 'build');
const { execFileSync } = require('node:child_process'),
    { PNG } = require('pngjs');
async function author() {
    const { readProfile, verifyInstallation } = await import('../cli/release-profile.mjs');
    verifyInstallation(path.resolve(product), readProfile(manifest, pin));
    const toktx = path.resolve(kbin, 'toktx'),
        ktx = path.resolve(kbin, 'ktx');
    for (const tool of [toktx, ktx]) {
        const output = require('node:child_process').spawnSync(tool, ['--version'], { encoding: 'utf8' });
        if (output.status !== 0 || !/(?:^|\s)v4\.4\.2(?:\s|$)/.test(String(output.stdout) + String(output.stderr)))
            throw Error('Expected approved Khronos v4.4.2 executable');
    }
    fs.mkdirSync(here);
    const p = new PNG({ width: 32, height: 32 }),
        colors = [
            [244, 28, 63],
            [34, 220, 54],
            [22, 68, 230],
            [243, 218, 42],
        ];
    for (let y = 0; y < 32; y++)
        for (let x = 0; x < 32; x++)
            p.data.set([...colors[(y >= 16 ? 2 : 0) + (x >= 16 ? 1 : 0)], 255], (y * 32 + x) * 4);
    fs.writeFileSync(here + '/checker.png', PNG.sync.write(p));
    const t = performance.now();
    execFileSync(toktx, [
        '--t2',
        '--encode',
        'uastc',
        '--assign_oetf',
        'srgb',
        here + '/checker.ktx2',
        here + '/checker.png',
    ]);
    fs.writeFileSync(here + '/encode-ms.txt', String(performance.now() - t));
    execFileSync(ktx, ['validate', here + '/checker.ktx2']);
}
const files = {
    '/sdk.js': sdk + '/npm/cocosair.module.js',
    '/basis_transcoder.js': sdk + '/gltf-decoders/basis/basis_transcoder.js',
    '/basis_transcoder.wasm': sdk + '/gltf-decoders/basis/basis_transcoder.wasm',
    '/checker.ktx2': here + '/checker.ktx2',
    '/checker.png': here + '/checker.png',
};
const s = http.createServer((q, r) => {
    if (q.url === '/') {
        r.setHeader('content-type', 'text/html');
        return r.end('<canvas width=32 height=32 id=c></canvas>');
    }
    const f = files[q.url];
    if (!f) {
        r.statusCode = 404;
        return r.end();
    }
    r.setHeader(
        'content-type',
        q.url.endsWith('.wasm')
            ? 'application/wasm'
            : q.url.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream',
    );
    fs.createReadStream(f).pipe(r);
});
(async () => {
    let b;
    try {
        await author();
        await new Promise((r) => s.listen(0, '127.0.0.1', r));
        const base = 'http://127.0.0.1:' + s.address().port;
        b = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const p = await b.newPage();
        await p.route('**/*', (r) =>
            r
                .request()
                .url()
                .startsWith(base + '/')
                ? r.continue()
                : r.abort(),
        );
        await p.goto(base);
        await p.addScriptTag({ url: base + '/basis_transcoder.js' });
        const r = await p.evaluate(async () => {
            const m = await import('/sdk.js'),
                raw = await (await fetch('/checker.ktx2')).arrayBuffer(),
                trans = m.createKTX2Transcoder(() => window.BASIS({ locateFile: (f) => '/' + f }));
            let invalid = null;
            try {
                await trans.transcode(new ArrayBuffer(0), ['RGBA8']);
            } catch (e) {
                invalid = e.code || e.message;
            }
            if (invalid !== 'GLTF_DECODE_FAILED') throw Error('Empty input diagnostic: ' + invalid);
            const t = performance.now(),
                img = await trans.transcode(raw, ['RGBA8']),
                ms = performance.now() - t;
            if (img.width !== 32 || img.height !== 32 || img.compressed || img.data.length !== 4096)
                throw Error('Bad actual decoded texture');
            const orig = await createImageBitmap(await (await fetch('/checker.png')).blob(), {
                    colorSpaceConversion: 'none',
                }),
                ctx = document.querySelector('#c').getContext('2d', { willReadFrequently: true });
            ctx.drawImage(orig, 0, 0);
            const ref = ctx.getImageData(0, 0, 32, 32).data;
            let sum = 0,
                peak = 0;
            for (let i = 0; i < 4096; i++) {
                const e = Math.abs(ref[i] - img.data[i]);
                sum += e;
                peak = Math.max(peak, e);
            }
            if (peak > 8) throw Error('Unexpected color error ' + peak);
            ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), 32, 32), 0, 0);
            return {
                invalid,
                width: img.width,
                height: img.height,
                inputBytes: raw.byteLength,
                decodedBytes: img.data.length,
                maxChannelDifference: peak,
                meanChannelDifference: sum / 4096,
                transcodeMs: ms,
                format: img.format,
            };
        });
        await p.locator('#c').screenshot({ path: here + '/decoded.png' });
        let sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
        Object.assign(r, {
            scope: 'Authored texture -> Khronos UASTC -> SDK Basis WASM -> Canvas2D readback, not a finished GPU material.',
            encodeMs: Number(fs.readFileSync(here + '/encode-ms.txt')),
            sourcePngBytes: fs.statSync(files['/checker.png']).size,
            sourcePngSha256: sha(files['/checker.png']),
            ktxSha256: sha(files['/checker.ktx2']),
            sdkSha256: sha(files['/sdk.js']),
            wasmSha256: sha(files['/basis_transcoder.wasm']),
            toolVersion: 'v4.4.2',
            toolBinarySHA256: sha(path.resolve(kbin, 'toktx')),
            sdkManifestPin: pin,
        });
        fs.writeFileSync(here + '/receipt.json', JSON.stringify(r, null, 2) + '\n');
        console.log(JSON.stringify(r));
    } finally {
        await b?.close();
        s.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
