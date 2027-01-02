const fs = require('fs'),
    path = require('path'),
    assert = require('node:assert/strict'),
    crypto = require('crypto');
const root = path.resolve(__dirname, '../..');
const outArg = process.argv.find((a) => a.startsWith('--out='));
assert.ok(outArg, '--out=<new-directory> required');
const out = path.resolve(root, outArg.slice(6));
const { launchOptions } = require('./browser-engines.cjs');
const { startExampleServer } = require(path.join(root, 'tools/verify/competitive/competitive-example-server.cjs'));
const { verifySourceBinding } = require(path.join(root, 'tools/build/source-binding.cjs'));
const { PNG } = require(path.join(root, 'node_modules/pngjs'));
const { chromium } = require('playwright-core');
(async () => {
    fs.mkdirSync(out);
    const report = {
        completed: false,
        scope: 'neon-city generated glow ownership across two real browser document entries; not a release campaign',
        entries: [],
        errors: [],
    };
    let s, b;
    try {
        const bundle = path.join(root, 'build/cocosair.module.js');
        report.binding = verifySourceBinding(root, bundle);
        assert.ok(report.binding.matches);
        report.fingerprints = Object.fromEntries(
            [
                'build/cocosair.module.js',
                'examples/neon-city/src/main.ts',
                'examples/neon-city/example.json',
                'examples/shared/asset-lifecycle.js',
                'tools/verify/neon-city-lifecycle.cjs',
            ].map((p) => [
                p,
                crypto
                    .createHash('sha256')
                    .update(fs.readFileSync(path.join(root, p)))
                    .digest('hex'),
            ]),
        );
        s = await startExampleServer(root);
        b = await chromium.launch({ ...launchOptions('chromium'), headless: true });
        report.browser = b.version();
        for (let cycle = 1; cycle <= 2; cycle++) {
            const p = await b.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });
            p.on('pageerror', (e) => report.errors.push(String(e)));
            p.on('console', (m) => {
                if (m.type() === 'error') report.errors.push(m.text());
            });
            await p.goto(s.origin + '/examples/neon-city/');
            await p.waitForFunction(() => window.__appReady && window.__lifecycleHold?.() === 7, null, {
                timeout: 45000,
            });
            const rec = { cycle };
            report.entries.push(rec);
            const pixels = async (name) => {
                const z = PNG.sync.read(
                    await p
                        .locator('#GameCanvas')
                        .screenshot({ path: path.join(out, cycle + '-' + name + '.png'), timeout: 20000 }),
                );
                let lit = 0;
                for (let i = 0; i < z.data.length; i += 4)
                    if (Math.max(z.data[i], z.data[i + 1], z.data[i + 2]) > 70) lit++;
                return lit;
            };
            rec.beforeLit = await pixels('before');
            assert.ok(rec.beforeLit > 500);
            rec.before = await p.evaluate(async () => {
                const m = await import('/build/cocosair.module.js'),
                    gl = document.querySelector('canvas').getContext('webgl2');
                function owned() {
                    const city = m.director.getScene().getChildByName('City'),
                        textures = new Set(),
                        meshes = new Set(),
                        materials = new Set();
                    const walk = (n) => {
                        const bb = n.getComponent(m.Billboard);
                        if (bb?.texture) textures.add(bb.texture);
                        const mr = n.getComponent(m.MeshRenderer);
                        if (mr?.mesh) meshes.add(mr.mesh);
                        if (mr?.getSharedMaterial(0)) materials.add(mr.getSharedMaterial(0));
                        n.children.forEach(walk);
                    };
                    walk(city);
                    const t = [...textures];
                    return {
                        city,
                        textures: t,
                        images: t.map((t) => t.image),
                        handles: t.map((t) => t.getGFXTexture().gpuTexture.glTexture),
                        meshes: [...meshes],
                        materials: [...materials],
                    };
                }
                const before = owned();
                window.__localCityOwnership = { owned, before, m, gl };
                return {
                    hold: window.__lifecycleHold(),
                    textures: before.textures.length,
                    valid: before.handles.map((x) => gl.isTexture(x)),
                    meshCount: before.meshes.length,
                    materialCount: before.materials.length,
                };
            });
            assert.equal(rec.before.hold, 7);
            assert.equal(rec.before.textures, 3);
            assert.deepEqual(rec.before.valid, [true, true, true]);
            rec.lifecycle = await p.evaluate(() => window.__lifecycle());
            assert.equal(rec.lifecycle.released, true);
            assert.equal(rec.lifecycle.reloaded, true);
            assert.deepEqual(rec.lifecycle.leaked, []);
            assert.deepEqual(rec.lifecycle.errors, []);
            assert.equal(rec.lifecycle.settlement.release.cycles, 2);
            assert.equal(rec.lifecycle.settlement.reacquire.cycles, 2);
            rec.after = await p.evaluate(() => {
                const { owned, before, m, gl } = window.__localCityOwnership,
                    after = owned();
                window.__localCityOwnership.after = after;
                return {
                    differentCity: before.city !== after.city,
                    oldCityInvalid: !m.isValid(before.city),
                    oldNativeRetired: before.handles.map((x) => !gl.isTexture(x)),
                    oldTexturesInvalid: before.textures.every((x) => !m.isValid(x)),
                    oldImagesInvalid: before.images.every((x) => !m.isValid(x)),
                    newTextures: after.textures.length,
                    newNativeLive: after.handles.every((x) => gl.isTexture(x)),
                    newImages: after.images.every((x) => m.isValid(x)),
                    reusedMeshes: before.meshes.every((x) => after.meshes.includes(x) && m.isValid(x)),
                    reusedMaterials: before.materials.every((x) => after.materials.includes(x) && m.isValid(x)),
                };
            });
            assert.deepEqual(rec.after, {
                differentCity: true,
                oldCityInvalid: true,
                oldNativeRetired: [true, true, true],
                oldTexturesInvalid: true,
                oldImagesInvalid: true,
                newTextures: 3,
                newNativeLive: true,
                newImages: true,
                reusedMeshes: true,
                reusedMaterials: true,
            });
            rec.afterLit = await pixels('after');
            assert.ok(rec.afterLit > 500);
            rec.idempotent = await p.evaluate(async () => {
                const saved = window.__localCityOwnership.after;
                const r = await window.__lifecycle();
                const now = window.__localCityOwnership.owned();
                return {
                    runs: r.runs,
                    unchanged: now.city === saved.city && now.textures.every((t) => saved.textures.includes(t)),
                };
            });
            assert.deepEqual(rec.idempotent, { runs: 2, unchanged: true });
            await p.close();
        }
        assert.deepEqual(report.errors, []);
        report.completed = true;
    } catch (e) {
        report.failure = String(e.stack || e);
        process.exitCode = 1;
    } finally {
        await b?.close();
        await s?.close();
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    }
})();
