// Chromium integration check. Use a new --out= directory, optionally --bundle=path/to/sdk.js.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { startExampleServer } = require('./competitive/competitive-example-server.cjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const root = path.resolve(__dirname, '../..');
const option = (name) => process.argv.find((s) => s.startsWith('--' + name + '='))?.slice(name.length + 3);
const out = option('out');
assert(out, '--out=<new-directory> required');
fs.mkdirSync(out);
const bundle = path.resolve(root, option('bundle') || 'build/cocosair.module.js');

async function run() {
    const report = { completed: false, subset: true, cases: [], errors: [] };
    let browser, server;
    try {
        report.sourceBinding = verifySourceBinding(root, bundle);
        assert(report.sourceBinding.matches, 'bundle source binding');
        const diagnostics = require('esbuild').buildSync({
            entryPoints: [path.join(root, 'tools/debug/diagnostics.ts')],
            external: ['cocosair'],
            bundle: true,
            format: 'esm',
            write: false,
        }).outputFiles[0].text;
        server = await startExampleServer(root);
        browser = await chromium.launch(require('./browser-engines.cjs').launchOptions('chromium'));
        report.browser = browser.version();
        for (const dpr of [1, 2]) {
            const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: dpr });
            page.on('pageerror', (e) => report.errors.push(e.message));
            await page.route('**/probe.html', (route) =>
                route.fulfill({
                    contentType: 'text/html',
                    body: '<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas id="GameCanvas"></canvas><script type="importmap">{"imports":{"cocosair":"/sdk.js"}}</script>',
                }),
            );
            await page.route('**/sdk.js', (route) => route.fulfill({ path: bundle, contentType: 'text/javascript' }));
            await page.route('**/diagnostics.js', (route) =>
                route.fulfill({ body: diagnostics, contentType: 'text/javascript' }),
            );
            await page.goto(server.origin + '/probe.html');
            const model = 'examples/gltf-animation-contract/assets/Fox.glb';
            const bytes = fs.readFileSync(path.join(root, model));
            const sha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
            const initial = await page.evaluate(
                async (entry) => {
                    const cc = await import('/sdk.js');
                    const { createAirDiagnosticsSession } = await import('/diagnostics.js');
                    const app = await cc.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 2 });
                    const scene = new cc.Scene('Aquarium workflow');
                    const n = new cc.Node('scene camera');
                    scene.addChild(n);
                    n.setPosition(0, 2.5, 10);
                    n.lookAt(new cc.Vec3(0, 1, 0));
                    const camera = n.addComponent(cc.Camera);
                    camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
                    camera.clearColor = new cc.Color(8, 10, 15, 255);
                    const light = new cc.Node('sun');
                    scene.addChild(light);
                    light.setRotationFromEuler(-55, -35, 0);
                    light.addComponent(cc.DirectionalLight).illuminance = 50000;
                    app.run(scene);
                    const manifest = cc.createAirGameManifest({ version: 1, assets: [entry] });
                    const cache = await caches.open('verified-packs');
                    let requests = 0;
                    const store = cc.createAirAssetPacks({
                        manifest,
                        baseURL: location.origin,
                        maxBytes: 0,
                        cache,
                        fetcher(url, options) {
                            requests++;
                            return fetch(url, options);
                        },
                    });
                    const lease = await store.loadPack('models');
                    const asset = await new cc.GLTFLoader().parseAsync(
                        lease.bytes('fox').buffer,
                        new URL(entry.path, location.origin).href,
                    );
                    lease.release();
                    (await store.loadPack('models')).release();
                    const cachedRequests = requests;
                    const [key] = await cache.keys();
                    await cache.put(key, new Response(new Uint8Array(entry.bytes)));
                    (await store.loadPack('models')).release();
                    await caches.delete('verified-packs');
                    const cachedBytes = store.stats.bytes;
                    store.dispose();
                    const names = asset.animations.map((c) => c.name);
                    const group = cc.createAirSkinnedGroup({
                        parent: scene,
                        asset,
                        count: 2,
                        clip: names[0],
                        phaseStep: 0.5,
                    });
                    group.instances.forEach(({ root }, i) => {
                        root.setPosition(i ? 2 : -2, 0, 0);
                        root.setScale(0.025, 0.025, 0.025);
                    });
                    const post = cc.createAirPostProcess(camera, { bloom: { enabled: true }, levels: 3 });
                    const target = cc.createAirRenderTarget({ width: 2, height: 2, scale: 0.5 });
                    const manager = cc.createAirResolutionManager(app, {
                        cameras: [camera],
                        targets: [target],
                        postProcesses: [post],
                        aspectRatio: 2,
                        sceneScale: 0.5,
                    });
                    const diag = createAirDiagnosticsSession({ app });
                    const skins = group.instances.map(
                        ({ root }) => root.getComponentsInChildren(cc.SkinnedMeshRenderer)[0],
                    );
                    const originalUpdate = cc.Mesh.prototype.updateSubMesh;
                    let geometryUpdates = 0;
                    let profile;
                    try {
                        cc.Mesh.prototype.updateSubMesh = function (...args) {
                            if (skins.some((renderer) => renderer.mesh === this)) geometryUpdates++;
                            return originalUpdate.apply(this, args);
                        };
                        profile = await diag.profile({ frames: 12, gpu: true });
                    } finally {
                        cc.Mesh.prototype.updateSubMesh = originalUpdate;
                    }
                    const times = group.animations.map((a) => a.getState(names[0]).time);
                    group.pause();
                    const shot = await diag.captureFrame();
                    const paused = group.animations.map((a) => a.getState(names[0]).time);
                    const overlay = cc.createAirDOMOverlay({ canvas: app.canvas });
                    const marker = new cc.Node('center');
                    scene.addChild(marker);
                    marker.setPosition(0, 1, 0);
                    const label = document.createElement('button');
                    label.textContent = 'center';
                    overlay.attach(label, marker, camera, { fixedPixels: true, width: 70, height: 20 });
                    const bounds = label.getBoundingClientRect();
                    const center = [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2];
                    overlay.setInputMode('modal');
                    const modal = document.elementFromPoint(5, 5) === overlay.root;
                    overlay.setInputMode('passthrough');
                    const passthrough = document.elementFromPoint(200, 150) === app.canvas;
                    overlay.dispose();
                    marker.destroy();
                    const surface = cc.createAirPhysicalMaterial({
                        color: [0.01, 1, 0.01],
                        roughness: 0.6,
                        clearcoat: 0.1,
                    });
                    const original = skins[0].getSharedMaterial(0);
                    skins[0].setSharedMaterial(surface, 0);
                    const painted = await diag.captureFrame();
                    skins[0].setSharedMaterial(original, 0);
                    surface.destroy();
                    const graph = cc.createAirRenderGraph();
                    const device = cc.director.root.device;
                    const gfx = cc.gfx;
                    function clear(target, r, g) {
                        const command = device.createCommandBuffer(new gfx.CommandBufferInfo(device.queue));
                        const framebuffer = target.renderTexture.window.framebuffer;
                        try {
                            command.begin();
                            command.beginRenderPass(
                                framebuffer.renderPass,
                                framebuffer,
                                new gfx.Rect(0, 0, target.info.width, target.info.height),
                                [new gfx.Color(r, g, 0, 1)],
                                1,
                                0,
                            );
                            command.endRenderPass();
                            command.end();
                            device.queue.submit([command]);
                        } finally {
                            command.destroy();
                        }
                    }
                    graph
                        .addPass({
                            name: 'output',
                            reads: ['mask'],
                            execute({ read, output }) {
                                const red = read('mask').readColor({ width: 1, height: 1 })[0];
                                clear(output, 0, red / 255);
                            },
                        })
                        .addPass({ name: 'mask', execute: ({ output }) => clear(output, 1, 0) })
                        .compile(['output']);
                    graph.execute(8, 8);
                    graph.execute(16, 16);
                    const pixel = Array.from(graph.output('output').readColor({ width: 1, height: 1 }));
                    const stats = graph.stats;
                    graph.dispose();
                    const initial = {
                        times,
                        paused,
                        shot: shot.png,
                        painted: painted.png,
                        overlay: { center, modal, passthrough, width: app.canvas.getBoundingClientRect().width },
                        profile,
                        stats,
                        pixel,
                        width: app.canvas.width,
                        source: post.info.width,
                        target: target.info.width,
                        rect: camera.rect.height,
                        renderers: group.rendererCount,
                        sharedMesh: skins[0].mesh === skins[1].mesh,
                        geometryUpdates,
                        cachedBytes,
                        requests,
                        cachedRequests,
                        exported: JSON.parse(diag.exportJSON()).profile.samples.length,
                    };
                    group.resume();
                    group.play(names[1], 0.15);
                    manager.configure({ aspectRatio: 2, maxRenderWidth: 480 });
                    window.probe = { app, group, camera, manager, post, target, diag, asset, name: names[1] };
                    return initial;
                },
                {
                    id: 'fox',
                    pack: 'models',
                    path: model,
                    bytes: bytes.length,
                    sha256,
                    dependencies: [],
                    license: 'See Fox.LICENSE.md',
                },
            );
            const png = Buffer.from(initial.shot.split(',')[1], 'base64');
            delete initial.shot;
            const paint = Buffer.from(initial.painted.split(',')[1], 'base64');
            delete initial.painted;
            fs.writeFileSync(path.join(out, 'physical-' + dpr + '.png'), paint);
            const pixels = PNG.sync.read(paint).data;
            let green = 0;
            for (let i = 0; i < pixels.length; i += 4)
                if (pixels[i + 1] > pixels[i] + 35 && pixels[i + 1] > pixels[i + 2] + 35) green++;
            initial.green = green;
            fs.writeFileSync(path.join(out, 'dpr-' + dpr + '.png'), png);
            const { data, width, height } = PNG.sync.read(png);
            const lit = [0, 0];
            for (let i = 0; i < data.length; i += 4) {
                if (Math.max(data[i], data[i + 1], data[i + 2]) > 80) lit[(i / 4) % width < width / 2 ? 0 : 1]++;
            }
            await page.setViewportSize({ width: 600, height: 360 });
            await page.waitForFunction(
                (d) => window.probe.manager.info.width === 600 * d && window.probe.post.info.width === 480,
                dpr,
                { timeout: 6000 },
            );
            const end = await page.evaluate(async () => {
                const { app, group, manager, post, target, diag, asset, name } = window.probe;
                const times = group.animations.map((a) => a.getState(name).time);
                const size = target.info.width;
                manager.dispose();
                const cc = await import('/sdk.js');
                const adaptive = cc.createAirResolutionManager(app, {
                    cameras: [window.probe.camera],
                    postProcesses: [post],
                    adaptive: { samples: 3, targetFPS: 100000, minScale: 0.75, step: 0.25 },
                });
                for (let i = 0; i < 40 && !adaptive.adaptive.adjustments; i++)
                    await new Promise((resolve) => requestAnimationFrame(resolve));
                const quality = {
                    ...adaptive.adaptive,
                    scale: adaptive.info.scale,
                    actual: post.info.width,
                    canvas: app.canvas.width,
                };
                adaptive.dispose();
                group.dispose();
                group.dispose();
                await diag.captureFrame();
                const destroyed = group.instances.every((v) => !v.root.isValid);
                diag.close();
                post.dispose();
                target.dispose();
                asset.destroy();
                const receipt = await app.close();
                return { destroyed, size, times, status: receipt.status, quality };
            });
            report.cases.push({ dpr, initial, lit, width, height, end });
            assert.equal(initial.width, 400 * dpr);
            assert.equal(initial.source, 200 * dpr);
            assert.equal(initial.target, 100 * dpr);
            assert(Math.abs(initial.rect - 2 / 3) < 1e-5);
            assert(initial.renderers >= 2 && lit.every((count) => count > 100));
            assert(initial.sharedMesh);
            assert.equal(initial.geometryUpdates, 0);
            assert.equal(initial.cachedBytes, 0);
            assert.equal(initial.cachedRequests, 1);
            assert.equal(initial.requests, 2);
            assert(initial.green > 30);
            assert(initial.overlay.modal && initial.overlay.passthrough);
            assert.equal(initial.overlay.width, 400);
            assert(Math.abs(initial.overlay.center[0] - 200) < 1 && Math.abs(initial.overlay.center[1] - 150) < 1);
            if (initial.profile.gpuStatus === 'complete') {
                assert.equal(end.quality.scale, 0.75);
                assert.equal(end.quality.actual, Math.floor(end.quality.canvas * 0.75));
            }
            assert(initial.profile.samples.every((sample) => sample.draws > 0 && sample.triangles > 0));
            assert.equal(initial.profile.cpuMs.count, 12);
            assert.equal(initial.profile.intervalMs.count, 11);
            assert.notEqual(initial.times[0], initial.times[1]);
            assert.deepEqual(initial.times, initial.paused);
            assert.equal(initial.exported, 12);
            assert(initial.stats.reused >= 2);
            assert.deepEqual(initial.pixel, [0, 255, 0, 255]);
            assert.equal(end.size, 240);
            assert(end.destroyed && end.times[0] > 0 && end.status === 'released');
            await page.close();
        }
        assert.deepEqual(report.errors, []);
        report.completed = true;
    } catch (e) {
        report.failure = e.stack;
        throw e;
    } finally {
        await browser?.close();
        await server?.close();
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
