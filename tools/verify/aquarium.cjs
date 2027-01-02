// Local Chromium pixel and lifetime checks. Requires a new --out and optional --bundle.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { buildSync } = require('esbuild');
const { launchOptions } = require('./browser-engines.cjs');
const { loopbackBrowserEnv } = require('./loopback-browser-env.cjs');
const { serveStaticFile } = require('./static-file-response.cjs');
const { verifyExampleProbeSources } = require('./example-probe-source-binding.cjs');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
assert(args.out, '--out=<fresh-directory> required');
const root = path.resolve(__dirname, '../..'),
    out = path.resolve(root, args.out),
    bundle = path.resolve(root, args.bundle || 'build/cocosair.module.js');
fs.mkdirSync(out);
const report = { completed: false, subset: true, errors: [], samples: {} };
const recipe = buildSync({
    entryPoints: [path.join(root, 'tools/recipes/aquarium/index.ts')],
    format: 'esm',
    bundle: true,
    write: false,
}).outputFiles[0].contents;
report.recipe = crypto.createHash('sha256').update(recipe).digest('hex');
const server = http.createServer((req, res) => {
    if (req.url === '/sdk.js') return serveStaticFile(req, res, bundle, 'text/javascript');
    if (req.url === '/recipe.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(recipe);
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(
        '<style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas id="GameCanvas" width="400" height="200"></canvas>',
    );
});
async function setup() {
    const cc = await import('/sdk.js');
    const { createAquariumPass, createColorLut } = await import('/recipe.js');
    const app = await cc.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 1 });
    const scene = new cc.Scene('Aquarium');
    scene.globals.postSettings.toneMappingType = cc.renderer.scene.ToneMappingType.LINEAR;
    const eye = new cc.Node('camera');
    scene.addChild(eye);
    eye.setPosition(0, 0, 5);
    const camera = eye.addComponent(cc.Camera);
    Object.assign(camera, {
        projection: cc.Camera.ProjectionType.ORTHO,
        orthoHeight: 2,
        near: 1,
        far: 12,
        visibility: cc.Layers.Enum.DEFAULT,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(0, 0, 0, 255),
    });
    const mesh = cc.utils.createMesh(cc.primitives.box());
    const owned = [mesh];
    const panels = [];
    function box(x, z, width, height, r, g, b) {
        const material = new cc.Material();
        material.initialize({ effectName: 'builtin-unlit' });
        material.setProperty('mainColor', new cc.Color(r, g, b, 255));
        owned.push(material);
        const node = new cc.Node('panel');
        scene.addChild(node);
        node.setPosition(x, 0, z - 0.5);
        node.setScale(width, height, 1);
        const renderer = node.addComponent(cc.MeshRenderer);
        renderer.mesh = mesh;
        renderer.setSharedMaterial(material, 0);
        panels.push(node);
        return node;
    }
    box(-2, 2, 3.8, 3.8, 180, 130, 80);
    box(2, -1, 3.8, 3.8, 180, 130, 80);
    for (let x = -3.5; x < 4; x += 1) box(x, 2.1, 0.2, 3.8, 20, 80, 180);
    const originals = panels.slice();
    const mirror = box(-1, 1, 2, 3.5, 45, 55, 65);
    mirror.setScale(2, 3.5, 0.02);
    mirror.setPosition(-1, 0, 1);
    mirror.setRotationFromEuler(0, 60, 0);
    const marker = box(0.75, 0, 1.4, 3.5, 224, 32, 30);
    marker.active = mirror.active = false;
    const reflection = { ssr: { maxDistance: 4, thickness: 0.12, strength: 1, steps: 64 } };
    app.run(scene);
    const clock = cc.createStepClock();
    clock.begin();
    const gl = cc.director.root.device.gl;
    const textures = [];
    const create = gl.createTexture.bind(gl);
    gl.createTexture = () => {
        const t = create();
        textures.push(t);
        return t;
    };
    const water = createAquariumPass(cc, {
        camera,
        absorption: [0, 0, 0],
        scatter: [0, 0, 0],
        refractionPixels: 0,
        caustics: 0,
    });
    const tick = async () => {
        await clock.step(0);
        await clock.step(0);
        return water.info;
    };
    window.mode = async (key) => {
        switch (key) {
            case 'absorption':
                water.setWater({ absorption: [0.3, 0.1, 0] });
                break;
            case 'refract':
                water.setWater({ absorption: [0, 0, 0], refractionPixels: 13 });
                water.setTime(0.6);
                break;
            case 'focusA':
                water.setWater({ refractionPixels: 0, caustics: 1.5 });
                water.setTime(0);
                break;
            case 'focusB':
                water.setTime(1.4);
                break;
            case 'lut':
                water.setWater({ caustics: 0 });
                water.setLut(createColorLut(8, (r, g, b) => [b, g, r]));
                break;
            case 'reset':
                water.setLut(null);
                break;
            case 'dof':
                water.setDepth({ dof: { focusDistance: 2, focusRange: 2, radiusPixels: 14 } });
                break;
            case 'ssao':
                water.setDepth({ ssao: { radiusPixels: 14, distance: 1, strength: 5 } });
                break;
            case 'mirror-base':
                for (const node of originals) node.active = false;
                marker.active = mirror.active = true;
                break;
            case 'ssr':
                water.setDepth(reflection);
                break;
            case 'ssrMiss':
                marker.setPosition(0.75, 0, -4.5);
                water.setDepth(reflection);
                break;
            case 'dofOff':
            case 'ssaoOff':
            case 'ssrOff':
            case 'ssrMissOff':
                water.setDepth({});
                break;
            case 'disabled':
                for (const node of originals) node.active = true;
                marker.active = mirror.active = false;
                water.setEnabled(false);
                break;
            case 'enabled':
                water.setEnabled(true);
                water.setWater({ absorption: [0.3, 0.1, 0] });
                break;
        }
        return tick();
    };
    window.finish = async () => {
        const live = () => textures.filter((t) => gl.isTexture(t)).length;
        const before = live();
        water.dispose();
        water.dispose();
        await tick();
        const after = live();
        clock.end();
        const restored = !camera.targetTexture;
        const release = (await app.close()).status;
        for (const item of owned) item.destroy();
        return { before, after, restored, release };
    };
    return tick();
}
function delta(a, b, top) {
    let sum = 0,
        n = 0;
    for (let y = top ? 15 : 115; y < (top ? 85 : 185); y++)
        for (let x = 10; x < 390; x++) {
            const i = (y * a.width + x) * 4;
            for (let c = 0; c < 3; c++) {
                sum += Math.abs(a.data[i + c] - b.data[i + c]);
                n++;
            }
        }
    return sum / n;
}
function expected(v, k, d) {
    const s = v / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    const output = linear * Math.exp(-k * d);
    return Math.round(255 * (output <= 0.0031308 ? output * 12.92 : 1.055 * output ** (1 / 2.4) - 0.055));
}
async function run() {
    let browser;
    try {
        const inputs = [
            'src/air/rendering/screen-effect.ts',
            'src/air/rendering/screen-pass.ts',
            'src/air/rendering/render-target.ts',
        ];
        report.binding = verifyExampleProbeSources(root, bundle, inputs);
        await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
        browser = await require('playwright').chromium.launch({
            ...launchOptions('chromium'),
            headless: true,
            env: loopbackBrowserEnv(),
        });
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 400, height: 200 }, deviceScaleFactor: 1 });
        page.on('pageerror', (e) => report.errors.push(String(e)));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.goto('http://127.0.0.1:' + server.address().port + '/');
        report.initial = await page.evaluate(setup);
        const shots = {};
        for (const key of [
            'baseline',
            'absorption',
            'refract',
            'focusA',
            'focusB',
            'lut',
            'reset',
            'dof',
            'dofOff',
            'ssao',
            'ssaoOff',
            'mirror-base',
            'ssr',
            'ssrOff',
            'ssrMiss',
            'ssrMissOff',
            'disabled',
            'enabled',
            'resize',
        ]) {
            if (key === 'resize') {
                await page.setViewportSize({ width: 480, height: 240 });
                await page.waitForFunction(() => {
                    const canvas = document.getElementById('GameCanvas');
                    return canvas.width === 480 && canvas.height === 240;
                });
            }
            const info = await page.evaluate((name) => window.mode(name), key);
            const image = (shots[key] = PNG.sync.read(
                await page.locator('canvas').screenshot({ path: path.join(out, key + '.png') }),
            ));
            const rgb = (u, v) =>
                Array.from(
                    image.data
                        .subarray((Math.floor(v * image.height) * image.width + Math.floor(u * image.width)) * 4)
                        .slice(0, 3),
                );
            report.samples[key] = {
                width: info.width,
                height: info.height,
                dry: rgb(0.25, 0.25),
                near: rgb(0.25, 0.75),
                far: rgb(0.75, 0.75),
                mirror: rgb(0.375, 0.5),
                marker: rgb(0.59, 0.5),
            };
        }
        report.release = await page.evaluate(() => window.finish());
        const sample = report.samples;
        const close = (a, b) =>
            assert(
                a.every((v, i) => Math.abs(v - b[i]) <= 3),
                JSON.stringify({ a, b }),
            );
        assert.deepEqual(report.errors, []);
        assert(sample.baseline.near[0] > 120 && sample.baseline.near[2] < 120);
        for (const [label, distance] of [
            ['near', 2],
            ['far', 5],
        ]) {
            const reference = sample.baseline[label].map((v, i) => expected(v, [0.3, 0.1, 0][i], distance));
            for (const key of ['absorption', 'enabled', 'resize']) close(sample[key][label], reference);
            close(sample.lut[label], sample.baseline[label].slice().reverse());
        }
        assert.equal(sample.resize.width, 480);
        assert.equal(sample.resize.height, 240);
        const roi = (a, b, x0, x1) => {
            let error = 0,
                darkening = 0,
                count = 0;
            for (let y = 30; y < 170; y++)
                for (let x = x0; x < x1; x++) {
                    const index = (y * a.width + x) * 4;
                    for (let c = 0; c < 3; c++) {
                        const change = a.data[index + c] - b.data[index + c];
                        error += Math.abs(change);
                        darkening += change;
                        count++;
                    }
                }
            return { error: error / count, darkening: darkening / count };
        };
        report.depth = {
            inFocus: roi(shots.reset, shots.dof, 30, 170),
            blurred: roi(shots.reset, shots.dof, 230, 370),
            occluded: roi(shots.reset, shots.ssao, 30, 170),
            reflected: roi(shots['mirror-base'], shots.ssr, 143, 157),
            missed: roi(shots.ssrMissOff, shots.ssrMiss, 143, 157),
        };
        assert(report.depth.inFocus.error < 1 && report.depth.blurred.error > 5, JSON.stringify(report.depth));
        assert(report.depth.occluded.darkening > 3, JSON.stringify(report.depth));
        assert(report.depth.reflected.error > 25 && report.depth.missed.error < 1, JSON.stringify(report.depth));
        close(sample.ssr.mirror, [224, 32, 30]);
        close(sample.ssrMiss.mirror, [45, 55, 65]);
        close(sample.ssrMissOff.marker, sample['mirror-base'].marker);
        for (const [a, b] of [
            ['reset', 'dofOff'],
            ['reset', 'ssaoOff'],
            ['mirror-base', 'ssrOff'],
            ['mirror-base', 'ssrMissOff'],
        ])
            assert(shots[a].data.equals(shots[b].data), a + ' differs from ' + b);
        report.differences = {};
        for (const [a, b] of [
            ['baseline', 'refract'],
            ['focusA', 'focusB'],
            ['baseline', 'reset'],
            ['baseline', 'disabled'],
        ]) {
            const dry = delta(shots[a], shots[b], true),
                wet = delta(shots[a], shots[b], false);
            report.differences[b] = { dry, wet };
            assert(dry < 1);
            if (b === 'refract' || b === 'focusB') assert(wet > 4);
            else assert(wet < 1);
        }
        assert(
            report.release.before >= 3 &&
                report.release.after === 0 &&
                report.release.restored &&
                report.release.release === 'released',
        );
        assert.deepEqual(verifyExampleProbeSources(root, bundle, inputs), report.binding);
        report.completed = true;
    } catch (error) {
        report.failure = String(error.stack || error);
        process.exitCode = 1;
    } finally {
        await browser?.close();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
        console.log(report.failure ?? 'PASS aquarium');
    }
}
run();
