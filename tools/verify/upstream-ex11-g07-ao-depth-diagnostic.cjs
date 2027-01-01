const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict');
const sourceRoot = path.resolve(process.env.AIR_BUILD_SOURCE_ROOT || '');
assert(process.env.AIR_BUILD_SOURCE_ROOT, 'use exact actual compiler/source root');
const { prepareCustomPipelineWorkspace, relative: customAssets } = require(
    path.join(sourceRoot, 'tools/verify/upstream-custom-pipeline-workspace.cjs'),
);
const { chromium } = require('playwright'),
    { verifySourceBinding } = require(path.join(sourceRoot, 'tools/build/source-binding.cjs'));
// Read-only original Gallery staging and official sequence; extra GPU readback only.
const root = sourceRoot,
    sdk = path.resolve(process.env.AIR_SDK_DIR || path.join(root, 'build')),
    example = 'examples/sunlit-water-laboratory',
    out = process.env.AIR_RECEIPT_PNG_DIR;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function main() {
    const binding = verifySourceBinding(root, path.join(sdk, 'cocosair.module.js'));
    assert(binding.matches, JSON.stringify(binding));
    const stage = prepareCustomPipelineWorkspace(root, example.slice(9));
    const types = {
        '.js': 'application/javascript',
        '.mjs': 'application/javascript',
        '.json': 'application/json',
        '.html': 'text/html',
        '.wasm': 'application/wasm',
        '.bin': 'application/octet-stream',
        '.png': 'image/png',
    };
    let aoDepthDiagnostic = null;
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost'),
            rel = decodeURIComponent(url.pathname).replace(/^\//, '');
        const allowed =
            rel.startsWith(example + '/') ||
            rel.startsWith(customAssets + '/') ||
            rel === 'examples/shared/asset-lifecycle.js' ||
            rel.startsWith('build/');
        if (!allowed) return res.writeHead(404).end();
        const base = rel.startsWith('build/') ? sdk : stage.serveRoot,
            f = path.resolve(
                base,
                rel.startsWith('build/') ? rel.slice(6) : rel.endsWith('/') ? rel + 'index.html' : rel,
            );
        if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile())
            return res.writeHead(404).end();
        if (process.env.AIR_G07_GRID_FIX && rel === customAssets + '/custom-effects.json') {
            // Independent same-scene local intervention; not final SDK acceptance.
            const original = fs.readFileSync(f), data = JSON.parse(original);
            const hbao = data.find((d) => d.name === 'pipeline/post-process/hbao');
            const hashes = [3465281292, 2628481242, 3381939462];
            const replacements = [
                ['#define g_AOResolution cc_screenSize.xy', '#define g_AOResolution vec2(textureSize(DepthTex, 0))'],
                ['#define g_InvAOResolution cc_screenSize.zw', '#define g_InvAOResolution (1.0 / vec2(textureSize(DepthTex, 0)))'],
                ['#define g_InvFullResolution cc_screenSize.zw', '#define g_InvFullResolution (1.0 / vec2(textureSize(DepthTex, 0)))'],
            ];
            const matched = hbao.shaders.filter((s) => hashes.includes(s.hash));
            assert.equal(matched.length, 3);
            for (const shader of matched) for (const [old, replacement] of replacements) {
                assert.equal(shader.glsl4.frag.split(old).length, 2);
                shader.glsl4.frag = shader.glsl4.frag.replace(old, replacement);
            }
            const changed = Buffer.from(JSON.stringify(data));
            aoDepthDiagnostic = {scope:'local native depth grid shader change; not production SDK acceptance', input:sha(original), output:sha(changed), hashes, replacements};
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(changed);
            return;
        }
        if (process.env.AIR_G07_GRID_PROBE && rel === customAssets + '/custom-effects.json') {
            // Read actual fragment-visible cc_screenSize, not inferred graph
            // sizes. Four constant vertical stripes encode little-endian
            // width and height in R; blurX transports main AO probe unchanged,
            // blurY separately encodes actual native textureSize(DepthTex).
            const original = fs.readFileSync(f),
                data = JSON.parse(original);
            const effect = data.find((d) => d.name === 'pipeline/post-process/hbao');
            const patch = (hash, old, replacement) => {
                const shader = effect.shaders.find((s) => s.hash === hash);
                assert(shader && shader.glsl4.frag.split(old).length === 2);
                shader.glsl4.frag = shader.glsl4.frag.replace(old, replacement);
            };
            const mainOld = '  float ao = CalculateAO(v_uv);\n  fragColor = vec4(ao, ao, ao, 1.0);';
            const blurXOld = '  float ao = BlurCore(v_uv, vec2(1.0, 0.0));\n  fragColor = vec4(ao, ao, ao, 1.0);';
            const blurYOld = '  float ao = BlurCore(v_uv, vec2(0.0, 1.0));\n  fragColor = vec4(ao, ao, ao, 1.0);';
            const encode = (dims) => `  ivec2 dims = ${dims};
  int stripe = clamp(int(v_uv.x*4.0),0,3);
  int value = stripe < 2 ? dims.x : dims.y;
  float digit = float((stripe % 2 == 0) ? (value % 256) : (value / 256))/255.0;
  fragColor=vec4(digit,digit,digit,1.0);`;
            patch(3465281292, mainOld, encode('ivec2(cc_screenSize.xy)'));
            patch(2628481242, blurXOld, '  fragColor=texture(AOTexNearest,v_uv);');
            patch(3381939462, blurYOld, encode('textureSize(DepthTex,0)'));
            const changed = Buffer.from(JSON.stringify(data));
            aoDepthDiagnostic = {
                scope: 'native GLSL4 grid uniform observation only; diagnostic images not quality acceptance',
                input: sha(original),
                output: sha(changed),
                hashes: [3465281292, 2628481242, 3381939462],
            };
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(changed);
            return;
        }
        if (process.env.AIR_HBAO_NATIVE_DEPTH && rel === customAssets + '/custom-effects.json') {
            // Explicit one-factor local diagnostic only, not a production effect override.
            const original = fs.readFileSync(f),
                data = JSON.parse(original);
            const hbao = data.find((d) => d.name === 'pipeline/post-process/hbao');
            const hashes = [3465281292, 2628481242, 3381939462];
            const old = 'depthHS = textureLod(DepthTex, fixUV(uv), 0.0).r * 2.0 - 1.0;';
            const matched = hbao.shaders.filter((s) => hashes.includes(s.hash));
            assert.equal(matched.length, 3);
            for (const shader of matched) {
                assert.equal(shader.glsl4.frag.split(old).length, 2);
                shader.glsl4.frag = shader.glsl4.frag.replace(old, 'depthHS = textureLod(DepthTex, fixUV(uv), 0.0).r;');
            }
            const changed = Buffer.from(JSON.stringify(data));
            aoDepthDiagnostic = {
                input: sha(original),
                output: sha(changed),
                hashes,
                scope: 'Native GLSL4 only, exact pinned stock HBAO depth lookup; diagnostic asset only',
            };
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(changed);
            return;
        }
        res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    const result = {
        sdkSha256: sha(fs.readFileSync(path.join(sdk, 'cocosair.module.js'))),
        binding,
        workspace: stage.receipt,
        rows: [],
    };
    try {
        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.CHROME_BIN,
            args: [
                '--no-sandbox',
                '--use-angle=swiftshader',
                '--enable-unsafe-swiftshader',
                '--ignore-gpu-blocklist',
                '--use-webgpu-adapter=swiftshader',
                '--use-vulkan=swiftshader',
                '--enable-features=Vulkan',
                '--disable-vulkan-surface',
                '--enable-unsafe-webgpu',
            ],
        });
        result.browser = browser.version();
        if (process.env.AIR_PLANAR_ORACLE) {
            const page = await browser.newPage({ viewport: { width: 160, height: 160 }, deviceScaleFactor: 1 }),
                row = { backend: 'webgpu', errors: [], warnings: [], external: [], shots: [] };
            result.rows.push(row);
            page.on('pageerror', (e) => {
                row.errors.push(e.message);
                console.error(e.message);
            });
            await page.route('**/*', (r) => {
                if (
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/')
                )
                    return r.continue();
                row.external.push(r.request().url());
                return r.abort();
            });
            try {
                await page.goto(origin + '/' + example + '/planar-oracle.html');
                await Promise.race([
                    page.waitForFunction(() => window.oracleDone, undefined, { timeout: 60000 }),
                    new Promise((_, reject) => page.once('pageerror', reject)),
                ]);
                const actual = await page.evaluate(() => ({
                    receipt: window.oracleReceipt,
                    error: window.oracleError,
                }));
                if (actual.receipt?.captures) {
                    for (const [name, png] of Object.entries(actual.receipt.captures)) {
                        const bytes = Buffer.from(png, 'base64');
                        if (out) {
                            fs.mkdirSync(out, { recursive: true });
                            fs.writeFileSync(path.join(out, name + '.png'), bytes);
                        }
                        row.shots.push({ name, sha256: sha(bytes), bytes: bytes.length });
                    }
                    delete actual.receipt.captures;
                }
                row.oracle = actual.receipt;
                row.closed = true;
                assert(!actual.error, actual.error);
                assert(actual.receipt?.ok, JSON.stringify(actual.receipt));
            } catch (e) {
                row.failure = e.stack || String(e);
                console.error(row.failure);
            } finally {
                await page.close();
            }
            if (row.failure) process.exitCode = 1;
            return;
        }

        for (const backend of process.env.AIR_TEST_BACKEND ? [process.env.AIR_TEST_BACKEND] : ['webgpu', 'webgl2']) {
            const viewport = process.env.AIR_TEST_SMALL ? { width: 364, height: 384 } : { width: 640, height: 400 };
            const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
            const row = { backend, viewport, errors: [], warnings: [], external: [], shots: [], steps: [] };
            result.rows.push(row);
            page.on('pageerror', (e) => {
                row.errors.push(e.message);
                console.error(backend, 'PAGE', e.message);
            });
            page.on('console', (m) => {
                if (m.type() === 'error') {
                    row.errors.push(m.text().slice(0, 2500));
                    console.error(backend, 'CONSOLE', m.text().slice(0, 2500));
                } else if (m.type() === 'warning') {
                    row.warnings.push(m.text().slice(0, 1000));
                    console.error(backend, 'WARN', m.text().slice(0, 1000));
                }
            });
            page.on('response', (r) => {
                if (r.status() >= 400) console.error(backend, r.status(), r.url());
            });
            await page.route('**/*', (r) => {
                if (
                    r
                        .request()
                        .url()
                        .startsWith(origin + '/')
                )
                    return r.continue();
                row.external.push(r.request().url());
                return r.abort();
            });
            async function nativeSample(name) {
                return page.evaluate(async (name) => {
                    const lab = window.__airSunlit,
                        gpu = lab.device,
                        texture = lab.targets()?.[name];
                    if (!texture) return null;
                    const width = texture.width,
                        height = texture.height,
                        depth = texture.format.startsWith('depth'),
                        size = width * height * 16;
                    const code = depth
                        ? '@group(0) @binding(0) var t:texture_depth_2d; @group(0) @binding(1) var<storage,read_write> out:array<vec4f>; @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){let d=textureDimensions(t);if(any(id.xy>=d)){return;}out[id.y*d.x+id.x]=vec4f(textureLoad(t,vec2i(id.xy),0),0,0,1);}'
                        : '@group(0) @binding(0) var t:texture_2d<f32>; @group(0) @binding(1) var<storage,read_write> out:array<vec4f>; @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){let d=textureDimensions(t);if(any(id.xy>=d)){return;}out[id.y*d.x+id.x]=textureLoad(t,vec2i(id.xy),0);}';
                    const module = gpu.createShaderModule({ code }),
                        pipe = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } }),
                        b = gpu.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
                        read = gpu.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
                    try {
                        const group = gpu.createBindGroup({
                            layout: pipe.getBindGroupLayout(0),
                            entries: [
                                { binding: 0, resource: texture.createView(depth ? { aspect: 'depth-only' } : {}) },
                                { binding: 1, resource: { buffer: b } },
                            ],
                        });
                        const e = gpu.createCommandEncoder(),
                            pass = e.beginComputePass();
                        pass.setPipeline(pipe);
                        pass.setBindGroup(0, group);
                        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
                        pass.end();
                        e.copyBufferToBuffer(b, 0, read, 0, size);
                        gpu.queue.submit([e.finish()]);
                        await read.mapAsync(GPUMapMode.READ);
                        const data = new Float32Array(read.getMappedRange()),
                            hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
                                .map((v) => v.toString(16).padStart(2, '0'))
                                .join('');
                        let min = [Infinity, Infinity, Infinity, Infinity],
                            max = [-Infinity, -Infinity, -Infinity, -Infinity],
                            sum = [0, 0, 0, 0],
                            covered = 0,
                            opaque = 0,
                            bad = 0;
                        for (let i = 0; i < data.length; i += 4) {
                            if (data[i + 3] > 0.001) covered++;
                            if (data[i + 3] > 0.999) opaque++;
                            for (let c = 0; c < 4; c++) {
                                const v = data[i + c];
                                if (!Number.isFinite(v)) bad++;
                                min[c] = Math.min(min[c], v);
                                max[c] = Math.max(max[c], v);
                                sum[c] += v;
                            }
                        }
                        return { width, height, format: texture.format, hash, min, max, sum, covered, opaque, bad };
                    } finally {
                        read.destroy();
                        b.destroy();
                    }
                }, name);
            }
            async function screenshot(name) {
                const image = await page.locator('canvas').screenshot({ timeout: 30000 });
                if (out) {
                    fs.mkdirSync(out, { recursive: true });
                    fs.writeFileSync(path.join(out, backend + '-' + name + '.png'), image);
                }
                row.shots.push({ name, sha256: sha(image), bytes: image.length });
            }
            async function captureAoDepth(name) {
                const diagnostic = await page.evaluate(async () => {
                    const cc = await import('/build/cocosair.module.js');
                    const api = window.__airSunlit,
                        state = api.state(),
                        gpu = api.device,
                        pipeline = cc.director.root.pipeline;
                    const graph = state.graph;
                    const y = graph.find((r) => r.name?.startsWith('CameraHBAOBluredYPass'));
                    const x = graph.find((r) => r.name?.startsWith('CameraHBAOBluredXPass'));
                    if (!y || !x || y.outputs.length !== 1 || x.outputs.length !== 1)
                        throw Error('Actual HBAO render graph targets unavailable: ' + JSON.stringify(graph));
                    const getResource = (r) =>
                        pipeline._executor?._context.deviceTextures.get(r.outputs[0])?.texture?.getTextureHandle();
                    const attachments = cc.getAirVolumetricOpaqueAttachments(api.camera);
                    const camera = api.camera.camera;
                    const builder = cc.rendering.getCustomPipeline('Custom');
                    const pass = builder.getCameraPasses(camera).find((p) => p.name === 'HBAOPass');
                    const params = pass?._hbaoParams;
                    if (!params) throw Error('Actual HBAO params unavailable');
                    const vec = (v) => [v.x, v.y, v.z, v.w];
                    async function read(t, label) {
                        if (!t || !(t.usage & GPUTextureUsage.TEXTURE_BINDING))
                            throw Error(label + ' actual sampled GPU texture unavailable');
                        const depth = t.format.startsWith('depth'),
                            w = t.width,
                            h = t.height,
                            size = w * h * 4;
                        const texType = depth ? 'texture_depth_2d' : 'texture_2d<f32>';
                        const sample = depth ? 'textureLoad(t,vec2i(i.xy),0)' : 'textureLoad(t,vec2i(i.xy),0).r';
                        const code = `@group(0) @binding(0) var t:${texType}; @group(0) @binding(1) var<storage,read_write> data:array<f32>; @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) i:vec3u){if(i.x<${w}u && i.y<${h}u){data[i.y*${w}u+i.x]=${sample};}}`;
                        const module = gpu.createShaderModule({ code }),
                            pipe = gpu.createComputePipeline({
                                layout: 'auto',
                                compute: { module, entryPoint: 'main' },
                            });
                        const data = gpu.createBuffer({
                            size,
                            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
                        });
                        const buffer = gpu.createBuffer({
                            size,
                            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
                        });
                        gpu.pushErrorScope('validation');
                        try {
                            const group = gpu.createBindGroup({
                                layout: pipe.getBindGroupLayout(0),
                                entries: [
                                    { binding: 0, resource: t.createView(depth ? { aspect: 'depth-only' } : {}) },
                                    { binding: 1, resource: { buffer: data } },
                                ],
                            });
                            const encoder = gpu.createCommandEncoder(),
                                cp = encoder.beginComputePass();
                            cp.setPipeline(pipe);
                            cp.setBindGroup(0, group);
                            cp.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
                            cp.end();
                            encoder.copyBufferToBuffer(data, 0, buffer, 0, size);
                            gpu.queue.submit([encoder.finish()]);
                            const validation = (await gpu.popErrorScope())?.message ?? null;
                            if (validation) throw Error(label + ':' + validation);
                            await buffer.mapAsync(GPUMapMode.READ);
                            const raw = new Uint8Array(buffer.getMappedRange());
                            let binary = '';
                            for (let i = 0; i < raw.length; i += 0x4000)
                                binary += String.fromCharCode(...raw.subarray(i, i + 0x4000));
                            return { width: w, height: h, format: t.format, usage: t.usage, bytes: btoa(binary) };
                        } finally {
                            data.destroy();
                            buffer.destroy();
                        }
                    }
                    return {
                        scale: state.scale,
                        frame: state.frames,
                        depthInfo: state.depthInfo,
                        graph: [x, y],
                        projection: Array.from(cc.Mat4.toArray([], camera.matProj)),
                        inverseProjection: Array.from(cc.Mat4.toArray([], camera.matProjInv)),
                        view: Array.from(cc.Mat4.toArray([], camera.matView)),
                        captureInverseViewProjection: Array.from(attachments.inverseViewProjection),
                        rasterUVOffset: attachments.sceneDepthRasterUVOffset,
                        hbao: {
                            radius: vec(params.radiusParam),
                            misc: vec(params.miscParam),
                            uv: vec(params.uvDepthToEyePosParams),
                            blur: vec(params.blurParam),
                        },
                        textures: {
                            aoY: await read(getResource(y), 'AO blurY final'),
                            aoX: await read(getResource(x), 'AO blurX'),
                            depth: await read(attachments.sceneDepth, 'Actual opaque depth'),
                        },
                    };
                });
                assert(out, 'diagnostic needs AIR_RECEIPT_PNG_DIR');
                for (const [label, t] of Object.entries(diagnostic.textures)) {
                    const bytes = Buffer.from(t.bytes, 'base64');
                    assert.equal(bytes.length, t.width * t.height * 4);
                    delete t.bytes;
                    t.file = name + '-' + label + '.f32';
                    t.sha256 = sha(bytes);
                    fs.writeFileSync(path.join(out, t.file), bytes);
                }
                (row.aoDepthDiagnostics ??= []).push({ name, ...diagnostic });
            }
            async function step(name, n = 1, set = null) {
                const t = Date.now();
                if (set) await page.evaluate(async ([k, v]) => await window.__airSunlit.set(k, v), set);
                await page.evaluate(async (n) => window.__airSunlit.step(n), n);
                const state = await page.evaluate(() => window.__airSunlit.state());
                const record = { name, millis: Date.now() - t, state };
                if (backend === 'webgpu') {
                    if (name === 'initial' || name.startsWith('native-') || name === 'resized')
                        record.ui = await nativeSample('ui');
                    if (name.startsWith('channel-') && name.slice(8) !== 'gi')
                        record.texture = await nativeSample(name.slice(8));
                    if (name.endsWith('-off') || name.endsWith('-restored'))
                        record.scene = await nativeSample(name.startsWith('volume') ? 'volume' : 'scene');
                }
                row.steps.push(record);
                assert(!state.error, state.error);
                await screenshot(name);
                if (backend === 'webgpu' && ['native-100', 'native-67', 'native-50'].includes(name))
                    await captureAoDepth(name);
                return state;
            }
            try {
                await page.goto(
                    origin +
                        '/' +
                        example +
                        '/?step=1&renderer=' +
                        backend +
                        (process.env.AIR_CRAFTED !== undefined
                            ? '&crafted=' + encodeURIComponent(process.env.AIR_CRAFTED)
                            : '') +
                        (process.env.AIR_LOOKDEV ? '&look=' + encodeURIComponent(process.env.AIR_LOOKDEV) : ''),
                );
                await Promise.race([
                    page.waitForFunction(() => !!window.__airSunlit, undefined, { timeout: 90000 }),
                    new Promise((_, reject) => page.once('pageerror', reject)),
                ]);
                if (backend === 'webgpu')
                    await page.evaluate(() => {
                        window.__sunlitNativeErrors = [];
                        window.__airSunlit.device.addEventListener('uncapturederror', (e) =>
                            window.__sunlitNativeErrors.push(e.error.message),
                        );
                    });
                const initial = await step('initial', 3);
                assert(initial.frames > 0);
                assert.equal(initial.crafted, process.env.AIR_CRAFTED !== '0');
                if (process.env.AIR_G07_VARIANT_PROBE) {
                    assert.equal(backend, 'webgpu');
                    row.variantProbe = await page.evaluate(async () => {
                        const cc = await import('/build/cocosair.module.js');
                        const pass = cc.rendering.getCustomPipeline('Custom').pipelines.get('forward').find((p) => p.name === 'HBAOPass');
                        const stock = cc.EffectAsset.get('pipeline/post-process/hbao');
                        const variant = cc.EffectAsset.get('air-hbao-native-grid');
                        const info = (effect) => effect && ({name:effect.name, shaders:effect.shaders.map(s=>({name:s.name,hash:s.hash,depthDecl:s.glsl4?.frag.split('\n').find(l=>l.includes('sampler2D DepthTex;')),anchors:s.glsl4?.frag.split('\n').filter(l=>l.startsWith('#define g_AOResolution')||l.startsWith('#define g_InvAOResolution')||l.startsWith('#define g_InvFullResolution'))})),programs:effect.techniques.flatMap(t=>t.passes.map(p=>p.program))});
                        return {device:cc.director.root.device.gfxAPI,enum:cc.gfx.API.WEBGPU,deviceManager:cc.gfx.deviceManager?.gfxDevice?.gfxAPI,passGetter:Object.getOwnPropertyDescriptor(Object.getPrototypeOf(pass),'material')?.get?.toString(), material:info(pass.material.effectAsset), stock:info(stock),variant:info(variant),passPrograms:pass.material.passes.map(p=>p.program)};
                    });
                } else if (process.env.AIR_G07_GRID_PROBE) {
                    assert.equal(backend, 'webgpu');
                    await step('native-100', 3);
                    await step('native-67', 3, ['scale', 0.67]);
                    await step('native-50', 3, ['scale', 0.5]);
                } else if (process.env.AIR_LOOKDEV_DIAG) {
                    assert(backend === 'webgpu');
                    for (const mode of ['base', 'ao', 'light', 'combined']) {
                        await step('look-' + mode, 16, ['lookdev', mode]);
                        const info = row.steps.at(-1).state;
                        assert(info.temporal?.active);
                    }
                    for (const mode of ['ao', 'light', 'combined'])
                        assert.notEqual(
                            row.shots.find((r) => r.name === 'look-base').sha256,
                            row.shots.find((r) => r.name === 'look-' + mode).sha256,
                        );
                } else if (process.env.AIR_REFLECTION_CLIP_DIAG) {
                    assert(backend === 'webgpu');
                    await page.evaluate(() => window.__airSunlit.set('reflectionClip', false));
                    await step('clip-off', 16, ['debug', 'reflection']);
                    await step('final-unclipped', 16, ['debug', 'final']);
                    await page.evaluate(() => window.__airSunlit.set('reflectionClip', true));
                    await step('clip-on', 16, ['debug', 'reflection']);
                    await step('final-clipped', 16, ['debug', 'final']);
                    assert.notEqual(
                        row.shots.find((r) => r.name === 'clip-off').sha256,
                        row.shots.find((r) => r.name === 'clip-on').sha256,
                    );
                    assert.notEqual(
                        row.shots.find((r) => r.name === 'final-unclipped').sha256,
                        row.shots.find((r) => r.name === 'final-clipped').sha256,
                    );
                } else if (process.env.AIR_DECK_DIAG) {
                    await page.evaluate(() => window.__airSunlit.set('deckSelfShadow', true));
                    await step('deck-cast', Number(process.env.AIR_SSIM_STEPS || 16), [
                        'feedback',
                        Number(process.env.AIR_SSIM_FEEDBACK || 0.9),
                    ]);
                    await step('deck-receive-only', Number(process.env.AIR_SSIM_STEPS || 16), [
                        'deckSelfShadow',
                        false,
                    ]);
                    await step('deck-receive-67', Number(process.env.AIR_SSIM_STEPS || 16), ['scale', 0.67]);
                    await step('deck-receive-50', Number(process.env.AIR_SSIM_STEPS || 16), ['scale', 0.5]);
                } else if (!process.env.AIR_PILOT) {
                    if (backend === 'webgpu') {
                        assert(initial.giProgress?.ready);
                        assert(initial.temporal?.active);
                        assert(initial.historyAvailable);
                        assert(initial.depthInfo?.width === viewport.width);
                        for (const [key, value] of [
                            ['reflection', false],
                            ['refraction', false],
                            ['caustics', false],
                            ['gi', false],
                            ['volume', false],
                            ['waves', false],
                            ['bloom', false],
                        ]) {
                            await step(key + '-off', 3, [key, value]);
                            await step(key + '-restored', 3, [key, true]);
                        }
                        for (const channel of [
                            'scene',
                            'history',
                            'reflection',
                            'refraction',
                            'caustics',
                            'depth',
                            'gi',
                            'ui',
                        ])
                            await step('channel-' + channel, 1, ['debug', channel]);
                        await step('native-100', 16, ['debug', 'final']);
                        await step('native-67', 16, ['scale', 0.67]);
                        await step('native-50', 16, ['scale', 0.5]);
                        const scales = row.steps.filter((x) =>
                            ['native-100', 'native-67', 'native-50'].includes(x.name),
                        );
                        assert(
                            scales.every(
                                (x) =>
                                    x.ui &&
                                    x.ui.covered > 0 &&
                                    x.ui.covered < viewport.width * viewport.height &&
                                    x.ui.bad === 0,
                            ),
                            JSON.stringify(scales.map((x) => x.ui)),
                        );
                        assert.equal(
                            new Set(scales.map((x) => x.ui.hash)).size,
                            1,
                            'native UI pixels must be bit identical across scales',
                        );
                        assert.deepEqual(
                            scales.map((x) => x.state.depthInfo.width),
                            [viewport.width, Math.floor(viewport.width * 0.67), Math.floor(viewport.width * 0.5)],
                        );
                        for (const key of ['reflection', 'refraction', 'caustics', 'gi', 'volume', 'waves', 'bloom']) {
                            const off = row.shots.find((x) => x.name === key + '-off'),
                                on = row.shots.find((x) => x.name === key + '-restored');
                            assert(
                                off && on && off.sha256 !== on.sha256,
                                key + ' switch must change actual full rendered frame',
                            );
                        }

                        await step('pose-cut', 4, ['pose', 1]);
                        await step('motion', 8, ['playing', true]);
                        await step('motion-paused', 2, ['playing', false]);
                        await page.setViewportSize({ width: 364, height: 384 });
                        await page.waitForFunction(
                            () => {
                                const s = window.__airSunlit.state();
                                return s.extent[0] === 364 && s.extent[1] === 384;
                            },
                            undefined,
                            { timeout: 12000 },
                        );
                        await step('resized', 4);
                        await page.evaluate(() => window.__airSunlit.reset());
                        await step('reset', 4);
                        row.nativeErrors = await page.evaluate(() => window.__sunlitNativeErrors);
                        assert.deepEqual(row.nativeErrors, []);
                    } else {
                        assert.equal(initial.capability.native, false);
                        assert.equal(initial.capability.gi, false);
                        await step('fallback-motion', 4, ['playing', true]);
                    }
                }
                await page.evaluate(() => window.__airSunlit.close());
                row.closed = true;
            } catch (e) {
                row.failure = e.stack || String(e);
                console.error(row.failure);
                try {
                    await screenshot('failure');
                } catch {}
                try {
                    row.lastState = await page.evaluate(() => window.__airSunlit?.state());
                } catch {}
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
        if (aoDepthDiagnostic) result.aoDepthDiagnostic = aoDepthDiagnostic;
        console.log(JSON.stringify(result, null, 2));
    }
    for (const row of result.rows) {
        assert(!row.failure, row.failure);
        assert.deepEqual(row.errors, []);
        assert.deepEqual(row.external, []);
        assert(row.closed);
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
