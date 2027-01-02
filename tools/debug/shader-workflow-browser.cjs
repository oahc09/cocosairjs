// Local Chromium pixel and ownership check. Always writes to a new directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { startExampleServer } = require('../verify/competitive/competitive-example-server.cjs');
const root = path.resolve(__dirname, '../..');
const arg = (name) => process.argv.find((v) => v.startsWith('--' + name + '='))?.split('=')[1];
const out = arg('out');
assert(out, 'Use --out=<new directory> [--bundle=<SDK>]');
fs.mkdirSync(out);
const bundle = path.resolve(root, arg('bundle') || 'build/cocosair.module.js');
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function run() {
    const report = { completed: false, subset: true, errors: [], frames: {} };
    let browser, server;
    try {
        const sdk = fs.readFileSync(bundle);
        const debug = require('esbuild').buildSync({
            stdin: {
                contents: 'export * from "./diagnostics"; export * from "./shader-workflow";',
                resolveDir: __dirname,
            },
            external: ['cocosair'],
            format: 'esm',
            bundle: true,
            write: false,
        }).outputFiles[0].text;
        report.sha256 = { sdk: sha(sdk), debug: sha(debug), collector: sha(fs.readFileSync(__filename)) };
        server = await startExampleServer(root);
        browser = await chromium.launch(require('../verify/browser-engines.cjs').launchOptions('chromium'));
        report.browser = browser.version();
        const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
        page.on('pageerror', (e) => report.errors.push(e.message));
        await page.route('**/probe.html', (route) =>
            route.fulfill({
                contentType: 'text/html',
                body: '<style>body{margin:0}</style><canvas id="GameCanvas"></canvas><script type="importmap">{"imports":{"cocosair":"/sdk.js"}}</script>',
            }),
        );
        for (const [url, body] of [
            ['sdk.js', sdk],
            ['debug.js', debug],
        ]) {
            await page.route('**/' + url, (route) => route.fulfill({ body, contentType: 'text/javascript' }));
        }
        let fragment = 'void main(){ cc_FragColor = vec4(0.,1.,0.,1.); }';
        await page.route('**/color.frag', (route) => route.fulfill({ body: fragment, contentType: 'text/plain' }));
        await page.goto(server.origin + '/probe.html');
        await page.evaluate(async () => {
            const cc = await import('/sdk.js');
            const { createAirShaderWorkflow, createAirDiagnosticsSession } = await import('/debug.js');
            const app = await cc.createAirApp({ canvas: '#GameCanvas' });
            const scene = new cc.Scene('Live shader');
            const eye = new cc.Node('eye');
            const quad = new cc.Node('preview');
            scene.addChild(eye);
            scene.addChild(quad);
            eye.setPosition(0, 0, 3);
            eye.addComponent(cc.Camera).clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
            const renderer = quad.addComponent(cc.MeshRenderer);
            renderer.mesh = cc.utils.createMesh(cc.primitives.quad());
            const original = new cc.Material();
            original.initialize({ effectName: 'builtin-unlit' });
            original.setProperty('mainColor', new cc.Color(0, 0, 255));
            renderer.setSharedMaterial(original, 0);
            app.run(scene);
            const decode = (body) => ({ name: 'preview', body, constants: ['tint'], defaults: { tint: [1, 0, 0, 1] } });
            const workflow = createAirShaderWorkflow({ renderer, decode });
            const diagnostics = createAirDiagnosticsSession({ app });
            Object.assign(window, { cc, app, diagnostics, workflow, renderer, decode, original });
        });
        const read = async (label, channel) => {
            const { png } = await page.evaluate(() => window.diagnostics.captureFrame());
            const bytes = Buffer.from(png.split(',')[1], 'base64');
            fs.writeFileSync(path.join(out, label + '.png'), bytes);
            const image = PNG.sync.read(bytes);
            const at = (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) * 4;
            const rgba = [...image.data.subarray(at, at + 4)];
            report.frames[label] = { rgba, sha256: sha(bytes) };
            assert(
                rgba[channel] > 200 && rgba.every((v, i) => i === channel || i === 3 || v < 20),
                label + ': ' + rgba,
            );
        };
        await read('original', 2);
        report.linked = await page.evaluate(() => {
            const { cc, workflow, decode } = window;
            const source = cc.createAirScreenEffect(decode('void main(){ cc_FragColor = tint; }'));
            const json = JSON.parse(
                JSON.stringify({ name: source.name, techniques: source.techniques, shaders: source.shaders }),
            );
            source.destroy();
            const linked = workflow.reload(json);
            window.oldName = linked.material.effectName;
            return linked.passes;
        });
        assert(report.linked[0].uniforms.some((u) => u.name.endsWith('tint')));
        await read('effect-json', 0);
        await page.evaluate(() => {
            window.workflow.watch(
                '/color.frag',
                (error) => {
                    window.failure = { code: error.code, stage: error.stage, log: error.driverLog };
                },
                120,
            );
        });
        await page.waitForFunction(
            () => window.renderer.getSharedMaterial(0).effectName !== window.oldName,
            undefined,
            { timeout: 5000 },
        );
        await read('updated', 1);
        report.live = await page.evaluate(async () => {
            window.green = window.renderer.getSharedMaterial(0);
            await window.diagnostics.profile({ frames: 4 });
            return {
                materials: window.diagnostics.inspectMaterials(),
                queues: await window.diagnostics.captureQueues(),
                budget: window.diagnostics.analyzeBudget({ targetFPS: 60, maxDraws: 0 }),
            };
        });
        assert(report.live.materials.some((m) => m.node === 'preview' && !m.instance && m.passes.length));
        assert(
            report.live.queues.cameras.some(
                (camera) =>
                    camera.status === 'available' &&
                    camera.camera.name === 'eye' &&
                    camera.queues.some((queue) =>
                        queue.entries.some(
                            (entry) =>
                                entry.node.name === 'preview' &&
                                entry.program === report.live.materials[0].passes[0].program,
                        ),
                    ),
            ),
        );
        assert(report.live.budget.checks.some((c) => c.metric === 'draws' && c.state === 'over'));
        fragment = 'void main(){ cc_FragColor = unknown_symbol; }';
        await page.waitForFunction(() => !!window.failure, undefined, { timeout: 5000 });
        report.compileFailure = await page.evaluate(() => window.failure);
        assert.equal(report.compileFailure.code, 'AIR_E_SHADER_COMPILE');
        assert.equal(report.compileFailure.stage, 'fragment');
        assert(await page.evaluate(() => window.renderer.getSharedMaterial(0) === window.green));
        await read('rollback', 1);
        fragment = 'void main(){ cc_FragColor = vec4(1.,0.,0.,1.); }';
        await page.waitForFunction(() => window.renderer.getSharedMaterial(0) !== window.green, undefined, {
            timeout: 5000,
        });
        await read('recovered', 0);
        report.restored = await page.evaluate(() => {
            const { workflow, renderer, original, cc } = window;
            const live = renderer.getSharedMaterial(0);
            const name = live.effectName;
            workflow.close();
            workflow.close();
            return renderer.getSharedMaterial(0) === original && !cc.EffectAsset.get(name) && !cc.isValid(live, true);
        });
        assert(report.restored);
        await read('closed', 2);
        await page.evaluate(async () => {
            window.diagnostics.close();
            await window.app.close();
        });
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
run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
