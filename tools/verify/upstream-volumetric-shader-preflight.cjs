// Native compiler check of source WGSL using an already-built AIR WebGPU device.
// This is a preflight, not a claim that the final runtime source was built or rendered.
const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    { chromium } = require('playwright'),
    { buildSync } = require('esbuild');
const candidate = buildSync({
    entryPoints: [path.resolve('src/air/rendering/volumetric-particle-pipelines.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
}).outputFiles[0].text;
const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build');
const report = {
    completed: false,
    scope: 'native WGSL/pipeline preflight on existing AIR device; not final SDK nor renderer acceptance',
    candidateSha256: crypto.createHash('sha256').update(candidate).digest('hex'),
    sdkSha256: crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(sdk, 'cocosair.module.js')))
        .digest('hex'),
    errors: [],
};
(async () => {
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<canvas width="64" height="64"></canvas>');
        if (p === '/candidate.mjs') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(candidate);
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f = p.startsWith('/build/') ? path.resolve(sdk, p.slice(7)) : null;
        if (!f || !f.startsWith(sdk + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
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
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 64, height: 64 } });
        page.on('pageerror', (e) => report.errors.push(e.message));
        const origin = 'http://127.0.0.1:' + server.address().port;
        await page.route('**/*', (r) =>
            r
                .request()
                .url()
                .startsWith(origin + '/')
                ? r.continue()
                : r.abort(),
        );
        await page.goto(origin);
        report.native = await page.evaluate(async () => {
            const cc = await import('/build/cocosair.module.js'),
                candidate = await import('/candidate.mjs'),
                app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: 'webgpu' });
            const device = cc.director.root.device.nativeDevice;
            const results = [];
            for (const format of ['rgba16float', 'rgba8unorm', 'bgra8unorm']) {
                try {
                    const result = await candidate.prepareAirVolumePipelines(device, format);
                    results.push({
                        format,
                        compute: result.compute.length,
                        ray: !!result.ray,
                        composite: !!result.composite,
                    });
                } catch (e) {
                    results.push({ format, error: e.message, code: e.code });
                }
            }
            await app.close();
            return results;
        });
        report.completed = true;
        await page.close();
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
        console.log(JSON.stringify(report, null, 2));
    }
    if (report.native?.some((x) => x.error) || report.errors.length) process.exitCode = 1;
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
