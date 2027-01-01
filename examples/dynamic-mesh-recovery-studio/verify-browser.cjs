const run = require('../../tools/verify/upstream-public-orbit-mesh-host.cjs'),
    assert = require('node:assert/strict'),
    path = require('node:path'),
    { PNG } = require('pngjs'),
    crypto = require('node:crypto');
run(
    'dynamic-mesh-recovery-studio',
    async (page, backend, ctx, out) => {
        await page.waitForFunction(() => window.meshBench || window.benchError, null, { timeout: 45000 });
        const ready = () => page.evaluate(() => window.meshBench.report()),
            drain = () => page.evaluate(() => window.meshBench.drain()),
            canvas = page.locator('canvas');
        const shots = async (tag) => {
            await drain();
            const r = await canvas.boundingBox();
            const png = PNG.sync.read(
                await page.screenshot({
                    clip: {
                        x: Math.round(r.x),
                        y: Math.round(r.y),
                        width: Math.round(r.width),
                        height: Math.round(r.height),
                    },
                    ...(out ? { path: path.join(out, backend + '-' + tag + '.png') } : {}),
                }),
            );
            return png;
        };
        function bands(p) {
            const w = p.width,
                h = p.height,
                bg = p.data.slice(0, 3),
                rows = [];
            for (let k = 0; k < 3; k++) {
                const stream = crypto.createHash('sha256');
                let count = 0,
                    sx = 0,
                    sy = 0;
                const unique = new Set();
                for (let y = 0; y < h; y++) {
                    const a = Math.floor((w * k) / 3),
                        b = Math.floor((w * (k + 1)) / 3);
                    stream.update(p.data.subarray((y * w + a) * 4, (y * w + b) * 4));
                    for (let x = a; x < b; x++) {
                        const i = (y * w + x) * 4,
                            c = p.data.subarray(i, i + 3);
                        if (c.some((v, j) => Math.abs(v - bg[j]) > 10)) {
                            count++;
                            sx += x;
                            sy += y;
                            unique.add(c.join(','));
                        }
                    }
                }
                rows.push({ count, x: sx / count, y: sy / count, colors: unique.size, hash: stream.digest('hex') });
            }
            return rows;
        }
        const first = await ready(),
            before = bands(await shots('initial'));
        assert.equal(first.meshoptAvailable, true);
        assert.equal(first.meshoptVertices, 4);
        assert.equal(first.meshoptIndices.length, 6);
        assert.equal(first.attributes.length, 3);
        assert(
            before.every((b) => b.count > 200),
            'three visible specimens: ' + JSON.stringify(before),
        );
        assert(before[1].colors >= 4, 'meshopt 4-color target');
        const boundary = [];
        for (const i of [65534, 65535, 65536]) {
            await page.selectOption('#index', String(i));
            await drain();
            const r = await ready(),
                p = bands(await shots('index-' + i));
            assert.equal(r.state.index, i);
            assert.deepEqual(r.indices, [0, 1, i]);
            assert.deepEqual(
                p.map((x) => x.hash),
                before.map((x) => x.hash),
            );
            boundary.push({ index: i, gpuStride: r.gpuStride, drawn: p[0].count });
        }
        await page.selectOption('#layout', 'lean');
        await drain();
        const lean = await ready(),
            pLean = bands(await shots('lean'));
        assert.equal(lean.attributes.length, 1);
        assert(pLean[0].x - before[0].x > 10);
        assert.deepEqual(pLean.slice(1), before.slice(1));
        await page.selectOption('#morph', '1');
        await drain();
        const east = bands(await shots('east'));
        assert(east[2].x - before[2].x > 20);
        assert.deepEqual(east.slice(0, 2), pLean.slice(0, 2));
        await page.selectOption('#morph', '2');
        await drain();
        const north = bands(await shots('north'));
        assert(before[2].y - north[2].y > 20);
        assert.deepEqual(north.slice(0, 2), pLean.slice(0, 2));
        const live = await ready();
        await page.click('#lose');
        await page.waitForFunction(
            (previous) =>
                window.meshBench?.report().timeOrigin !== previous && window.meshBench?.report().generation === 1,
            live.timeOrigin,
            { timeout: 60000 },
        );
        const recovered = await ready(),
            after = bands(await shots('restored'));
        assert.deepEqual(recovered.state, live.state);
        assert.deepEqual(after, north);
        assert(recovered.restored.states.includes('failed'));
        assert.equal(recovered.restored.cleanup.status, 'released');
        assert.deepEqual(recovered.restored.cleanup.failures, []);
        assert.deepEqual(recovered.restored.cleanup.pending, []);
        assert.equal(recovered.restored.cleanup.completed.filter((x) => JSON.stringify(x).includes('EX03')).length, 8);
        if (backend === 'webgl2') {
            assert(recovered.restored.events.some((x) => x.type === 'webglcontextrestored' && x.trusted));
        } else assert.equal(recovered.restored.nativeReason, 'destroyed');
        await page.fill('#seed', '22');
        await page.locator('#seed').press('Tab');
        await drain();
        const seed = bands(await shots('seed22'));
        assert.notEqual(seed[0].hash, north[0].hash);
        assert.deepEqual(seed.slice(1), north.slice(1));
        await page.click('#reset');
        await drain();
        const end = bands(await shots('reset'));
        assert.deepEqual(end, before);
        const held = await page.evaluate(() => window.__lifecycleHold());
        assert(held >= 13, 'concrete resources owned before release');
        const originBefore = (await ready()).timeOrigin;
        await page.click('#lifecycle');
        const lifecycle = await page.evaluate(() => window.__lifecycle());
        assert.equal(lifecycle.schemaVersion, 'example-asset-lifecycle/1');
        assert.equal(lifecycle.held, held);
        assert.equal(lifecycle.runs, 1);
        assert.equal(lifecycle.released, true, JSON.stringify(lifecycle));
        assert.equal(lifecycle.reloaded, true, JSON.stringify(lifecycle));
        assert.deepEqual(lifecycle.leaked, []);
        assert.deepEqual(lifecycle.errors, []);
        for (const phase of ['release', 'reacquire']) {
            const p = lifecycle.settlement[phase];
            assert.equal(p.source, 'director-update-then-draw');
            assert.equal(p.completed, true);
            assert.equal(p.cycles, 2);
            assert(p.frames[1] > p.frames[0]);
            assert(p.elapsedMs < 8000);
        }
        assert(lifecycle.settlement.reacquire.frames[0] > lifecycle.settlement.release.frames[1]);
        assert(lifecycle.observations.released.every((x) => x.released));
        assert(lifecycle.observations.reacquired.every((x) => x.valid && !x.released));
        assert.equal(await page.evaluate(() => window.__lifecycleHold()), held);
        assert.equal((await ready()).timeOrigin, originBefore, 'healthy S25 cycle remains in same document');
        const lifecycleFrame = bands(await shots('lifecycle-reloaded'));
        assert.deepEqual(lifecycleFrame, before, 'same recipe re-rendered after healthy release');
        const cleanup = await page.evaluate(() => window.meshBench.close());
        assert.equal(cleanup.status, 'released');
        return {
            initial: before,
            boundary,
            leanAttributes: lean.attributes,
            eastDelta: east[2].x - before[2].x,
            northDelta: north[2].y - before[2].y,
            restoration: recovered.restored,
            recoveredHashes: after.map((x) => x.hash),
            lifecycle,
            lifecycleFrame,
            cleanup,
        };
    },
    {
        '/build/gltf-decoders/meshopt/meshopt_decoder.mjs': 'build/gltf-decoders/meshopt/meshopt_decoder.mjs',
        '/examples/shared/asset-lifecycle.js': 'examples/shared/asset-lifecycle.js',
    },
).catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
