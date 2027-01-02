// Chromium pixel, indexed draw and texture lifetime probe for the public animation batch API.
// Usage: node tools/verify/animation-batching.cjs --out=output/<fresh> [--bundle=...]
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { launchOptions } = require('./browser-engines.cjs');
const { loopbackBrowserEnv } = require('./loopback-browser-env.cjs');
const { verifyExampleProbeSources } = require('./example-probe-source-binding.cjs');
const { serveStaticFile } = require('./static-file-response.cjs');

const root = path.resolve(__dirname, '../..');
const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
assert(args.out, '--out=<fresh-directory> required');
const out = path.resolve(root, args.out);
const bundle = path.resolve(root, args.bundle ?? 'build/cocosair.module.js');
fs.mkdirSync(out);
const report = { completed: false, subset: true, errors: [], frames: [] };
const server = http.createServer((req, res) => {
    if (req.url === '/sdk.js') return serveStaticFile(req, res, bundle, 'text/javascript');
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
        '<style>body{margin:0}canvas{width:640px;height:480px;display:block}</style><canvas id="GameCanvas" width="640" height="480"></canvas>',
    );
});

async function setup() {
    const cc = await import('/sdk.js');
    const app = await cc.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 1 });
    const scene = new cc.Scene('Animation atlas');
    const cameraNode = new cc.Node('Camera');
    scene.addChild(cameraNode);
    cameraNode.setPosition(0, 0, 10);
    const camera = cameraNode.addComponent(cc.Camera);
    Object.assign(camera, {
        projection: cc.Camera.ProjectionType.ORTHO,
        orthoHeight: 3,
        near: 0.1,
        far: 100,
        visibility: cc.Layers.Enum.DEFAULT,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(0, 0, 0, 255),
    });
    const gl = cc.director.root.device.gl;
    const atlasTextures = new Set(),
        draws = [];
    const draw = gl.drawElementsInstanced.bind(gl);
    gl.drawElementsInstanced = (mode, count, type, offset, instances) => {
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        const location = gl.getUniformLocation(program, 'animationAtlas');
        if (location) {
            const old = gl.getParameter(gl.ACTIVE_TEXTURE);
            gl.activeTexture(gl.TEXTURE0 + gl.getUniform(program, location));
            atlasTextures.add(gl.getParameter(gl.TEXTURE_BINDING_2D));
            gl.activeTexture(old);
            draws.push({ indices: count, instances });
        }
        draw(mode, count, type, offset, instances);
    };
    const quad = [-0.2, -0.2, 0, 0.2, -0.2, 0, 0.2, 0.2, 0, -0.2, 0.2, 0];
    const lift = quad.map((v, i) => (i % 3 === 1 ? v + 1 : v));
    const translation = (y) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, y, 0, 1];
    const base = {
        parent: scene,
        count: 4,
        indices: [0, 1, 2, 0, 2, 3],
        lod: { stepDistance: 13, freezeDistance: 19 },
    };
    const sample = { frameCount: 2, duration: 2 };
    const batches = [
        cc.createAirAnimationBatch({
            ...base,
            clip: { kind: 'vat', ...sample, positions: new Float32Array([...quad, ...lift]) },
            color: new cc.Vec4(1, 0, 0, 1),
        }),
        cc.createAirAnimationBatch({
            ...base,
            clip: {
                kind: 'skin',
                ...sample,
                positions: new Float32Array(quad),
                joints: new Uint16Array(Array(4).fill([0, 1, 0, 0]).flat()),
                weights: new Float32Array(Array(4).fill([0.5, 0.5, 0, 0]).flat()),
                jointMatrices: new Float32Array([
                    ...translation(0),
                    ...translation(0),
                    ...translation(0.5),
                    ...translation(1.5),
                ]),
            },
            color: new cc.Vec4(0, 1, 0, 1),
        }),
    ];
    for (const [row, batch] of batches.entries()) {
        for (let i = 0; i < 4; i++) {
            const position = new cc.Vec3(i * 2 - 3, 1 - 3 * row, [0, 0, -5, -12][i]);
            batch.setMatrix(i, cc.Mat4.fromTranslation(new cc.Mat4(), position));
            batch.setPlayback(i, i === 1 ? { phase: 0.5, speed: -2 } : { phase: 0, speed: 1 });
        }
        batch.commit();
    }
    app.run(scene);
    const clock = cc.createStepClock();
    clock.begin();
    await clock.step(0);
    let vertexUploads = 0,
        atlasUploads = 0;
    const sub = gl.bufferSubData.bind(gl),
        upload = gl.texSubImage2D.bind(gl);
    gl.bufferSubData = (target, ...args) => {
        if (target === gl.ARRAY_BUFFER) vertexUploads++;
        return sub(target, ...args);
    };
    gl.texSubImage2D = (...args) => {
        if (atlasTextures.has(gl.getParameter(gl.TEXTURE_BINDING_2D))) atlasUploads++;
        return upload(...args);
    };
    window.sample = async (time) => {
        draws.length = 0;
        for (const batch of batches) batch.setTime(time);
        await clock.step(0);
        return { time, draws, vertexUploads, atlasUploads };
    };
    window.finish = async () => {
        const before = [...atlasTextures].filter((t) => gl.isTexture(t)).length;
        for (const batch of batches) {
            batch.dispose();
            batch.dispose();
        }
        draws.length = 0;
        await clock.step(0);
        await clock.step(0);
        const after = [...atlasTextures].filter((t) => gl.isTexture(t)).length;
        clock.end();
        return { before, after, draws, release: (await app.close()).status };
    };
    return batches.map((b) => b.info);
}

