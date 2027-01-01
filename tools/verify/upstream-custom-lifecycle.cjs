// Verify the two actual Custom Gallery applications' ordinary (not step) lifecycle.
// Uses the same contract validator as the official evidence campaign.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const { prepareCustomPipelineWorkspace, relative: customAssets } = require('./upstream-custom-pipeline-workspace.cjs');
const { validateLifecycleReport } = require('./example-evidence-campaign.cjs');
const root = path.resolve(__dirname, '../..');
const sdk = path.join(root, 'build');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const types = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.mjs': 'application/javascript',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
    '.bin': 'application/octet-stream',
};
const targets = ['multi-camera-depth-ao', 'sunlit-water-laboratory'];
function image(bytes) {
    const p = PNG.sync.read(bytes);
    const colors = new Set();
    let lit = 0;
    for (let i = 0; i < p.data.length; i += 4) {
        const [r, g, b, a] = p.data.subarray(i, i + 4);
        if (a > 0 && Math.max(r, g, b) > 16) lit++;
        colors.add((r << 16) | (g << 8) | b);
    }
    return {
        sha256: sha(bytes),
        width: p.width,
        height: p.height,
        litRatio: lit / (p.width * p.height),
        colors: colors.size,
    };
}
async function main() {
    const binding = verifySourceBinding(root, path.join(sdk, 'cocosair.module.js'));
    assert(binding.matches, JSON.stringify(binding));
    const out = process.env.AIR_RECEIPT_PNG_DIR;
    if (out) fs.mkdirSync(out, { recursive: true });
    const report = { binding, sdkSha256: sha(fs.readFileSync(path.join(sdk, 'cocosair.module.js'))), rows: [] };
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
    report.chromium = browser.version();
    try {
        for (const id of targets.filter((id) => !process.env.AIR_S25_TARGET || id === process.env.AIR_S25_TARGET)) {
            const stage = prepareCustomPipelineWorkspace(root, id);
            const prefix = 'examples/' + id + '/';
            const server = http.createServer((req, res) => {
                const rel = new URL(req.url, 'http://localhost').pathname.slice(1);
                if (!(
                    rel.startsWith(prefix) ||
                    rel.startsWith(customAssets + '/') ||
                    rel === 'examples/shared/asset-lifecycle.js' ||
                    rel.startsWith('build/')
                ))
                    return res.writeHead(404).end();
                const base = rel.startsWith('build/') ? sdk : stage.serveRoot;
                const file = path.resolve(
                    base,
                    rel.startsWith('build/') ? rel.slice(6) : rel.endsWith('/') ? rel + 'index.html' : rel,
                );
                if (!file.startsWith(base + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
                    return res.writeHead(404).end();
                res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
                fs.createReadStream(file).pipe(res);
            });
            await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
            const origin = 'http://127.0.0.1:' + server.address().port;
            try {
                for (const backend of ['webgl2', 'webgpu'].filter(
                    (id) => !process.env.AIR_S25_BACKEND || id === process.env.AIR_S25_BACKEND,
                )) {
                    const page = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });
                    const row = { id, backend, workspace: stage.receipt, errors: [], failedRequests: [], pictures: [] };
                    report.rows.push(row);
                    page.on('pageerror', (e) => row.errors.push(e.message));
                    page.on('console', (m) => {
                        if (m.type() === 'error') row.errors.push(m.text());
                    });
                    page.on('response', (r) => {
                        if (r.status() >= 400) row.failedRequests.push(r.url() + ' ' + r.status());
                    });
                    await page.route('**/*', (route) =>
                        route
                            .request()
                            .url()
                            .startsWith(origin + '/') || route.request().url().startsWith('data:')
                            ? route.continue()
                            : route.abort(),
                    );
                    const camera = id === targets[0];
                    async function screenshot(name) {
                        const png = await page.locator('#GameCanvas').screenshot();
                        row.pictures.push({ name, ...image(png) });
                        if (out) fs.writeFileSync(path.join(out, id + '-' + backend + '-' + name + '.png'), png);
                    }
                    try {
                        // Ordinary engine loop; no deterministic steps or private queue flush.
                        await page.goto(origin + '/' + prefix + '?renderer=' + backend);
                        await page.waitForFunction(
                            camera
                                ? () =>
                                      window.__lifecycleHold?.() > 0 &&
                                      window.__cameraLaboratory?.receipt().forward.every((x) => x === 1)
                                : () => window.__lifecycleHold?.() > 0 && window.__airSunlit?.state().frames > 2,
                            undefined,
                            { timeout: 60000 },
                        );
                        await page.evaluate(async (camera) => {
                            const lab = camera ? window.__cameraLaboratory : window.__airSunlit;
                            window.__lifeNativeErrors = [];
                            const device = camera ? lab.device.nativeDevice : lab.device;
                            device?.addEventListener('uncapturederror', (e) =>
                                window.__lifeNativeErrors.push(e.error.message),
                            );
                            if (camera) lab.set('shape', 1);
                            else await lab.set('pose', 1);
                        }, camera);
                        async function settleVisible() {
                            const frames = Number(process.env.AIR_S25_SETTLE_FRAMES || 0);
                            if (!camera && backend === 'webgpu' && frames > 0) {
                                const start = await page.evaluate(() => window.__airSunlit.state().frames);
                                await page.waitForFunction(
                                    (n) => window.__airSunlit.state().frames >= n,
                                    start + frames,
                                    { timeout: 120000 },
                                );
                            } else await new Promise((r) => setTimeout(r, 400));
                        }
                        await settleVisible();
                        const readState = camera
                            ? () => window.__cameraLaboratory.receipt()
                            : () => window.__airSunlit.state();
                        row.before = await page.evaluate(readState);
                        row.held = await page.evaluate(() => window.__lifecycleHold());
                        await screenshot('before');
                        row.contract = await page.evaluate(() => window.__lifecycle());
                        validateLifecycleReport(row.contract);
                        assert.equal(row.contract.held, row.held);
                        assert.deepEqual(
                            row.contract.observations.released.map((x) => x.name),
                            row.contract.observations.reacquired.map((x) => x.name),
                        );
                        assert(row.contract.observations.released.length >= 3);
                        const repeat = await page.evaluate(() => window.__lifecycle());
                        assert.equal(repeat.runs, 2);
                        assert.deepEqual(repeat.observations, row.contract.observations);
                        assert.deepEqual(repeat.settlement, row.contract.settlement);
                        await settleVisible();
                        row.after = await page.evaluate(readState);
                        assert.equal(camera ? row.after.shape : row.after.pose, 1);
                        if (camera) assert.deepEqual(row.after.forward, [1, 1]);
                        else assert.equal(row.after.layoutCount, row.before.layoutCount);
                        await screenshot('after');
                        assert(
                            row.pictures.every((p) => p.litRatio > 0.01 && p.colors > 20),
                            JSON.stringify(row.pictures),
                        );
                        if (camera || backend === 'webgl2')
                            assert.equal(row.pictures[0].sha256, row.pictures[1].sha256);
                        if (!camera && backend === 'webgpu') {
                            assert.equal(row.before.giProgress?.ready, true);
                            assert.deepEqual(row.after.giProgress, row.before.giProgress);
                            assert.equal(row.after.temporal.active, row.before.temporal.active);
                            assert.equal(row.after.time, row.before.time);
                        }
                        row.nativeErrors = await page.evaluate(() => window.__lifeNativeErrors);
                        assert.deepEqual(row.nativeErrors, []);
                        await page.evaluate(
                            (camera) => (camera ? window.__cameraLaboratory.close() : window.__airSunlit.close()),
                            camera,
                        );
                        row.closed = true;
                        assert.equal(await page.evaluate(() => window.__lifecycleHold()), 0);
                        assert.deepEqual(row.errors, []);
                        assert.deepEqual(row.failedRequests, []);
                    } catch (e) {
                        row.failure = e.stack || String(e);
                    } finally {
                        await page.close();
                    }
                }
            } finally {
                await new Promise((resolve) => server.close(resolve));
            }
        }
    } finally {
        await browser.close();
        console.log(JSON.stringify(report, null, 2));
    }
    if (report.rows.some((r) => r.failure)) process.exitCode = 1;
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
