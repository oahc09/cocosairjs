// Scoped real Custom pipeline deformation negative + independent authored native GPU raster.
const fs = require('node:fs'),
    http = require('node:http'),
    path = require('node:path'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..'),
    fixture = path.join(root, 'test/fixtures/u07-deformation-motion'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
    bundle = path.join(sdk, 'cocosair.module.js'),
    sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const binding = verifySourceBinding(path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || root), bundle);
assert(binding.matches, JSON.stringify(binding));
const entries = JSON.parse(fs.readFileSync(bundle + '.sources.json')).sources;
assert.deepEqual(
    entries.filter((e) => !e.path.startsWith('src/') || sha(fs.readFileSync(path.join(root, e.path))) !== e.sha256),
    [],
);
const out = process.argv[2] || 'test-results/u07-deform-plain';
fs.mkdirSync(out, { recursive: true });
const report = {
    completed: false,
    binding,
    worktreeSourceMatches: entries.length,
    bundleSha256: sha(fs.readFileSync(bundle)),
    scope: 'Native Custom WebGPU pure skin vs morph without TAA; real vertex layout observations; no pipeline alteration.',
    fixtureHashes: Object.fromEntries(
        ['geometry.mjs', 'plain-control.mjs'].map((f) => [f, sha(fs.readFileSync(path.join(fixture, f)))]),
    ),
    rows: [],
};
const routes = new Map([
    ['/fixture.mjs', path.join(fixture, 'plain-control.mjs')],
    ['/geometry.mjs', path.join(fixture, 'geometry.mjs')],
    ['/vendor/custom-effects.json', path.join(root, 'vendor/builtin-source/generated/custom-effects.json')],
    ['/vendor/custom-layout.bin', path.join(root, 'vendor/builtin-source/generated/custom-layout.bin')],
]);
const server = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://localhost').pathname;
    if (p === '/') {
        r.writeHead(200, { 'Content-Type': 'text/html' }).end(
            '<!doctype html><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="384" height="256"></canvas></div></div><script type="module">import("/fixture.mjs").catch(e=>{window.deformationError=String(e.stack||e);window.deformationResult??={rows:[],masks:[],shots:{}};})</script>',
        );
        return;
    }
    let f = routes.get(p);
    if (p.startsWith('/build/')) {
        f = path.resolve(sdk, p.slice(7));
        if (!f.startsWith(sdk + path.sep)) f = null;
    }
    if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
        r.writeHead(404).end();
        return;
    }
    r.writeHead(200, {
        'Content-Type': f.endsWith('.json')
            ? 'application/json'
            : f.endsWith('.bin')
              ? 'application/octet-stream'
              : f.endsWith('.wasm')
                ? 'application/wasm'
                : 'text/javascript',
    });
    fs.createReadStream(f).pipe(r);
});
function compare(a, b) {
    let intersection = 0,
        union = 0,
        changed = 0;
    for (let i = 0; i < a.length; i++) {
        if (a[i] || b[i]) union++;
        if (a[i] && b[i]) intersection++;
        if (a[i] !== b[i]) changed++;
    }
    return { intersection, union, iou: intersection / union, changed };
}
async function main() {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port,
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
    report.browser = browser.version();
    try {
        for (const kind of process.env.AIR_DEFORM_ONLY ? [process.env.AIR_DEFORM_ONLY] : ['morph', 'skin']) {
            const page = await browser.newPage({ viewport: { width: 384, height: 256 }, deviceScaleFactor: 1 }),
                run = { kind, errors: [], external: [] };
            report.rows.push(run);
            page.on('pageerror', (e) => {
                run.errors.push(e.message);
                console.error(e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    run.errors.push(m.text());
                    console.error(m.text().slice(0, 1000));
                }
            });
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(origin + '/')
                    ? r.continue()
                    : (run.external.push(r.request().url()), r.abort()),
            );
            try {
                await page.goto(origin + '/?kind=' + kind);
                await page.waitForFunction(() => window.deformationReady || window.deformationError, undefined, {
                    timeout: 45000,
                });
                Object.assign(run, await page.evaluate(() => window.deformationResult));
                const error = await page.evaluate(() => window.deformationError);
                if (error) throw Error(error);
                const shots = run.shots;
                delete run.shots;
                run.frames = [];
                for (const [label, data] of Object.entries(shots)) {
                    const buf = Buffer.from(data.split(',')[1], 'base64'),
                        file = kind + '-' + label + '.png';
                    fs.writeFileSync(path.join(out, file), buf);
                    run.frames.push({ label, file, sha256: sha(buf) });
                }
                const [a, b] = run.rows;
                assert.deepEqual(run.external, []);
                assert.deepEqual(a.world, b.world);
                assert.equal(run.temporalEnabled, false);
                run.actualDeformation = compare(run.masks[0], run.masks[1]);
                run.highLocations = run.observed.flatMap((p) =>
                    p.buffers.flatMap((b) => b.attributes.filter((a) => a.shaderLocation >= run.limit)),
                );
                run.highShaderInputs = run.rows[0].shaderInputs
                    .flat(2)
                    .flatMap((s) => s.attributes.filter((a) => a.location >= run.limit));
                if (kind === 'morph') {
                    assert.equal(run.validation, null);
                    assert(a.maskCount > 100 && b.maskCount > 100 && run.actualDeformation.changed > 100);
                } else {
                    assert.equal(a.rendererModel, 'SkinningModel');
                    assert.deepEqual(a.joint, [0, 0, 0]);
                    assert(Math.abs(b.joint[0] - 0.45) < 1e-5);
                    assert(!a.hasMorph);
                }
                console.error(kind, {
                    validation: run.validation,
                    masks: [a.maskCount, b.maskCount],
                    highLocations: run.highLocations,
                    highShaderInputs: run.highShaderInputs,
                });
                if (
                    run.validation ||
                    !(a.maskCount > 100 && b.maskCount > 100 && run.actualDeformation.changed > 100)
                ) {
                    run.failure = 'Native validation or absent deformed geometry';
                    report.failures = (report.failures || 0) + 1;
                }
            } catch (e) {
                run.failure = String(e.stack || e);
                report.failures = (report.failures || 0) + 1;
            } finally {
                await page.close();
            }
        }
        report.completed = !report.failures;
    } finally {
        await browser.close();
        await new Promise((r) => server.close(r));
        fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
    }
    if (!report.completed) process.exitCode = 1;
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
