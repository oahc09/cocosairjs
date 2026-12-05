const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { launchOptions } = require('../browser-engines.cjs');
const { verifySourceBinding } = require('../../build/source-binding.cjs');
const { container, geometry, texture } = require('./fixture.cjs');

const root = path.resolve(__dirname, '../../..');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const html = Buffer.from(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:," />
<style>body{margin:0}canvas{display:block;width:480px;height:320px}</style>
<div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas"></canvas></div></div><script type="module" src="/scene.mjs"></script>`);
const scene = fs.readFileSync(path.join(__dirname, 'scene.mjs'));

function roi(png, left, right, primary) {
    const { width, height, data } = PNG.sync.read(png);
    assert.deepEqual([width, height], [480, 320]);
    const rows = [];
    let pixels = 0;
    let ySum = 0;
    const levels = new Set();
    for (let y = 40; y < 280; y++) {
        rows.push(data.subarray((y * width + left) * 4, (y * width + right) * 4));
        for (let x = left; x < right; x++) {
            const pixel = data.subarray((y * width + x) * 4, (y * width + x + 1) * 4);
            if (pixel[primary] > 75 && [0, 1, 2].every((c) => c === primary || pixel[primary] > pixel[c] * 2)) {
                pixels++;
                ySum += y;
                levels.add(pixel[primary]);
            }
        }
    }
    return {
        sha256: sha(Buffer.concat(rows)),
        pixels,
        y: pixels ? ySum / pixels : null,
        levels: [...levels].sort((a, b) => a - b),
    };
}

async function main() {
    const sdkArg = process.argv.find((s) => s.startsWith('--bundle='))?.slice(9);
    const outArg = process.argv.find((s) => s.startsWith('--out='))?.slice(6);
    assert(sdkArg && outArg && process.argv.length === 4, 'Use --bundle=<fresh SDK ESM> --out=<new directory>');
    const bundle = path.resolve(root, sdkArg);
    const out = path.resolve(outArg);
    const source = verifySourceBinding(root, bundle);
    assert(source.matches, source.reason ?? JSON.stringify(source));
    const sdk = fs.readFileSync(bundle);
    fs.mkdirSync(out);

    const held = new Map();
    const requests = [];
    const served = {
        '/': ['text/html', html],
        '/sdk.mjs': ['text/javascript', sdk],
        '/scene.mjs': ['text/javascript', scene],
        '/owned.gltf': ['model/gltf+json', container],
        '/owned.bin': ['application/octet-stream', geometry],
        '/owned.png': ['image/png', texture],
    };
    const server = http.createServer((req, res) => {
        const route = new URL(req.url, 'http://loopback').pathname;
        const payload = Object.hasOwn(served, route) ? served[route] : null;
        if (!payload || req.method !== 'GET') return res.writeHead(404).end();
        const tag = req.headers['x-air-ownership-fixture'] ?? null;
        const row = { route, tag, completed: false, closed: false };
        requests.push(row);
        res.on('finish', () => {
            row.completed = true;
        });
        res.on('close', () => {
            row.closed = true;
        });
        const [type, bytes] = payload;
        const send = () =>
            res
                .writeHead(200, {
                    'Content-Type': type,
                    'Cache-Control': 'no-store',
                    'Content-Length': bytes.length,
                })
                .end(bytes);
        if (route === '/owned.bin') {
            if (!['A', 'B', 'C', 'D'].includes(tag) || held.has(tag))
                return res.writeHead(400).end('Unexpected BIN request');
            held.set(tag, send);
        } else send();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
        browser = await chromium.launch({ ...launchOptions('chromium'), headless: true, chromiumSandbox: true });
        const page = await browser.newPage({ viewport: { width: 480, height: 320 }, deviceScaleFactor: 1 });
        const errors = [];
        const negatives = [];
        page.on('pageerror', (e) => {
            errors.push(String(e));
            console.error(String(e));
        });
        page.on('response', (r) => {
            if (r.status() >= 400) negatives.push([r.status(), r.url()]);
        });
        const sdkResponse = page.waitForResponse((r) => r.url() === origin + '/sdk.mjs');
        await page.goto(origin);
        assert.equal(sha(await (await sdkResponse).body()), sha(sdk), 'actual HTTP SDK identity');
        await page.waitForFunction(() => window.ownership, null, { timeout: 15000 });
        const action = (method, ...args) =>
            page.evaluate(([method, args]) => window.ownership[method](...args), [method, args]);
        const wait = async (f, message) => {
            for (let i = 0; i < 300; i++) {
                if (f()) return;
                await sleep(20);
            }
            throw Error(message + ': ' + JSON.stringify({ requests, negatives, errors }));
        };
        await Promise.all([action('begin', 'A'), action('begin', 'B')]);
        await wait(() => held.has('A') && held.has('B'), 'both same-URL BIN requests must overlap');
        assert.equal(await action('abort', 'A'), 'AbortError');
        const canceled = requests.find((r) => r.route === '/owned.bin' && r.tag === 'A');
        const survivor = requests.find((r) => r.route === '/owned.bin' && r.tag === 'B');
        await wait(() => canceled.closed, 'aborted A did not close its independent transport');
        assert(!canceled.completed && !survivor.closed && !survivor.completed, 'A abort may not settle B');
        held.get('B')();
        const start = await action('setup');
        const shot = async (name, leftColor = 0) => {
            const raw = await page.locator('canvas').screenshot({ path: path.join(out, name + '.png') });
            return { A: roi(raw, 40, 225, leftColor), B: roi(raw, 255, 440, 1), sha256: sha(raw) };
        };
        const initial = await shot('both');
        assert(start.distinct && start.refs === 2, JSON.stringify(start));
        assert(start.A.mesh && start.B.mesh && start.A.sharedMaterial && start.B.sharedMaterial);
        assert(start.A.texture && start.B.texture);
        assert(initial.A.pixels > 1000 && initial.B.pixels > 1000);
        assert(initial.A.levels.length >= 2 && initial.B.levels.length >= 2, 'decoded texture must be visible');
        const change = await action('mutateA');
        const changed = await shot('a-moved-and-recolored', 2);
        assert.deepEqual(change.B, start.B, 'B CPU state must stay exact during A-only edits');
        assert.deepEqual(changed.B, initial.B, 'B pixels changed during A-only edits');
        assert(changed.A.pixels > 1000 && changed.A.sha256 !== initial.A.sha256);
        assert.notDeepEqual(change.A.position, start.A.position);
        assert.notDeepEqual(change.A.color, start.A.color);
        const dispose = await action('disposeA');
        const removed = await shot('a-disposed', 2);
        assert(
            dispose.aDestroyed && dispose.aMaterialDestroyed && dispose.firstDestroy && dispose.preventsInstantiation,
            JSON.stringify(dispose),
        );
        assert.equal(dispose.refs, 1);
        assert.equal(removed.A.pixels, 0);
        assert.deepEqual(dispose.B, start.B, 'B CPU state must stay exact after A disposal');
        assert.deepEqual(removed.B, initial.B, 'B pixels changed after A disposal and deferred asset destroy');
        const advance = await action('advanceB');
        const animated = await shot('b-advances');
        assert(advance.time > start.B.time && advance.position[1] > start.B.position[1]);
        assert(
            animated.B.pixels > 1000 && initial.B.y - animated.B.y > 10,
            'B still moves and renders with its own animation',
        );
        assert.deepEqual(advance.color, start.B.color);
        const sharedReleased = await action('finishShared');
        assert.equal(sharedReleased, true, 'shared resource release must wait only for active instance B');
        await Promise.all([action('begin', 'C'), action('begin', 'D')]);
        await wait(() => held.has('C') && held.has('D'), 'both independent successful loads must overlap');
        held.get('C')();
        held.get('D')();
        const independentStart = await action('setupIndependent');
        assert(independentStart.distinctAssets && independentStart.distinctInstances);
        const independentBefore = await shot('independent-c-and-d', 2);
        assert(independentBefore.A.pixels > 1000 && independentBefore.B.pixels > 1000);
        assert.equal(await action('disposeIndependent', 'C'), true, 'all C resources must release');
        const independentAfter = await shot('independent-c-disposed', 2);
        assert.equal(independentAfter.A.pixels, 0);
        assert.deepEqual(independentAfter.B, independentBefore.B, 'D pixels must survive independent C destruction');
        assert.deepEqual(
            await action('inspectD'),
            independentStart.D,
            'D state must survive independent C destruction',
        );
        const independentAdvance = await action('advanceD');
        const independentAnimated = await shot('independent-d-advances');
        assert(
            independentAdvance.time > independentStart.D.time &&
                independentAdvance.position[1] > independentStart.D.position[1],
        );
        assert(independentAnimated.B.pixels > 1000 && independentBefore.B.y - independentAnimated.B.y > 10);
        const cleanup = await action('finish');
        assert.deepEqual(cleanup, { released: true, close: 'released' });
        assert(
            requests.filter((r) => r.route === '/owned.bin' && ['C', 'D'].includes(r.tag)).every((r) => r.completed),
        );
        assert(survivor.completed, 'B transport did not complete');
        assert.deepEqual(
            requests
                .filter((r) => r.route === '/owned.gltf')
                .map((r) => r.tag)
                .sort(),
            ['A', 'B', 'C', 'D'],
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(negatives, []);
        const result = {
            status: 'PASS',
            scope: 'one AIR app: abortable same-URL requests, shared GLTFAsset instances and independent GLTFAsset instances',
            browser: browser.version(),
            sdkSha256: sha(sdk),
            sourceEntries: source.compared,
            renderer: start.renderer,
            requests,
            start,
            change,
            dispose,
            advance,
            sharedReleased,
            cleanup,
            independent: {
                start: independentStart,
                advance: independentAdvance,
                before: independentBefore,
                after: independentAfter,
                animated: independentAnimated,
            },
            frames: { initial, changed, removed, animated },
            fingerprints: Object.fromEntries(
                ['run.cjs', 'scene.mjs', 'fixture.cjs'].map((f) => [f, sha(fs.readFileSync(path.join(__dirname, f)))]),
            ),
        };
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
        console.log(
            JSON.stringify({
                status: result.status,
                sdkSha256: result.sdkSha256,
                renderer: result.renderer,
                start,
                removed,
                animated,
                cleanup,
            }),
        );
    } finally {
        await browser?.close();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