async function run() {
    let browser;
    try {
        const files = [
            'src/air/animation/animation-atlas.ts',
            'src/air/animation/animation-material.ts',
            'src/air/animation/animation-batch.ts',
            'src/air/rendering/instance-batch.ts',
        ];
        report.binding = verifyExampleProbeSources(root, bundle, files);
        await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
        browser = await require('playwright').chromium.launch({
            ...launchOptions('chromium'),
            headless: true,
            env: loopbackBrowserEnv(),
        });
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
        page.on('pageerror', (e) => report.errors.push(String(e)));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.goto('http://127.0.0.1:' + server.address().port + '/');
        report.initial = await page.evaluate(setup);
        for (const [time, deltas] of [
            [0, [0, 1, 0, 0]],
            [0.25, [0.25, 0.5, 0, 0]],
            [1, [1, 1, 1, 0]],
            [1.75, [0.25, 0.5, 1, 0]],
        ]) {
            const observed = await page.evaluate((t) => window.sample(t), time);
            report.frames.push(observed);
            const image = PNG.sync.read(
                await page.locator('canvas').screenshot({ path: path.join(out, 'frame-' + time + '.png') }),
            );
            observed.rows = [];
            for (let row = 0; row < 2; row++) {
                const centers = [];
                observed.rows.push(centers);
                for (let lane = 0; lane < 4; lane++) {
                    let pixels = 0,
                        total = 0;
                    for (let y = 0; y < image.height; y++) {
                        for (let x = lane * 160; x < (lane + 1) * 160; x++) {
                            const i = (y * image.width + x) * 4;
                            if (image.data[i + row] > 180 && image.data[i + 1 - row] < 40) {
                                pixels++;
                                total += y + 0.5;
                            }
                        }
                    }
                    const expected = 240 - (1 - 3 * row + deltas[lane]) * 80;
                    centers.push({ pixels, y: total / pixels, expected });
                    assert(pixels > 800 && Math.abs(total / pixels - expected) < 2, JSON.stringify(centers));
                }
            }
            assert.deepEqual(observed.draws, Array(2).fill({ indices: 6, instances: 4 }));
            assert.equal(observed.vertexUploads, 0);
            assert.equal(observed.atlasUploads, 0);
        }
        report.lifetime = await page.evaluate(() => window.finish());
        assert.deepEqual(report.lifetime, { before: 2, after: 0, draws: [], release: 'released' });
        assert.deepEqual(report.errors, []);
        assert.deepEqual(verifyExampleProbeSources(root, bundle, files), report.binding);
        report.completed = true;
    } catch (error) {
        report.failure = String(error.stack || error);
        process.exitCode = 1;
    } finally {
        await browser?.close();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
        console.log(report.failure ?? 'PASS animation-batching');
    }
}
run();
