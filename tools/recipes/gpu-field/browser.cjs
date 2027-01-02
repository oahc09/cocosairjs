// Run from the repository root with --out=<new directory> [--bundle=<SDK>].
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const sha = (b) => require('node:crypto').createHash('sha256').update(b).digest('hex');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { startExampleServer } = require('../../verify/competitive/competitive-example-server.cjs');
const root = path.resolve(__dirname, '../../..');
const option = (key) => process.argv.find((a) => a.startsWith('--' + key + '='))?.slice(key.length + 3);
const out = option('out');
assert(out, 'Specify --out=<new directory>');
fs.mkdirSync(out);
const bundle = option('bundle') || 'build/cocosair.module.js';
async function run() {
    const report = { completed: false, subset: true, errors: [], frames: [] };
    let browser, server;
    try {
        const sdk = fs.readFileSync(bundle);
        const recipe = require('esbuild').buildSync({
            entryPoints: [path.join(__dirname, 'index.ts')],
            bundle: true,
            write: false,
            format: 'esm',
        }).outputFiles[0].text;
        report.sha256 = { sdk: sha(sdk), recipe: sha(recipe), probe: sha(fs.readFileSync(__filename)) };
        server = await startExampleServer(root);
        browser = await chromium.launch(require('../../verify/browser-engines.cjs').launchOptions('chromium'));
        const page = await browser.newPage({ viewport: { width: 384, height: 384 } });
        page.on('pageerror', (e) => report.errors.push(e.message));
        page.on('console', (m) => {
            if (m.type() === 'error') report.errors.push(m.text());
        });
        await page.route('**/field.html', (r) =>
            r.fulfill({
                contentType: 'text/html',
                body: '<style>body{margin:0}</style><canvas id="GameCanvas"></canvas>',
            }),
        );
        for (const [url, body] of [
            ['sdk.js', sdk],
            ['recipe.js', recipe],
        ])
            await page.route('**/' + url, (r) => r.fulfill({ body, contentType: 'text/javascript' }));
        await page.goto(server.origin + '/field.html');
        report.browser = browser.version();
        report.device = await page.evaluate(async () => {
            const cc = await import('/sdk.js'),
                { createParticleField } = await import('/recipe.js');
            const app = await cc.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 1 });
            const scene = new cc.Scene('Orbital field');
            const eye = new cc.Node('Camera');
            scene.addChild(eye);
            eye.setPosition(0, 0, 3);
            const camera = eye.addComponent(cc.Camera);
            camera.projection = cc.Camera.ProjectionType.ORTHO;
            camera.orthoHeight = 1;
            camera.clearColor = new cc.Color(0, 0, 0, 255);
            camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
            app.run(scene);
            const gl = cc.director.root.device.gl;
            const nativeDraw = gl.drawElementsInstanced,
                nativeUpload = gl.bufferSubData;
            const draws = [],
                uploads = [];
            let stream;
            gl.drawElementsInstanced = function (...args) {
                draws.push({ indices: args[1], instances: args[4] });
                return nativeDraw.apply(this, args);
            };
            gl.bufferSubData = function (...args) {
                if (args[0] === gl.ARRAY_BUFFER) {
                    uploads.push(args[2].byteLength);
                    if (args[2].byteLength === 640000) stream = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
                }
                return nativeUpload.apply(this, args);
            };
            const field = await createParticleField(cc, { backend: 'webgl2', parent: scene, count: 10000 });
            window.sample = async (mode) => {
                draws.length = uploads.length = 0;
                if (mode === 'dispose') {
                    field.dispose();
                    field.dispose();
                }
                if (mode === 'advance') for (let i = 0; i < 12; i++) field.step({ dt: 1 / 60 });
                if (mode === 'pointer')
                    field.step({ dt: 0, pointer: { x: 0.42, y: 0.15, strength: 18, radius: 0.75 } });
                if (mode === 'restored') field.step({ dt: 0 });
                return new Promise((resolve) =>
                    cc.director.once(cc.Director.EVENT_AFTER_DRAW, () => {
                        const result = {
                            draws: draws.slice(),
                            uploads: uploads.slice(),
                            error: gl.getError(),
                            png: app.canvas.toDataURL(),
                            info: field.info,
                            bufferBytes: cc.director.root.device.memoryStatus.bufferSize,
                            streamAlive: gl.isBuffer(stream),
                        };
                        resolve(result);
                    }),
                );
            };
            window.release = async () => {
                gl.drawElementsInstanced = nativeDraw;
                gl.bufferSubData = nativeUpload;
                return app.close();
            };
            return { renderer: gl.getParameter(gl.RENDERER), creationUploads: uploads.slice() };
        });
        const images = {};
        assert(report.device.creationUploads.includes(640000));
        for (const mode of ['initial', 'paused', 'advance', 'pointer', 'restored', 'dispose']) {
            const { png, ...stats } = await page.evaluate((m) => window.sample(m), mode);
            const bytes = Buffer.from(png.split(',')[1], 'base64');
            fs.writeFileSync(path.join(out, mode + '.png'), bytes);
            const image = PNG.sync.read(bytes);
            images[mode] = image.data;
            let lit = 0;
            for (let i = 0; i < image.data.length; i += 4) if (Math.max(...image.data.subarray(i, i + 3)) > 20) lit++;
            report.frames.push({ mode, lit, sha256: sha(bytes), ...stats });
            assert.equal(stats.error, 0);
            assert.deepEqual(stats.draws, mode === 'dispose' ? [] : [{ indices: 6, instances: 10000 }]);
            assert.deepEqual(stats.uploads, []);
            assert.equal(stats.streamAlive, mode !== 'dispose');
            if (mode === 'dispose') {
                assert(stats.info.disposed && !stats.info.gpuBytes && !stats.info.cpuBytes);
                assert.equal(lit, 0);
                assert(stats.bufferBytes <= report.frames[0].bufferBytes - 640000);
            } else assert(lit > 1000);
        }
        assert(images.initial.equals(images.paused));
        assert(!images.advance.equals(images.paused));
        assert(!images.pointer.equals(images.advance));
        assert(images.restored.equals(images.advance));
        report.closed = (await page.evaluate(() => window.release())).status;
        assert.equal(report.closed, 'released');
        assert.deepEqual(report.errors, []);
        assert.equal(sha(fs.readFileSync(bundle)), report.sha256.sdk);
        report.completed = true;
    } catch (e) {
        report.failure = e.stack;
        throw e;
    } finally {
        await browser?.close();
        await server?.close();
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
