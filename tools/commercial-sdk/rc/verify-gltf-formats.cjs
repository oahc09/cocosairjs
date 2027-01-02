const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    { createHash } = require('node:crypto'),
    { chromium } = require('playwright'),
    { PNG } = require('pngjs');
// Usage from the repository: CHROME=<ordinary sandboxed Chromium> node <script> <installed SDK root> <sdk-release.json> <reviewed sha256> <new evidence directory>
const [installed, manifest, pin, destination] = process.argv.slice(2);
if (process.argv.length !== 6 || !process.env.CHROME)
    throw Error('Supply CHROME and exactly: installed SDK, release manifest, reviewed digest, new output');
const root = path.resolve(__dirname, '../../..'),
    sdk = path.resolve(installed, 'build');
const files = {
    '/sdk.mjs': path.join(sdk, 'npm/cocosair.module.js'),
    '/meshopt.mjs': path.join(sdk, 'gltf-decoders/meshopt/meshopt_decoder.mjs'),
    '/draco.js': path.join(sdk, 'gltf-decoders/draco/draco_decoder_nodejs.js'),
    '/draco.wasm': path.join(sdk, 'gltf-decoders/draco/draco_decoder.wasm'),
    '/basic.glb': path.join(root, 'examples/gltf-basic/assets/BoxTextured.glb'),
    '/meshopt.glb': path.join(root, 'examples/gltf-meshopt/assets/meshopt-khr.glb'),
    '/draco.glb': path.join(root, 'examples/gltf-draco/assets/draco.glb'),
};
const sh = (b) => createHash('sha256').update(b).digest('hex'),
    mime = {
        '.glb': 'model/gltf-binary',
        '.wasm': 'application/wasm',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
    };
