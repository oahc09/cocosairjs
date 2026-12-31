const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright'),
    { verifySourceBinding } = require('../build/source-binding.cjs'),
    { integral } = require('../../test/fixtures/u11-white-furnace/oracle.cjs');
const root = path.resolve(__dirname, '../..'),
    fixture = path.join(root, 'test/fixtures/u11-white-furnace'),
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    bundle = path.join(sdk, 'cocosair.module.js'),
    sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const binding = verifySourceBinding(path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || root), bundle);
assert(binding.matches, JSON.stringify(binding));
const sources = JSON.parse(fs.readFileSync(bundle + '.sources.json')).sources;
assert.deepEqual(
    sources.filter((e) => !e.path.startsWith('src/') || sha(fs.readFileSync(path.join(root, e.path))) !== e.sha256),
    [],
);
const out = process.argv[2] || 'u11-white-furnace-receipt.json';
const report = {
    completed: false,
    acceptance: false,
    binding,
    worktreeSourceMatches: sources.length,
    bundleSha256: sha(fs.readFileSync(bundle)),
    scope: 'Actual uniform-white native cube IBL without directional or point irradiance, independently calibrated linear RGBA16F. Software GPU, no physical performance or spectral certification. White metal target for all-orders scattering is 1 ± 5%; default single-scatter path is separately measured, not silently changed. Opt-in directGGXMultiscatter is not an IBL option.',
    runs: [],
    fixtureHashes: Object.fromEntries(
        ['probe.mjs', 'oracle.cjs', 'plane.gltf'].map((f) => [f, sha(fs.readFileSync(path.join(fixture, f)))]),
    ),
};
const server = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://localhost').pathname;
    if (p === '/') {
        r.writeHead(200, { 'Content-Type': 'text/html' }).end(
            '<canvas width="65" height="65"></canvas><script type="module" src="/fixture/probe.mjs"></script>',
        );
        return;
    }
    if (p === '/favicon.ico') {
        r.writeHead(204).end();
        return;
    }
    const base = p.startsWith('/build/') ? sdk : p.startsWith('/fixture/') ? fixture : null;
    if (!base) {
        r.writeHead(404).end();
        return;
    }
    const f = path.resolve(base, p.slice(base === sdk ? 7 : 9));
    if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
        r.writeHead(404).end();
        return;
    }
    r.writeHead(200, {
        'Content-Type': f.endsWith('.gltf')
            ? 'application/json'
            : f.endsWith('.wasm')
              ? 'application/wasm'
              : 'text/javascript',
    });
    fs.createReadStream(f).pipe(r);
});
async function main() {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({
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
    const cache = new Map(),
        errors = [];
    try {
        for (const backend of process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgl2', 'webgpu']) {
            const page = await browser.newPage({ viewport: { width: 65, height: 65 }, deviceScaleFactor: 1 }),
                run = { backend, errors: [], external: [] };
            report.runs.push(run);
            page.on('pageerror', (e) => {
                run.errors.push(e.message);
                console.error(e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    run.errors.push(m.text());
                    console.error(m.text().slice(0, 900));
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
                await page.goto(origin + '/?backend=' + backend);
                await page.waitForFunction(() => window.furnaceReady || window.furnaceFailure, undefined, {
                    timeout: 200000,
                });
                Object.assign(run, await page.evaluate(() => window.furnaceResult || window.furnacePartial));
                const setupError = await page.evaluate(() => window.furnaceFailure);
                if (setupError) throw Error(setupError);
                assert.equal(run.directIlluminance, 0);
                assert.equal(run.ambientIlluminance, 1);
                assert.deepEqual(run.ambientSky, [1, 1, 1]);
                assert.deepEqual(run.ambientGround, [1, 1, 1]);
                assert.deepEqual(run.errors, []);
                assert.deepEqual(run.external, []);
                const maxRgb = (a) => Math.max(...a.slice(0, 3).map(Math.abs));
                for (const c of run.controls) {
                    assert(maxRgb(c.blackEnv) < 0.002);
                    assert(maxRgb(c.disabled) < 0.002);
                    assert(c.whiteEnv[0] > 0.1);
                    assert.deepEqual(c.restored, c.whiteEnv);
                    assert(Math.abs(c.diffuseOnly[0] - 1) < 0.006, 'unit Lambert calibration must return 1');
                }
                for (const row of run.rows) {
                    const key = [row.roughness, row.metal, row.anisotropy, row.nv, row.az].join(':');
                    if (!cache.has(key)) {
                        const a = integral(row.roughness, row.metal, row.anisotropy, row.nv, row.az, 65536),
                            b = integral(row.roughness, row.metal, row.anisotropy, row.nv, row.az);
                        cache.set(key, { ...b, convergence: Math.abs(a.singleSpec - b.singleSpec) });
                    }
                    row.oracle = cache.get(key);
                    row.measured = row.linear[0];
                    row.whiteError = row.metal === 1 ? Math.abs(row.measured - 1) : null;
                    row.singleScatterError = row.metal === 1 ? Math.abs(row.measured - row.oracle.singleSpec) : null;
                }
                const quality = run.rows.filter((r) => r.quality),
                    defaults = run.rows.filter((r) => !r.quality);
                run.directOptionIBLChanges = quality.map((r) => {
                    const d = defaults.find(
                        (x) =>
                            x.roughness === r.roughness &&
                            x.metal === r.metal &&
                            x.anisotropy === r.anisotropy &&
                            x.nv === r.nv &&
                            x.az === r.az,
                    );
                    return {
                        case: [r.roughness, r.metal, r.anisotropy, r.nv, r.az],
                        delta: Math.max(...r.linear.slice(0, 3).map((x, i) => Math.abs(x - d.linear[i]))),
                    };
                });
                run.whiteMetal = {
                    default: defaults
                        .filter((r) => r.metal === 1)
                        .map((r) => ({
                            rough: r.roughness,
                            aniso: r.anisotropy,
                            nv: r.nv,
                            az: r.az,
                            measured: r.measured,
                            oracle: r.oracle.singleSpec,
                            error: r.whiteError,
                        })),
                    explicitDirect: quality
                        .filter((r) => r.metal === 1)
                        .map((r) => ({
                            rough: r.roughness,
                            aniso: r.anisotropy,
                            nv: r.nv,
                            az: r.az,
                            measured: r.measured,
                            oracle: r.oracle.singleSpec,
                            error: r.whiteError,
                        })),
                };
                run.actualPass = true;
                run.furnaceWithin5 = quality.filter((r) => r.metal === 1).every((r) => r.whiteError <= 0.05);
                console.error(backend, 'measured', run.rows.length, 'white-furnace <=5%', run.furnaceWithin5);
            } catch (e) {
                run.failure = String(e.stack || e);
                throw e;
            } finally {
                await page.close();
            }
        }
        report.completed = true;
        report.acceptance = report.runs.every((r) => r.furnaceWithin5);
        if (!report.acceptance) process.exitCode = 2; // a real measured RED, different from harness failure.
    } finally {
        await browser.close();
        await new Promise((r) => server.close(r));
        fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
    server.close();
});
