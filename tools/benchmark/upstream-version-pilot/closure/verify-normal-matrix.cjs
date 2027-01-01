const fs = require('node:fs'),
    path = require('node:path'),
    os = require('node:os'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { verifySourceBinding } = require('../../../build/source-binding.cjs');
const pilot = path.resolve(__dirname, '..'),
    repo = path.resolve(pilot, '../../..'),
    assets = path.join(__dirname, 'assets');
const historical = path.join(repo, 'ai/ledgers/upstream-2026-12-31/reference-pilot.json');
const input = fs.readFileSync(path.join(assets, 'manifest.json')),
    manifest = JSON.parse(input);
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const digest = (file) => hash(fs.readFileSync(file));
const out = path.resolve(process.env.AIR_RECEIPT_DIR || path.join(repo, 'test-results/g01-version-matrix'));
const sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(repo, 'build'));
const sourceRoot = path.resolve(process.env.AIR_SOURCE_ROOT || repo);
const allowed = new Set(['r187', 'r188', 'cocosair']);
const requested = (process.env.AIR_G01_ARMS || 'r187,r188,cocosair').split(',');
assert(requested.length && requested.every((x) => allowed.has(x)) && new Set(requested).size === requested.length);
function lockVersion(arm) {
    const revision = Number(arm.slice(1)),
        dir = path.join(pilot, arm),
        root = fs.realpathSync(path.join(dir, 'node_modules/three'));
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))),
        lockFile = path.join(dir, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockFile)),
        entry = lock.packages['node_modules/three'];
    assert.equal(pkg.version, '0.' + revision + '.0');
    assert.equal(pkg.version, entry.version);
    assert.equal(entry.resolved, 'https://registry.npmjs.org/three/-/three-' + pkg.version + '.tgz');
    const [algo, base64] = entry.integrity.split('-');
    assert.equal(algo, 'sha512');
    const hex = Buffer.from(base64, 'base64').toString('hex');
    const cached = path.join(
        process.env.npm_config_cache || path.join(os.homedir(), '.npm'),
        '_cacache/content-v2/sha512',
        hex.slice(0, 2),
        hex.slice(2, 4),
        hex.slice(4),
    );
    // This is the ordinary npm ci integrity-addressed official artifact; no extra fetch.
    const archive = fs.readFileSync(cached);
    assert.equal(crypto.createHash('sha512').update(archive).digest('base64'), base64);
    return {
        arm,
        engine: 'three',
        revision,
        version: pkg.version,
        root,
        lockSha256: digest(lockFile),
        packageJsonSha256: digest(path.join(root, 'package.json')),
        officialArchiveURL: entry.resolved,
        archiveIntegrity: entry.integrity,
        archiveSha256: hash(archive),
        archiveBytes: archive.length,
    };
}
function lockCocos() {
    const entry = path.join(sdk, 'cocosair.module.js'),
        sourceBinding = verifySourceBinding(sourceRoot, entry),
        sha256 = digest(entry);
    assert(sourceBinding.matches, JSON.stringify(sourceBinding));
    if (process.env.AIR_EXPECT_SDK_SHA) assert.equal(sha256, process.env.AIR_EXPECT_SDK_SHA);
    return { arm: 'cocosair', engine: 'cocosair', sdkSha256: sha256, sourceBinding, root: sdk };
}
function contentType(file) {
    if (file.endsWith('.mjs') || file.endsWith('.js')) return 'application/javascript';
    if (file.endsWith('.gltf') || file.endsWith('.json')) return 'application/json';
    if (file.endsWith('.png')) return 'image/png';
    if (file.endsWith('.wasm')) return 'application/wasm';
    return 'application/octet-stream';
}
function validInside(root, target) {
    return (
        target.startsWith(root + path.sep) &&
        fs.existsSync(target) &&
        fs.statSync(target).isFile() &&
        fs.realpathSync(target).startsWith(root + path.sep)
    );
}
async function serverFor(binding) {
    const served = [],
        blocked = [];
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1'),
            p = url.pathname;
        if (p === '/favicon.ico') return res.writeHead(204).end();
        if (p === '/') {
            const three = binding.engine === 'three';
            const map = three
                ? '<script type="importmap">{"imports":{"three":"/engine/build/three.module.js","three/addons/":"/engine/examples/jsm/"}}</script>'
                : '';
            const html =
                '<html data-revision="' +
                (binding.revision || 'cocosair') +
                '"><meta charset="utf-8"><canvas id="GameCanvas" width="96" height="96" style="width:96px;height:96px"></canvas>' +
                map +
                '<script type="module" src="/fixture/' +
                (three ? 'three' : 'cocos') +
                '-probe.mjs"></script></html>';
            return res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html);
        }
        let file = null,
            root;
        if (p.startsWith('/assets/') && Object.hasOwn(manifest.files, p.slice(8))) {
            root = assets;
            file = path.join(root, p.slice(8));
        } else if (
            p.startsWith('/fixture/') &&
            ['shared.mjs', binding.engine === 'three' ? 'three-probe.mjs' : 'cocos-probe.mjs'].includes(p.slice(9))
        ) {
            root = __dirname;
            file = path.join(root, p.slice(9));
        } else if (
            binding.engine === 'three' &&
            (p.startsWith('/engine/build/') || p.startsWith('/engine/examples/jsm/'))
        ) {
            root = binding.root;
            file = path.resolve(root, p.slice(8));
        } else if (binding.engine === 'cocosair' && p.startsWith('/sdk/')) {
            root = fs.realpathSync(binding.root);
            file = path.resolve(root, p.slice(5));
        }
        if (!file || !validInside(root, file)) {
            blocked.push(p);
            return res.writeHead(404).end();
        }
        const bytes = fs.readFileSync(file),
            sha256 = hash(bytes);
        served.push({ path: p, sha256, bytes: bytes.length });
        if (p.startsWith('/assets/')) assert.equal(sha256, manifest.files[p.slice(8)].sha256);
        res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' }).end(bytes);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'http://127.0.0.1:' + server.address().port, served, blocked };
}
function examine(row, binding, task) {
    const expected = task.roi,
        observation = row.receipt,
        pixels = Buffer.from(observation.pixels, 'base64');
    assert.equal(pixels.length, manifest.settings.width * manifest.settings.height * 4);
    row.pixelsSha256 = hash(pixels);
    row.roi = expected.map((r) => {
        const [x, y] = r.xy,
            values = [],
            want = r[binding.engine],
            radius = manifest.settings.roiRadius;
        for (let j = y - radius; j <= y + radius; j++)
            for (let i = x - radius; i <= x + radius; i++) {
                const o = (j * manifest.settings.width + i) * 4;
                values.push([...pixels.subarray(o, o + 4)]);
            }
        const mean = want.map((_, c) => values.reduce((sum, p) => sum + p[c], 0) / values.length);
        const maxError = Math.max(...values.flatMap((p) => p.map((v, c) => Math.abs(v - want[c]))));
        return {
            name: r.name,
            xy: r.xy,
            expected: want,
            mean,
            maxError,
            pass: maxError <= manifest.settings.channelToleranceBytes,
        };
    });
    row.pngSha256 = hash(Buffer.from(observation.png, 'base64'));
    const pngName = binding.arm + '-' + task.id + '.png';
    fs.writeFileSync(path.join(out, pngName), Buffer.from(observation.png, 'base64'));
    delete observation.pixels;
    delete observation.png;
    row.png = pngName;
    const failures = [];
    const check = (yes, message) => {
        if (!yes) failures.push(message);
    };
    check(observation.closed, 'not closed');
    check(observation.errors.length === 0, 'GL errors');
    check(row.pageErrors.length === 0, 'page errors');
    check(row.externalRequests.length === 0, 'external request');
    check(row.blocked.length === 0, 'unexpected local route');
    check(observation.engine === binding.engine && observation.case === task.id, 'wrong arm/case');
    if (binding.engine === 'three') {
        check(observation.revision === String(binding.revision), 'version mismatch');
        check(observation.triangles === task.triangles && observation.calls === 1, 'actual draw topology');
        check(
            observation.settings.outputColorSpace === 'srgb' &&
                observation.settings.toneMapping === 0 &&
                observation.settings.dpr === 1,
            'wrong color settings',
        );
    } else {
        check(
            observation.meshes.length === 1 && observation.meshes[0].active && observation.meshes[0].subModels === 1,
            'actual native mesh missing',
        );
        check(observation.renderedFrames === 2 && observation.stableFrames, 'actual stable render');
        check(
            observation.settings.hdr === false && observation.settings.toneMapping === 1,
            'wrong HDR/tone mapping settings',
        );
    }
    const loaded = row.served.filter((x) => x.path.startsWith('/assets/'));
    check(
        JSON.stringify([...new Set(loaded.map((x) => x.path.slice(8)))].sort()) ===
            JSON.stringify([...task.files].sort()),
        'fixed fixture asset inventory mismatch',
    );
    for (const file of loaded)
        check(file.sha256 === manifest.files[file.path.slice(8)].sha256, 'asset fingerprint mismatch');
    check(
        row.roi.every((x) => x.pass),
        'independent ROI mismatch',
    );
    row.failures = failures;
    row.status = failures.length ? 'FAIL' : 'PASS';
}
async function main() {
    fs.mkdirSync(out, { recursive: true });
    const history = JSON.parse(fs.readFileSync(historical));
    for (const [entry, sha256] of Object.entries(history.entrySha256))
        assert.equal(digest(path.join(pilot, entry)), sha256, 'historical entry changed ' + entry);
    for (const [name, value] of Object.entries(manifest.files))
        assert.equal(digest(path.join(assets, name)), value.sha256);
    const bindings = requested.map((arm) => (arm === 'cocosair' ? lockCocos() : lockVersion(arm)));
    const servers = [];
    let browser;
    const results = {
        scope: 'trusted normal glTF fixed shared corpus, independent version/engine rows, not security review',
        historicalReceiptSha256: digest(historical),
        historicalEntrySha256: history.entrySha256,
        assetManifestSha256: hash(input),
        assetManifest: manifest,
        fixtureHashes: Object.fromEntries(
            ['shared.mjs', 'three-probe.mjs', 'cocos-probe.mjs'].map((n) => [n, digest(path.join(__dirname, n))]),
        ),
        bindings: bindings.map(({ root, ...b }) => b),
        rows: [],
    };
    try {
        for (const b of bindings) servers.push(await serverFor(b));
        assert.equal(new Set(servers.map((x) => x.origin)).size, servers.length);
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
            args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        });
        results.chromium = browser.version();
        results.softwareGpu = true;
        for (const [ix, binding] of bindings.entries()) {
            const host = servers[ix];
            for (const task of manifest.cases) {
                const ctx = await browser.newContext({ viewport: { width: 96, height: 96 }, deviceScaleFactor: 1 }),
                    page = await ctx.newPage(),
                    externalRequests = [],
                    pageErrors = [],
                    consoleErrors = [];
                const offset = host.served.length,
                    blockedStart = host.blocked.length;
                page.on('pageerror', (e) => pageErrors.push(e.message));
                page.on('console', (m) => {
                    if (m.type() === 'error') consoleErrors.push(m.text());
                });
                await page.route('**/*', (route) =>
                    route
                        .request()
                        .url()
                        .startsWith(host.origin + '/')
                        ? route.continue()
                        : (externalRequests.push(route.request().url()), route.abort()),
                );
                let row = {
                    arm: binding.arm,
                    version: binding.version ?? binding.sdkSha256,
                    case: task.id,
                    origin: host.origin,
                    fixtureAssetManifestSha256: results.assetManifestSha256,
                    externalRequests,
                    pageErrors,
                    consoleErrors,
                };
                try {
                    await page.goto(host.origin + '/?case=' + task.id);
                    await page.waitForFunction(() => !!window.g01Done || !!window.g01Error, undefined, {
                        timeout: 45000,
                    });
                    const observed = await page.evaluate(() => ({
                        receipt: window.g01Receipt,
                        error: window.g01Error,
                    }));
                    Object.assign(row, observed, {
                        served: host.served.slice(offset),
                        blocked: host.blocked.slice(blockedStart),
                    });
                    if (row.error || !row.receipt) {
                        row.status = 'FAIL';
                        row.failures = [row.error || 'missing receipt'];
                    } else examine(row, binding, task);
                } catch (e) {
                    row.status = 'FAIL';
                    row.failures = [e.stack || String(e)];
                    row.served = host.served.slice(offset);
                    row.blocked = host.blocked.slice(blockedStart);
                } finally {
                    await ctx.close();
                    row.contextClosed = true;
                }
                results.rows.push(row);
                console.error(row.arm, row.case, row.status, row.failures || []);
                fs.writeFileSync(path.join(out, 'interim.json'), JSON.stringify(results, null, 2) + '\n');
            }
        }
    } finally {
        await browser?.close();
        await Promise.all(servers.map((h) => new Promise((r) => h.server.close(r))));
        results.browserClosed = true;
        results.serversClosed = true;
        // Per-arm status only: do not average independent engines or revisions.
        results.armStatuses = Object.fromEntries(
            bindings.map((b) => [
                b.arm,
                results.rows.filter((r) => r.arm === b.arm).map((r) => ({ case: r.case, status: r.status })),
            ]),
        );
        fs.writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(results, null, 2) + '\n');
    }
    assert.equal(results.rows.length, bindings.length * manifest.cases.length);
    assert(
        results.rows.every((r) => r.status === 'PASS'),
        JSON.stringify(
            results.rows
                .filter((r) => r.status !== 'PASS')
                .map((r) => ({ arm: r.arm, case: r.case, failures: r.failures, roi: r.roi })),
        ),
    );
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
