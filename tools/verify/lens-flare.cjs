/* Focused opt-in LensFlare WebGL2 proof. Writes a fresh attempt only; no canonical evidence. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { PNG } = require('pngjs');
const { launchOptions } = require('./browser-engines.cjs');
const { loopbackBrowserEnv } = require('./loopback-browser-env.cjs');
const { serveStaticFile } = require('./static-file-response.cjs');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const args = Object.fromEntries(process.argv.slice(2).map((v) => v.replace(/^--/, '').split('=')));
if (!args.out) throw Error('--out=<new-directory> required');
const root = path.resolve(__dirname, '../..');
const bundle = path.resolve(root, args.bundle || 'build/cocosair.module.js');
const out = path.resolve(root, args.out);
fs.mkdirSync(out);
const report = {
    scope: 'isolated real CocosAirJS WebGL2 ForwardPipeline, GPU output framebuffer readbacks; not physical GPU or compositor acceptance',
    completed: false,
    subset: true,
    cases: [],
    errors: [],
    fingerprints: {},
};
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') {
        res.setHeader('Content-Type', 'text/html');
        res.end(
            '<style>body{margin:0}canvas{display:block;width:320px;height:240px}</style><canvas id="GameCanvas"></canvas>',
        );
    } else if (url.pathname === '/engine.js') {
        serveStaticFile(req, res, bundle, 'text/javascript');
    } else {
        res.writeHead(url.pathname === '/favicon.ico' ? 204 : 404);
        res.end();
    }
});
const persist = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
const timer = setTimeout(() => {
    report.failure = 'probe timeout (180 seconds)';
    persist();
    process.exit(1);
}, 180000);
const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const sourcePaths = [
    'src/air/rendering/post-process.ts',
    'src/air/rendering/post-process-settings.ts',
    'src/air/rendering/post-process-shaders.ts',
];
function checkSource() {
    const map = JSON.parse(fs.readFileSync(bundle + '.map', 'utf8'));
    if (Array.isArray(map.sourcesContent)) {
        for (const source of sourcePaths) {
            const index = map.sources.findIndex((v) => v.replace(/\\/g, '/').endsWith('/' + source));
            assert.ok(index >= 0 && typeof map.sourcesContent[index] === 'string', 'missing mapped source ' + source);
            assert.equal(
                map.sourcesContent[index].replace(/\r\n/g, '\n'),
                fs.readFileSync(path.resolve(root, source), 'utf8').replace(/\r\n/g, '\n'),
                source,
            );
        }
    } else {
        const proof = verifySourceBinding(root, bundle);
        assert.equal(proof.matches, true, 'target bundle source binding');
        const receipt = JSON.parse(fs.readFileSync(bundle + '.sources.json', 'utf8'));
        const included = new Set(receipt.sources.map((v) => v.path));
        for (const source of sourcePaths) assert.ok(included.has(source), 'missing receipt source ' + source);
        report.sourceBinding = proof;
    }
    for (const file of [bundle, bundle + '.map', __filename, ...sourcePaths.map((s) => path.join(root, s))]) {
        report.fingerprints[path.relative(root, file)] = hash(fs.readFileSync(file));
    }
}
function png(name, frame) {
    // AirRenderTarget.readColor returns physical framebuffer bottom-to-top rows.
    const raw = Buffer.from(frame.base64, 'base64');
    assert.equal(raw.length, frame.width * frame.height * 4);
    const p = new PNG({ width: frame.width, height: frame.height });
    for (let y = 0; y < frame.height; y++)
        raw.copy(
            p.data,
            y * frame.width * 4,
            (frame.height - 1 - y) * frame.width * 4,
            (frame.height - y) * frame.width * 4,
        );
    fs.writeFileSync(path.join(out, name + '.png'), PNG.sync.write(p));
    report.cases.push({
        name,
        width: frame.width,
        height: frame.height,
        sha256: hash(raw),
        peak: frame.peak,
        info: frame.info,
    });
    return { ...frame, raw };
}
const sample = (frame, x, y = 0.5) => {
    const px = Math.max(0, Math.min(frame.width - 1, Math.floor(x * frame.width)));
    const py = Math.max(0, Math.min(frame.height - 1, Math.floor(y * frame.height)));
    return Array.from(frame.raw.subarray((py * frame.width + px) * 4, (py * frame.width + px) * 4 + 4));
};
const assertAlphaEqual = (a, b) => {
    assert.equal(a.raw.length, b.raw.length);
    for (let i = 3; i < a.raw.length; i += 4) assert.equal(a.raw[i], b.raw[i], 'alpha changed at pixel ' + (i - 3) / 4);
};
(async () => {
    let browser;
    try {
        checkSource();
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        browser = await require('playwright').chromium.launch({
            ...launchOptions('chromium'),
            headless: true,
            env: loopbackBrowserEnv(),
        });
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
        page.on('pageerror', (e) => report.errors.push(String(e)));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.goto('http://127.0.0.1:' + server.address().port + '/');
        report.init = await page.evaluate(async () => {
            const C = await import('/engine.js');
            const app = await C.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 1 });
            const scene = new C.Scene('LensFlare HDR calibration'),
                node = new C.Node('camera');
            scene.addChild(node);
            node.setPosition(0, 0, 3);
            const camera = node.addComponent(C.Camera);
            Object.assign(camera, {
                projection: C.Camera.ProjectionType.ORTHO,
                orthoHeight: 1,
                near: 0.1,
                far: 100,
                clearFlags: C.Camera.ClearFlag.SOLID_COLOR,
                clearColor: new C.Color(0, 0, 0, 0),
                visibility: C.Layers.Enum.DEFAULT,
            });
            const effect = C.createAirScreenEffect({
                name: 'lens-flare-calibration',
                constants: ['radiance'],
                // A high-energy off-axis highlight on the right, neutral dark background, fixed alpha.
                body: 'void main(){bool hot=abs(v_uv.x-0.70)<0.075 && abs(v_uv.y-0.50)<0.075; cc_FragColor=vec4(hot?radiance.rgb:vec3(0.015),radiance.a);}',
            });
            const material = new C.Material();
            material.initialize({ effectAsset: effect });
            material.setProperty('radiance', new C.Vec4(8, 3, 1, 0.37));
            const mesh = C.utils.createMesh({
                positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
                uvs: [0, 0, 1, 0, 0, 1, 1, 1],
                normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
                indices: [0, 1, 2, 1, 3, 2],
            });
            const quad = new C.Node('radiance');
            scene.addChild(quad);
            const renderer = quad.addComponent(C.MeshRenderer);
            renderer.mesh = mesh;
            renderer.setSharedMaterial(material, 0);
            let output = null,
                post = null;
            const opts = {
                levels: 3,
                toneMapping: 'aces',
                bloom: { enabled: false, threshold: 1, softKnee: 0, scatter: 0.3 },
            };
            function releaseTarget() {
                if (post) {
                    post.dispose();
                    post = null;
                }
                camera.targetTexture = null;
                if (output) {
                    output.dispose();
                    output = null;
                }
            }
            function setupTarget(width, height, lensFlare) {
                releaseTarget();
                output = C.createAirRenderTarget({
                    width,
                    height,
                    colorFormat: 'rgba8',
                    depthFormat: 'depth24-stencil8',
                });
                camera.targetTexture = output.renderTexture;
                post = C.createAirPostProcess(camera, lensFlare === undefined ? opts : { ...opts, lensFlare });
            }
            setupTarget(320, 240);
            app.run(scene);
            const clock = C.createStepClock();
            clock.begin();
            const step = async () => {
                for (let i = 0; i < 2; i++) await clock.step();
            };
            const frame = async () => {
                await step();
                const width = output.info.width,
                    height = output.info.height;
                const peak = Array.from(
                    post.source.readColor({
                        x: Math.min(width - 1, Math.floor(width * 0.7)),
                        y: Math.floor(height * 0.5),
                        width: 1,
                        height: 1,
                    }),
                );
                const data = output.readColor();
                let str = '';
                for (let i = 0; i < data.length; i += 8192) str += String.fromCharCode(...data.subarray(i, i + 8192));
                return { width, height, peak, base64: btoa(str), info: post.info };
            };
            const set = (patch) => post.setOptions(patch);
            const setRadiance = (r, g, b) => material.setProperty('radiance', new C.Vec4(r, g, b, 0.37));
            const gl = document.querySelector('canvas').getContext('webgl2');
            if (!gl) throw Error('WebGL2 required');
            window.rig = {
                C,
                app,
                clock,
                step,
                frame,
                set,
                setRadiance,
                setupTarget,
                releaseTarget,
                opts,
                camera,
                get post() {
                    return post;
                },
                get output() {
                    return output;
                },
                toCanvas() {
                    releaseTarget();
                    post = C.createAirPostProcess(camera, { ...opts, lensFlare: { enabled: true, intensity: 1 } });
                },
            };
            return {
                renderer: C.director.root.device.renderer,
                vendor: C.director.root.device.vendor,
                version: gl.getParameter(gl.VERSION),
            };
        });
        const capture = async (name, patch, radiance) => {
            const frame = await page.evaluate(
                async ({ patch, radiance }) => {
                    if (patch) rig.set(patch);
                    if (radiance) rig.setRadiance(...radiance);
                    return await rig.frame();
                },
                { patch, radiance },
            );
            return png(name, frame);
        };
        const baseline = await capture('default-disabled');
        assert.ok(baseline.peak[0] > 7.9, 'real HDR source');
        const off = await capture('explicit-disabled', { lensFlare: { enabled: false, intensity: 1 } });
        assert.deepEqual(off.raw, baseline.raw, 'explicit disabled/default exact');
        const zero = await capture('zero-intensity', { lensFlare: { enabled: true, intensity: 0 } });
        assert.deepEqual(zero.raw, baseline.raw, 'zero intensity exact legacy path');
        const enabled = await capture('ghost-bloom-disabled', { lensFlare: { intensity: 1, dispersion: 0.0025 } });
        assert.equal(enabled.info.settings.bloom.enabled, false);
        assert.equal(enabled.info.ownedTargets, baseline.info.ownedTargets);
        assert.equal(enabled.info.ownedMaterials, baseline.info.ownedMaterials);
        const mirrorOff = sample(off, 0.3),
            mirrorOn = sample(enabled, 0.3);
        assert.ok(
            mirrorOn[0] > mirrorOff[0] + 12,
            'off-axis bright source produces reflected ghost with Bloom disabled',
        );
        assertAlphaEqual(off, enabled);
        assert.ok(
            Math.abs(mirrorOn[3] - Math.round(0.37 * 255)) <= 1,
            'offscreen output preserves nonopaque source alpha',
        );
        const lowOff = await capture('low-radiance-off', { lensFlare: { enabled: false } }, [0.5, 0.3, 0.1]);
        const lowOn = await capture('low-radiance-on', { lensFlare: { enabled: true } }, [0.5, 0.3, 0.1]);
        assert.deepEqual(lowOn.raw, lowOff.raw, 'below threshold gives no ghost');
        const bloomOnly = await capture(
            'bloom-only',
            { lensFlare: { enabled: false }, bloom: { enabled: true } },
            [8, 3, 1],
        );
        const both = await capture('bloom-and-flare', { lensFlare: { enabled: true } });
        assert.ok(sample(both, 0.3)[0] > sample(bloomOnly, 0.3)[0] + 8, 'flare is separate additive term');
        const restored = await capture('bloom-off-flare-off-restored', {
            lensFlare: { enabled: false },
            bloom: { enabled: false },
        });
        assert.deepEqual(restored.raw, baseline.raw, 'disabling restores original output pixels after toggles');
        report.controls = {
            mirrorOff,
            mirrorOn,
            lowThresholdExact: true,
            alphaExact: true,
            defaultExact: true,
            restoredExact: true,
        };
        report.lifecycle = await page.evaluate(async () => {
            const { C, camera } = rig,
                post = rig.post,
                output = rig.output,
                gl = C.director.root.device.gl;
            const source = post.source.renderTexture.getGFXTexture().gpuTexture.glTexture;
            camera.rect = new C.Rect(0, 0, 0.5, 1);
            let rejectedOptions = false,
                rejectedCreate = false,
                rejectedReenable = false;
            const old = JSON.stringify(post.info.settings),
                target = camera.targetTexture;
            try {
                post.setOptions({ lensFlare: { enabled: true } });
            } catch (e) {
                rejectedOptions = e.code === 'AIR_E_POST_PROCESS';
            }
            const unchanged = old === JSON.stringify(post.info.settings) && camera.targetTexture === target;
            camera.rect = new C.Rect(0, 0, 1, 1);
            post.setOptions({ lensFlare: { enabled: true } });
            post.setEnabled(false);
            const detached = camera.targetTexture === output.renderTexture;
            camera.rect = new C.Rect(0, 0, 0.5, 1);
            try {
                post.setEnabled(true);
            } catch (e) {
                rejectedReenable = e.code === 'AIR_E_POST_PROCESS';
            }
            const stillDetached = !post.enabled && camera.targetTexture === output.renderTexture;
            camera.rect = new C.Rect(0, 0, 1, 1);
            post.setEnabled(true);
            await rig.step();
            const sameSource = post.source.renderTexture.getGFXTexture().gpuTexture.glTexture === source;
            post.dispose();
            post.dispose();
            const released =
                post.info.disposed &&
                post.info.ownedTargets === 0 &&
                post.info.ownedMaterials === 0 &&
                camera.targetTexture === output.renderTexture &&
                !gl.isTexture(source);
            camera.rect = new C.Rect(0, 0, 0.5, 1);
            try {
                C.createAirPostProcess(camera, { lensFlare: { enabled: true } });
            } catch (e) {
                rejectedCreate = e.code === 'AIR_E_POST_PROCESS';
            }
            const preservedTarget = camera.targetTexture === output.renderTexture;
            camera.rect = new C.Rect(0, 0, 1, 1);
            return {
                rejectedOptions,
                unchanged,
                rejectedReenable,
                detached,
                stillDetached,
                sameSource,
                released,
                rejectedCreate,
                preservedTarget,
            };
        });
        for (const [name, value] of Object.entries(report.lifecycle)) assert.equal(value, true, name);
        for (const [width, height] of [
            [364, 384],
            [640, 360],
            [1, 64],
            [64, 1],
        ]) {
            await page.evaluate(
                ({ width, height }) =>
                    rig.setupTarget(width, height, { enabled: true, intensity: 1, dispersion: 0.01 }),
                { width, height },
            );
            const f = await capture('extent-' + width + 'x' + height);
            assert.equal(f.info.width, width);
            assert.equal(f.info.height, height);
            assert.ok(f.peak.every(Number.isFinite), 'finite HDR capture');
            if (width > 64 && height > 64)
                assert.ok(sample(f, 0.3)[0] > 40, 'ghost visible at ' + width + 'x' + height);
        }
        // Actual on-screen path; same handle survives native output-window size change.
        await page.evaluate(async () => {
            rig.toCanvas();
            await rig.step();
        });
        const initialCanvas = await page.evaluate(() => ({
            info: rig.post.info,
            oldGeneration: rig.post.source.info.generation,
        }));
        await page.setViewportSize({ width: 364, height: 384 });
        report.resize = await page.evaluate(async () => {
            document.querySelector('canvas').style.cssText = 'width:364px;height:384px';
            window.dispatchEvent(new Event('resize'));
            await rig.step();
            return { info: rig.post.info, generation: rig.post.source.info.generation };
        });
        assert.equal(report.resize.info.width, 364);
        assert.equal(report.resize.info.height, 384);
        assert.ok(report.resize.generation > initialCanvas.oldGeneration, 'same handle rebuilds on resized output');
        await page.evaluate(async () => {
            const C = rig.C,
                before = C.director.getTotalFrames();
            C.director.root.device.gl.finish();
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            if (before !== C.director.getTotalFrames()) throw Error('presentation wait advanced simulation');
        });
        // Visual candidate: actual browser canvas, not generated art. All quantitative checks above use GPU readback.
        await page.locator('canvas').screenshot({ path: path.join(out, 'canvas-364x384.png'), timeout: 30000 });
        const destruction = await page.evaluate(async () => {
            rig.camera.node.destroy();
            await rig.step();
            const info = rig.post.info;
            rig.clock.end();
            await rig.app.close();
            return info.disposed && info.ownedTargets === 0 && info.ownedMaterials === 0;
        });
        assert.equal(destruction, true, 'node destruction releases post-process handle');
        assert.deepEqual(report.errors, []);
        report.completed = true;
        persist();
        console.log(
            JSON.stringify(
                {
                    completed: true,
                    controls: report.controls,
                    lifecycle: report.lifecycle,
                    resize: report.resize,
                    output: out,
                },
                null,
                2,
            ),
        );
    } catch (e) {
        report.failure = String(e.stack || e);
        persist();
        console.error(e);
        process.exitCode = 1;
    } finally {
        clearTimeout(timer);
        if (browser) await browser.close();
        server.close();
    }
})();