const s = http.createServer((q, r) => {
    if (q.url === '/') {
        r.writeHead(200, { 'content-type': 'text/html' });
        return r.end(
            '<!doctype html><style>*{margin:0}canvas{display:block;width:420px;height:300px}</style><canvas width=420 height=300 id="c"></canvas>',
        );
    }
    if (!files[q.url]) {
        r.writeHead(404);
        return r.end();
    }
    r.writeHead(200, { 'content-type': mime[path.extname(q.url)] });
    fs.createReadStream(files[q.url]).pipe(r);
});
(async () => {
    let b;
    try {
        await new Promise((r) => s.listen(0, '127.0.0.1', r));
        const { readProfile, verifyInstallation } = await import('../cli/release-profile.mjs');
        const release = readProfile(manifest, pin);
        verifyInstallation(path.resolve(installed), release);
        const base = 'http://127.0.0.1:' + s.address().port,
            out = path.resolve(destination);
        fs.mkdirSync(out);
        b = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const results = [];
        for (const id of ['basic', 'meshopt', 'draco']) {
            const page = await b.newPage({ viewport: { width: 420, height: 300 }, deviceScaleFactor: 1 });
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            await page.route('**/*', (r) =>
                r
                    .request()
                    .url()
                    .startsWith(base + '/') || r.request().url().startsWith('blob:')
                    ? r.continue()
                    : r.abort(),
            );
            await page.goto(base);
            const canvas = page.locator('#c');
            const info = await page.evaluate(async (id) => {
                const m = await import('/sdk.mjs');
                const app = await m.createAirApp({ canvas: '#c' }),
                    scene = new m.Scene('RC02');
                const cam = new m.Node('camera');
                scene.addChild(cam);
                const camera = cam.addComponent(m.Camera);
                camera.projection = m.Camera.ProjectionType.PERSPECTIVE;
                camera.fov = 45;
                camera.near = 0.01;
                camera.far = 100;
                camera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
                camera.clearColor = new m.Color(32, 36, 44, 255);
                camera.visibility = m.Layers.Enum.DEFAULT;
                cam.setPosition(new m.Vec3(0, 1, 4));
                cam.lookAt(new m.Vec3(0, 0, 0));
                const ln = new m.Node('key');
                scene.addChild(ln);
                ln.setRotationFromEuler(-40, -30, 0);
                ln.addComponent(m.DirectionalLight).illuminance = 50000;
                app.run(scene);
                const fr = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                await fr();
                const raw = await (await fetch('/' + id + '.glb')).arrayBuffer(),
                    loader = new m.GLTFLoader();
                let missing = null;
                function requiredVariant(buf, ext) {
                    const v = new DataView(buf),
                        jl = v.getUint32(12, true),
                        body = JSON.parse(new TextDecoder().decode(buf.slice(20, 20 + jl)));
                    body.extensionsUsed = [...new Set([...(body.extensionsUsed || []), ext])];
                    body.extensionsRequired = [...new Set([...(body.extensionsRequired || []), ext])];
                    const text = new TextEncoder().encode(JSON.stringify(body)),
                        size = (text.length + 3) & ~3,
                        after = new Uint8Array(buf, 20 + jl),
                        copy = new Uint8Array(20 + size + after.length);
                    copy.set(new Uint8Array(buf, 0, 20));
                    copy.fill(32, 20, 20 + size);
                    copy.set(text, 20);
                    copy.set(after, 20 + size);
                    const w = new DataView(copy.buffer);
                    w.setUint32(8, copy.length, true);
                    w.setUint32(12, size, true);
                    return copy.buffer;
                }
                const ext =
                    id === 'basic'
                        ? 'RC_unsupported_demo'
                        : id === 'meshopt'
                          ? 'KHR_meshopt_compression'
                          : 'KHR_draco_mesh_compression';
                let optionalFallback = false;
                if (id === 'meshopt') {
                    const a = await new m.GLTFLoader().parseAsync(raw.slice(0), '/');
                    a.destroy();
                    optionalFallback = true;
                }
                try {
                    await new m.GLTFLoader().parseAsync(requiredVariant(raw, ext), '/');
                } catch (e) {
                    missing = String(e.code || e.message || e);
                }
                if (
                    !missing ||
                    (id !== 'basic' && missing !== 'GLTF_DECODER_MISSING') ||
                    (id === 'basic' && !/UNSUPPORTED|REQUIRED/.test(missing))
                )
                    throw Error('Wrong unsupported diagnostic: ' + id + ': ' + missing);
                const calls = [];
                if (id === 'meshopt') {
                    const imp = await import('/meshopt.mjs'),
                        native = m.createMeshoptDecoder(imp.MeshoptDecoder);
                    loader.setMeshoptDecoder({
                        async decodeGltfBufferAsync(...args) {
                            const r = await native.decodeGltfBufferAsync(...args);
                            calls.push({ encoded: args[2].byteLength, decoded: r.byteLength });
                            return r;
                        },
                    });
                } else if (id === 'draco') {
                    await new Promise((resolve, reject) => {
                        const s = document.createElement('script');
                        s.src = '/draco.js';
                        s.onload = resolve;
                        s.onerror = reject;
                        document.head.appendChild(s);
                    });
                    const binary = await (await fetch('/draco.wasm')).arrayBuffer(),
                        native = m.createDracoDecoder(() => window.DracoDecoderModule({ wasmBinary: binary }));
                    loader.setDRACODecoder({
                        async decodePrimitive(...args) {
                            const r = await native.decodePrimitive(...args);
                            calls.push({ encoded: args[0].byteLength, attributes: Object.keys(r.attributes || {}) });
                            return r;
                        },
                    });
                }

                const t = performance.now(),
                    a = await loader.parseAsync(raw.slice(0), '/'),
                    inst = a.instantiate();
                const elapsed = performance.now() - t;
                let meshes = 0;
                const mat = new m.Material();
                mat.initialize({ effectName: 'builtin-unlit' });
                mat.setProperty('mainColor', new m.Color(240, 150, 25, 255));
                inst.root.walk((n) => {
                    const r = n.getComponent(m.MeshRenderer);
                    if (r) {
                        meshes++;
                        if (id !== 'basic') r.material = mat;
                    }
                });
                if (!meshes) throw Error('no actual MeshRenderer');
                window.__mount = async () => {
                    scene.addChild(inst.root);
                    if (id === 'basic') m.frameObject(camera, inst.root);
                    else {
                        cam.setPosition(new m.Vec3(0.2, 0.6, 2.6));
                        cam.lookAt(new m.Vec3(0, 0.5, 0));
                    }
                    await fr();
                    await fr();
                };
                if (id !== 'basic' && !calls.length) throw Error('configured decoder was not actually called');
                return {
                    meshes,
                    missing,
                    optionalFallback,
                    calls,
                    inputBytes: raw.byteLength,
                    parseInstantiateMs: elapsed,
                };
            }, id);
            const before = await canvas.screenshot();
            await page.evaluate(() => window.__mount());
            await page.waitForTimeout(250);
            const after = await canvas.screenshot();
            const a = PNG.sync.read(before),
                z = PNG.sync.read(after);
            let diff = 0;
            for (let i = 0; i < a.data.length; i += 4)
                if (Math.max(...[0, 1, 2].map((k) => Math.abs(a.data[i + k] - z.data[i + k]))) > 8) diff++;
            if (diff < 30) throw Error(id + ' rendered ' + diff + ' changed pixels');
            if (errors.length) throw Error(id + ': ' + errors.join(';'));
            fs.writeFileSync(path.join(out, id + '.png'), after);
            const rr = {
                id,
                ...info,
                inputSha: sh(fs.readFileSync(files['/' + id + '.glb'])),
                changedPixelsVsEmpty: diff,
                viewport: [z.width, z.height],
                screenshotSha: sh(after),
                pageErrors: errors,
            };
            results.push(rr);
            console.log(JSON.stringify(rr));
            await page.close();
        }
        fs.writeFileSync(
            path.join(out, 'formats.json'),
            JSON.stringify(
                {
                    scope: 'Software WebGL2 cloud browser with reviewed offline npm SDK; not real GPU or offline encoding/rights sign-off.',
                    sdkSource: release.candidateCommit,
                    releaseManifestSha256: pin,
                    sdkSha256: sh(fs.readFileSync(files['/sdk.mjs'])),
                    sourceLicenseFiles: [
                        'examples/gltf-basic/assets/BoxTextured.LICENSE.md',
                        'examples/gltf-draco/assets/draco.LICENSE.md',
                        'examples/gltf-meshopt/assets/meshopt-khr.LICENSE.md',
                    ],
                    results,
                },
                null,
                2,
            ) + '\n',
        );
    } finally {
        await b?.close();
        s.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
