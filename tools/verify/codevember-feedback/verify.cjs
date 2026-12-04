'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const BASE = 'e29c73f82f606a27a06eaeb99dcd609839774f9b';
const BASE_SDK = '56cae0a9c44205552f0113699840770c24ec77740233ae7f5ac197e110890e29';
const SDK = process.env.FEEDBACK_EXPECT_SDK_SHA256 || BASE_SDK;
const source = process.env.FEEDBACK_SDK_SOURCE || (SDK === BASE_SDK ? BASE : null);
const root = path.resolve(__dirname, '../../..');
const ORIGIN = 'http://127.0.0.1:58311';
const URL_PATH = '/tools/verify/codevember-feedback/';
const N = 96;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sum = (v, c) => v.reduce((a, b, i) => a + (i % 4 === c && i / 4 < N * N - 1 ? b : 0), 0);

async function main() {
    assert(process.env.FEEDBACK_CHROME && process.env.FEEDBACK_OUT, 'set FEEDBACK_CHROME and FEEDBACK_OUT');
    assert(/^[a-f0-9]{64}$/.test(SDK), 'expected 64-digit lowercase SDK SHA-256');
    assert(!source || /^[a-f0-9]{40}$/.test(source), 'expected 40-digit lowercase SDK source claim');
    const build = await fs.readFile(path.join(root, 'build/cocosair.module.js'));
    assert.equal(hash(build), SDK, 'pinned e29c73f AIR bundle required');
    const out = path.resolve(process.env.FEEDBACK_OUT);
    await fs.mkdir(out);
    const browser = await chromium.launch({
        chromiumSandbox: true,
        executablePath: process.env.FEEDBACK_CHROME,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
        const profiles = [];
        for (const dpr of [1, 2]) {
            const p = await browser.newPage({
                viewport: { width: dpr === 1 ? 640 : 390, height: dpr === 1 ? 500 : 700 },
                hasTouch: dpr === 2,
                deviceScaleFactor: dpr,
            });
            try {
                profiles.push(await run(p, out, dpr));
            } finally {
                await p.close();
            }
        }
        await fs.writeFile(
            path.join(out, 'report.json'),
            JSON.stringify(
                {
                    sdkCommit: source,
                    sdkSha256: SDK,
                    browser: browser.version(),
                    backend: 'desktop cloud Chromium ANGLE SwiftShader WebGL2',
                    profiles,
                },
                null,
                2,
            ) + '\n',
        );
    } finally {
        await browser.close();
    }
}

async function run(p, out, dpr) {
    const errors = [];
    const unexpected = [];
    p.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.addInitScript(() => {
        const proto = WebGL2RenderingContext.prototype;
        const read = proto.readPixels,
            draw = proto.drawElements,
            remove = proto.deleteTexture;
        window.feedbackInstrumentation = { readPixels: 0, drawElements: 0, deleteTexture: 0 };
        proto.readPixels = function (...args) {
            window.feedbackInstrumentation.readPixels++;
            return read.apply(this, args);
        };
        proto.drawElements = function (...args) {
            window.feedbackInstrumentation.drawElements++;
            return draw.apply(this, args);
        };
        proto.deleteTexture = function (texture) {
            if (texture) window.feedbackInstrumentation.deleteTexture++;
            return remove.call(this, texture);
        };
    });
    await p.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const name = url.pathname === URL_PATH ? 'index.html' : url.pathname.slice(URL_PATH.length);
        if (url.origin === ORIGIN && url.pathname === '/build/cocosair.module.js')
            return route.fulfill({ path: path.join(root, 'build/cocosair.module.js'), contentType: 'text/javascript' });
        if (
            url.origin === ORIGIN &&
            url.pathname.startsWith(URL_PATH) &&
            /^(index\.html|(?:main|feedback|shaders)\.mjs)$/.test(name)
        ) {
            return route.fulfill({
                path: path.join(__dirname, name),
                contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
            });
        }
        unexpected.push(url.href);
        return route.abort();
    });
    const bundle = p.waitForResponse((r) => r.url() === ORIGIN + '/build/cocosair.module.js' && r.ok());
    await p.goto(ORIGIN + URL_PATH + '?verify');
    assert.equal(hash(await (await bundle).body()), SDK);
    await p
        .waitForFunction(() => !!window.feedbackProbe, undefined, { timeout: 10000 })
        .catch(async (e) => {
            console.error(
                '\n' +
                    JSON.stringify({
                        errors,
                        unexpected,
                        progress: await p.evaluate(() => document.body.dataset.progress),
                    }),
            );
            throw e;
        });
    const call = (op, ...args) => p.evaluate(([m, a]) => window.feedbackProbe[m](...a), [op, args]);
    const counters = () => p.evaluate(() => window.feedbackInstrumentation);
    const shot = async (tag) => {
        const blob = await p.locator('#GameCanvas').screenshot({ scale: 'css' });
        const img = PNG.sync.read(blob);
        const x = Math.floor(img.width * 0.97),
            y = Math.floor(img.height * 0.025);
        const marker = [...img.data.subarray(4 * (y * img.width + x), 4 * (y * img.width + x) + 4)];
        if (tag) await fs.writeFile(path.join(out, `dpr${dpr}-${tag}.png`), blob);
        return {
            pixelSha256: hash(img.data),
            sceneSha256: hash(img.data.subarray(img.width * Math.ceil(img.height * 0.1) * 4)),
            marker,
            size: [img.width, img.height],
        };
    };
    const read = () => call('read');
    const fieldWitness = async (tag) => {
        const before = await counters();
        const state = await read();
        const back = await counters();
        assert.equal(back.readPixels, before.readPixels + 1);
        const texel = state.slice(-4);
        const image = await shot(tag);
        return {
            fieldSha256: hash(Buffer.from(state)),
            fieldContentSha256: hash(Buffer.from(state.slice(0, -4))),
            channels: [0, 1, 2].map((c) => sum(state, c)),
            texel,
            image,
        };
    };
    const requireAligned = (w) =>
        assert.deepEqual(w.image.marker, w.texel, 'presenter must read this frame, not previous history');
    const expectFrame = (info) => assert.deepEqual(info.sequence, ['write', 'present']);
    const start = await counters();
    assert.equal(start.readPixels, 0);
    const initial = await p.evaluate(() => window.feedbackProbe.initial);
    expectFrame(initial);
    assert(initial.targets.every((t) => t.width === N && t.height === N && !t.disposed));
    const first = await fieldWitness('dissolve-0');
    requireAligned(first);
    assert(first.channels[0] > 50_000 && first.channels[1] === 0, 'initial solid/no ash');
    const beforeRun = await counters();
    const a1 = await call('step', 1);
    expectFrame(a1);
    assert.equal(a1.index, 1 - initial.index, 'history swap');
    for (let i = 0; i < 7; i++) expectFrame(await call('step', 1));
    const afterRun = await counters();
    assert.equal(afterRun.readPixels, beforeRun.readPixels, 'steady simulation cannot read back');
    assert(afterRun.drawElements > beforeRun.drawElements, 'must submit native geometry');
    const dissolved = await fieldWitness('dissolve-8');
    requireAligned(dissolved);
    assert.notEqual(dissolved.image.sceneSha256, first.image.sceneSha256, 'erosion changes actual scene pixels');
    assert(dissolved.channels[0] < first.channels[0] && dissolved.channels[1] > 1000, 'solid erosion releases GPU ash');
    const paused = await call('pause');
    assert.deepEqual(paused.sequence, ['present']);
    assert.equal(paused.step, 8);
    assert.equal(paused.submittedWrite, a1.submittedWrite + 7);
    assert.deepEqual(await fieldWitness(), dissolved, 'pause keeps field and presented pixels');
    await call('reset', 0, 37);
    assert.deepEqual(await fieldWitness(), first, 'reset reconstructs the seed identically');
    for (let i = 0; i < 8; i++) await call('step', 1);
    assert.deepEqual(await fieldWitness(), dissolved, 'equal seed and fixed ticks are byte repeatable');
    await call('reset', 0, 79);
    const changed = await fieldWitness();
    requireAligned(changed);
    assert.notEqual(changed.fieldContentSha256, first.fieldContentSha256, 'seed changes state outside the marker');
    assert.notEqual(changed.image.sceneSha256, first.image.sceneSha256, 'seed changes visible scene');
    await call('reset', 0, 37);
    expectFrame(await call('step', 1, true));
    const stale = await fieldWitness('dissolve-stale-negative');
    assert.notDeepEqual(stale.texel, first.texel);
    assert.deepEqual(stale.image.marker, first.texel);
    assert.equal(stale.image.sceneSha256, first.image.sceneSha256, 'stale output reproduces the earlier scene itself');
    assert.throws(() => requireAligned(stale), { name: 'AssertionError' });

    await call('reset', 1, 37);
    const cold = await fieldWitness('magma-cold');
    requireAligned(cold);
    for (let i = 0; i < 9; i++) expectFrame(await call('step', 1));
    const hot = await fieldWitness('magma-hot');
    requireAligned(hot);
    assert.equal(cold.channels[0], 0);
    assert(hot.channels[0] > 10_000 && hot.channels[2] === cold.channels[2], 'heats fixed solid support');
    for (let i = 0; i < 26; i++) expectFrame(await call('step', 0));
    const cooled = await fieldWitness('magma-cooled');
    requireAligned(cooled);
    assert.notEqual(cooled.image.sceneSha256, hot.image.sceneSha256);
    assert(
        cooled.channels[0] < hot.channels[0] * 0.35 && cooled.channels[1] >= hot.channels[1],
        'heat cools and crack history persists',
    );
    await call('reset', 2, 37);
    const sparse = await fieldWitness('hive-sparse');
    requireAligned(sparse);
    for (let i = 0; i < 8; i++) expectFrame(await call('step', 1));
    const grown = await fieldWitness('hive-grown');
    requireAligned(grown);
    assert(
        grown.channels[0] > sparse.channels[0] * 3 && grown.channels[2] === sparse.channels[2],
        'occupancy grows against fixed wall mask',
    );
    assert.notEqual(sparse.image.sceneSha256, grown.image.sceneSha256);
    const beforeRetire = await counters();
    const replacement = await call('recreate');
    const retireDeletions = (await counters()).deleteTexture - beforeRetire.deleteTexture;
    assert(retireDeletions >= 2, 'recreate must delete both old GPU textures');
    assert(
        replacement.retiredReadRejected &&
            replacement.retired.disposed &&
            replacement.retired.targets.every((t) => t.disposed),
    );
    assert.equal(replacement.replacement.submittedWrite, 1, 'retired callbacks do not submit');
    assert.deepEqual(await fieldWitness(), first, 'retired field does not leak its state into new allocation');
    // Observe the same kernel through the regular trusted click/tap entrypoint, not evaluate().
    const ignite = p.getByRole('button', { name: 'Ignite', exact: false });
    const resetButton = p.getByRole('button', { name: 'Reset seed' });
    const status = p.locator('#status');
    const beforeUI = await counters();
    if (dpr === 2) await ignite.tap();
    else await ignite.click();
    await p.waitForFunction(() => /tick 8/.test(document.querySelector('#status').textContent));
    const afterUI = await counters();
    assert.equal(afterUI.readPixels, beforeUI.readPixels);
    assert.equal((await status.textContent()).includes('seed 37'), true);
    assert.deepEqual(await fieldWitness(), dissolved);
    if (dpr === 2) await resetButton.tap();
    else await resetButton.click();
    await p.waitForFunction(() => /tick 0/.test(document.querySelector('#status').textContent));
    assert.deepEqual(await fieldWitness(), first);
    const close = await call('close');
    assert(close.disposed && close.targets.every((t) => t.disposed));
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    return {
        dpr,
        first,
        dissolved,
        changed,
        stale,
        cold,
        hot,
        cooled,
        sparse,
        grown,
        steadyReadbackCount: afterRun.readPixels - beforeRun.readPixels,
        steadyNativeDraws: afterRun.drawElements - beforeRun.drawElements,
        pauseNoWrite: true,
        resetIdentical: true,
        repeatedIdentical: true,
        staleHistoryRejected: true,
        disposedAndReallocated: true,
        retireDeletions,
        trustedDemoIgniteAndReset: true,
    };
}

main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
