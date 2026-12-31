import * as cc from '/build/cocosair.module.js';
const renderer = new URL(location.href).searchParams.get('renderer') || 'webgpu';
const canvas = document.querySelector('canvas'),
    app = await cc.createAirApp({ canvas, renderer, pixelRatioCap: 1 });
const capabilities = cc.airVolumetricParticleCapability();
if (renderer === 'webgl2') {
    const scene = new cc.Scene('Explicit billboard downgrade');
    const cameraNode = new cc.Node('camera');
    scene.addChild(cameraNode);
    cameraNode.setPosition(0, 0.7, 4);
    cameraNode.lookAt(new cc.Vec3(0, 0.5, 0));
    const camera = cameraNode.addComponent(cc.Camera);
    Object.assign(camera, {
        visibility: cc.Layers.Enum.DEFAULT,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(8, 15, 26, 255),
    });
    const fallback = cc.createAirVolumetricParticleFallback(app, {
        parent: scene,
        count: 256,
        profile: 'smoke',
        position: [0, -0.5, 0],
    });
    app.run(scene);
    const clock = cc.createStepClock();
    clock.begin();
    let refused;
    try {
        await cc.createAirVolumetricParticleField(app, { count: 1, width: 32, height: 32 });
    } catch (e) {
        refused = e.code;
    }
    for (let i = 0; i < 90; i++) await clock.step(1 / 60);
    const before = fallback.system.getParticleCount();
    fallback.pause();
    for (let i = 0; i < 3; i++) await clock.step(1 / 60);
    const paused = fallback.system.getParticleCount();
    fallback.resume();
    await clock.step(1 / 60);
    cc.director.root.device.gl.finish();
    window.volumeFallback = {
        capabilities,
        refused,
        kind: fallback.kind,
        opticalDepth: fallback.opticalDepth,
        selfShadow: fallback.selfShadow,
        count: before,
        paused,
        glError: cc.director.root.device.gl.getError(),
        async close() {
            fallback.dispose();
            clock.end();
            await app.close();
        },
    };
    window.volumeReady = true;
} else {
    const owner = cc.director.root.device,
        device = owner.nativeDevice,
        context = canvas.getContext('webgpu');
    const numericW = 68,
        numericH = 65,
        rawColor = [0.12, 0.2, 0.35, 1];
    const numeric = await cc.createAirWebGPURenderTarget(app, {
        width: numericW,
        height: numericH,
        colorFormat: 'rgba16float',
    });
    const makeOut = (w, h) =>
        device.createTexture({
            label: 'volume diagnostic output',
            size: [w, h],
            format: 'rgba16float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        });
    const output = makeOut(numericW, numericH);
    const opaqueUniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const opaqueShader = device.createShaderModule({
        code: '@group(0) @binding(0) var<uniform> value:vec4f; @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0));return vec4f(p[i],value.x,1.0);} @fragment fn fs()->@location(0) vec4f{return vec4f(0.12,0.20,0.35,1.0);}',
    });
    const opaquePipeline = await device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: opaqueShader, entryPoint: 'vs' },
        fragment: { module: opaqueShader, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    const opaqueGroup = device.createBindGroup({
        layout: opaquePipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: opaqueUniform } }],
    });
    async function opaque(depth = 1, rect = null) {
        const a = numeric.attachments;
        device.queue.writeBuffer(opaqueUniform, 0, new Float32Array([depth, 0, 0, 0]));
        const e = device.createCommandEncoder(),
            p = e.beginRenderPass({
                colorAttachments: [{ view: a.colorView, loadOp: 'clear', storeOp: 'store', clearValue: rawColor }],
                depthStencilAttachment: {
                    view: a.depthView,
                    depthLoadOp: 'clear',
                    depthStoreOp: 'store',
                    depthClearValue: 1,
                },
            });
        if (rect) p.setScissorRect(...rect);
        p.setPipeline(opaquePipeline);
        p.setBindGroup(0, opaqueGroup);
        p.draw(3);
        p.end();
        device.queue.submit([e.finish()]);
    }
    const half = (h) => {
        const sign = h & 0x8000 ? -1 : 1,
            ex = (h >>> 10) & 31,
            m = h & 1023;
        return ex === 0
            ? sign * m * 2 ** -24
            : ex === 31
              ? m
                  ? NaN
                  : sign * Infinity
              : sign * (1 + m / 1024) * 2 ** (ex - 15);
    };
    async function read(tex) {
        const w = tex.width,
            h = tex.height,
            wide = tex.format === 'rgba16float',
            pixelBytes = wide ? 8 : 4,
            bpr = Math.ceil((w * pixelBytes) / 256) * 256;
        const b = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const e = device.createCommandEncoder();
        e.copyTextureToBuffer({ texture: tex }, { buffer: b, bytesPerRow: bpr, rowsPerImage: h }, [w, h]);
        device.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ);
        const view = new DataView(b.getMappedRange()),
            out = new Float32Array(w * h * 4);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++)
                for (let c = 0; c < 4; c++) {
                    const channel = !wide && tex.format.startsWith('bgra') ? (c === 0 ? 2 : c === 2 ? 0 : c) : c;
                    out[(y * w + x) * 4 + c] = wide
                        ? half(view.getUint16(y * bpr + x * 8 + c * 2, true))
                        : view.getUint8(y * bpr + x * 4 + channel) / 255;
                }
        b.unmap();
        b.destroy();
        return { w, h, pixels: out };
    }
    const pixel = (image, x, y) => Array.from(image.pixels.subarray((y * image.w + x) * 4, (y * image.w + x) * 4 + 4));
    const same = (a, b) => a.pixels.length === b.pixels.length && a.pixels.every((v, i) => v === b.pixels[i]);
    const baseField = await cc.createAirVolumetricParticleField(app, {
        count: 1,
        width: numericW,
        height: numericH,
        resolutionScale: 1,
        sliceSize: 8,
        slices: 4,
        profile: 'fog',
        initialState: new Float32Array([0.5, 0.5, 0.5, 0.5, 0, 0, 0, 10]),
    });
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        A = 10 / (0.1 - 10),
        B = 1 / (0.1 - 10);
    const perspective = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1 / B, 0, 0, -1, A / B];
    const zDepth = (s) => -A + B / s;
    const defaultBounds = { min: [-1, -1, 0.2], max: [1, 1, 0.8] };
    const eyeBounds = { min: [-5, -5, -4], max: [5, 5, -2] };
    function numericDraw(extra = {}) {
        const a = numeric.attachments;
        return {
            sceneColor: a.color,
            sceneDepth: a.depth,
            output,
            inverseViewProjection: I,
            bounds: defaultBounds,
            density: 0,
            emission: 0,
            uniformDensity: 2,
            uniformEmission: 0,
            albedo: [0, 0, 0],
            lightColor: [0, 0, 0],
            ambient: 0,
            shadowSteps: 0,
            ...extra,
        };
    }
    const displayShader = device.createShaderModule({
        code: '@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0));return vec4f(p[i],0.0,1.0);} @group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var sam:sampler; @group(0) @binding(2) var<uniform> params:vec4f; @fragment fn f(@builtin(position) pos:vec4f)->@location(0) vec4f {let c=max(textureSampleLevel(src,sam,pos.xy/params.xy,0.0).rgb,vec3f(0.0));let mapped=c/(vec3f(1.0)+c);let srgb=select(1.055*pow(mapped,vec3f(1.0/2.4))-0.055,mapped*12.92,mapped<vec3f(0.0031308));return vec4f(select(srgb,mapped,params.z>0.5),1.0);}',
    });
    const swap = context.getCurrentTexture(),
        displayPipeline = await device.createRenderPipelineAsync({
            layout: 'auto',
            vertex: { module: displayShader, entryPoint: 'v' },
            fragment: { module: displayShader, entryPoint: 'f', targets: [{ format: swap.format }] },
        });
    const displayBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
        sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    async function present(tex) {
        const current = context.getCurrentTexture(),
            binding = device.createBindGroup({
                layout: displayPipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: tex.createView() },
                    { binding: 1, resource: sampler },
                    { binding: 2, resource: { buffer: displayBuffer } },
                ],
            });
        device.queue.writeBuffer(
            displayBuffer,
            0,
            new Float32Array([current.width, current.height, current.format.endsWith('srgb') ? 1 : 0, 0]),
        );
        const encoder = device.createCommandEncoder(),
            pass = encoder.beginRenderPass({
                colorAttachments: [
                    { view: current.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
                ],
            });
        pass.setPipeline(displayPipeline);
        pass.setBindGroup(0, binding);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
    }
    function nativeResult(im, expected, x, y, referenceAlpha) {
        const p = pixel(im, x, y);
        return { pixel: p, expected, delta: Math.abs(p[3] - referenceAlpha) };
    }
    const diagnostic = [];
    async function uniformCase(name, draw, x, y, T) {
        device.pushErrorScope('validation');
        baseField.draw(numericDraw(draw));
        const im = await read(baseField.volumeTexture),
            comp = await read(output),
            actual = 1 - pixel(im, x, y)[3],
            rgb = pixel(comp, x, y);
        const error = (await device.popErrorScope())?.message ?? null;
        const row = {
            name,
            expectedT: T,
            actualT: actual,
            absolute: Math.abs(actual - T),
            relative: Math.abs(actual - T) / Math.max(0.001, T),
            actualLinearRGB: rgb.slice(0, 3),
            expectedLinearRGB: rawColor.slice(0, 3).map((c) => c * T),
            maxRGBError: Math.max(...rgb.slice(0, 3).map((c, i) => Math.abs(c - rawColor[i] * T))),
            error,
        };
        diagnostic.push(row);
        return row;
    }
    async function analytic() {
        await opaque(1);
        for (const steps of [1, 4, 31, 128])
            await uniformCase(
                'constant density / ' + steps + ' steps',
                { raySteps: steps },
                34,
                32,
                Math.exp(-2 * 0.6),
            );
        await uniformCase(
            'camera origin inside bounds',
            { bounds: { min: [-1, -1, -0.2], max: [1, 1, 0.5] }, raySteps: 37 },
            34,
            32,
            Math.exp(-1),
        );
        await uniformCase('zero particles and zero uniform density', { uniformDensity: 0, raySteps: 11 }, 34, 32, 1);
        const sigma = Math.log(2) / 1.25;
        for (const eye of [1, 3, 3.3, 5]) {
            await opaque(zDepth(eye));
            const distance = Math.max(0, Math.min(eye, 4) - 2) / 0.8,
                T = Math.exp(-sigma * distance);
            for (const steps of [1, 47])
                await uniformCase(
                    'oblique perspective depth ' + eye + ' / ' + steps,
                    { inverseViewProjection: perspective, bounds: eyeBounds, uniformDensity: sigma, raySteps: steps },
                    59,
                    32,
                    T,
                );
        }
        await opaque(1);
        baseField.draw(numericDraw({ density: 1 / 256, uniformDensity: 0 }));
        const atlas = await read(baseField.atlasTexture),
            active = [];
        let total = 0,
            padNonzero = 0;
        const l = baseField.info.layout;
        for (let y = 0; y < atlas.h; y++)
            for (let x = 0; x < atlas.w; x++) {
                const v = atlas.pixels[(y * atlas.w + x) * 4];
                const slice = Math.floor(y / l.size) * l.columns + Math.floor(x / l.size);
                if (slice >= l.slices && v !== 0) padNonzero++;
                if (v > 0) {
                    active.push({ x, y, slice, v });
                    total += v;
                }
            }
        await baseField.resize(numericW, numericH, 0.5);
        await opaque(1);
        await opaque(zDepth(1), [0, 0, 34, numericH]);
        // opaque() clears whole depth before scissor; right side depth=1.
        baseField.draw(
            numericDraw({ inverseViewProjection: perspective, bounds: eyeBounds, uniformDensity: sigma, raySteps: 31 }),
        );
        const edge = await read(output);
        let occludedWrong = 0,
            visibleDarkened = 0;
        for (let y = 0; y < numericH; y++)
            for (let x = 0; x < numericW; x++) {
                const r = edge.pixels[(y * numericW + x) * 4];
                if (x < 34 && Math.abs(r - rawColor[0]) > 0.002) occludedWrong++;
                if (x >= 34 && r < rawColor[0] - 0.02) visibleDarkened++;
            }
        await present(output);
        return {
            rows: diagnostic,
            deposit: { active, total, padNonzero, layout: l },
            lowres: { occludedWrong, visibleDarkened, info: baseField.info },
        };
    }
    let scene,
        clock,
        camera,
        sceneCapture,
        sceneOutput,
        occluder,
        field = null;
    async function makeScene() {
        if (scene) return;
        scene = new cc.Scene('Authored fire and smoke laboratory');
        const cameraNode = new cc.Node('Native opaque camera');
        scene.addChild(cameraNode);
        cameraNode.setPosition(0, 0.25, 0);
        cameraNode.lookAt(new cc.Vec3(0, 0.05, -2.5));
        camera = cameraNode.addComponent(cc.Camera);
        Object.assign(camera, {
            visibility: cc.Layers.Enum.DEFAULT,
            near: 0.1,
            far: 10,
            fov: 65,
            clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
            clearColor: new cc.Color(10, 17, 28, 255),
        });
        sceneCapture = new cc.RenderTexture();
        sceneCapture.initialize({ width: 192, height: 192 });
        camera.targetTexture = sceneCapture;
        sceneOutput = makeOut(192, 192);
        function panel(name, positions, color) {
            const n = new cc.Node(name);
            scene.addChild(n);
            const r = n.addComponent(cc.MeshRenderer);
            const mat = new cc.Material();
            mat.initialize({
                effectName: 'builtin-unlit',
                states: { rasterizerState: { cullMode: cc.gfx.CullMode.NONE } },
            });
            mat.setProperty('mainColor', color);
            r.mesh = cc.utils.createMesh({ positions, indices: [0, 1, 2, 1, 3, 2] }, undefined, {
                calculateBounds: true,
            });
            r.setSharedMaterial(mat, 0);
            return n;
        }
        occluder = panel(
            'Actual opaque slate plinth',
            [0.08, -0.65, -1.65, 0.7, -0.65, -1.65, 0.08, -0.14, -1.65, 0.7, -0.14, -1.65],
            new cc.Color(94, 111, 134, 255),
        );
        panel('Actual ground', [-2, -0.7, -1, 2, -0.7, -1, -2, -0.7, -5, 2, -0.7, -5], new cc.Color(45, 54, 65, 255));
        app.run(scene);
        clock = cc.createStepClock();
        clock.begin();
        await clock.step(1 / 60);
        await clock.step(1 / 60);
        await device.queue.onSubmittedWorkDone();
    }
    const sceneBounds = { min: [-0.9, -0.68, -3.4], max: [0.9, 1.0, -1.9] };
    function sceneDraw(dest = sceneOutput, source = cc.getAirVolumetricOpaqueAttachments(camera), extra = {}) {
        return {
            ...source,
            output: dest,
            bounds: sceneBounds,
            raySteps: 48,
            shadowSteps: 4,
            density: 1.0,
            albedo: [0.64, 0.72, 0.82],
            ambient: 0.25,
            lightColor: [0.9, 0.85, 0.75],
            ...extra,
        };
    }
    let maps = 0,
        writes = [];
    const oldMap = GPUBuffer.prototype.mapAsync,
        oldWrite = GPUQueue.prototype.writeBuffer;
    GPUBuffer.prototype.mapAsync = function (...args) {
        maps++;
        return oldMap.apply(this, args);
    };
    GPUQueue.prototype.writeBuffer = function (buffer, offset, data, ...args) {
        writes.push({ label: buffer.label, bytes: data.byteLength });
        return oldWrite.call(this, buffer, offset, data, ...args);
    };
    async function business(profile, count) {
        await makeScene();
        field?.dispose();
        field = await cc.createAirVolumetricParticleField(app, {
            count,
            width: 192,
            height: 192,
            resolutionScale: 0.5,
            sliceSize: 24,
            slices: 18,
            profile,
            seed: 2026,
        });
        const capture = cc.getAirVolumetricOpaqueAttachments(camera);
        const draw = sceneDraw(sceneOutput, capture, {
            emission: profile === 'fire' ? 2.8 : 0,
            density: profile === 'fog' ? 0.45 : 1.2,
            emissionColor: [1.7, 0.27, 0.026],
            albedo: profile === 'fire' ? [0.56, 0.22, 0.11] : [0.55, 0.65, 0.76],
            lightDirection: [-0.5, 0.7, 0.4],
        });
        device.pushErrorScope('validation');
        field.draw(draw);
        const initial = await read(sceneOutput),
            initialAtlas = await read(field.atlasTexture);
        const beforeMaps = maps;
        writes = [];
        const build0 = field.info.atlasBuilds;
        for (let i = 0; i < 9; i++) field.stepAndDraw({ dt: 1 / 30 }, draw);
        await device.queue.onSubmittedWorkDone();
        const steady = { maps: maps - beforeMaps, writes: [...writes], builds: field.info.atlasBuilds - build0 };
        const moved = await read(sceneOutput),
            movedAtlas = await read(field.atlasTexture);
        const beforePause = field.info;
        field.draw(draw);
        const paused = await read(sceneOutput);
        const afterPause = field.info;
        field.reset(2026);
        field.draw(draw);
        const reset = await read(sceneOutput),
            resetAtlas = await read(field.atlasTexture);
        let density = 0,
            emission = 0,
            changed = 0,
            occupied = 0,
            nonfinite = 0;
        for (let i = 0; i < resetAtlas.pixels.length; i += 4) {
            density += resetAtlas.pixels[i];
            emission += resetAtlas.pixels[i + 1];
            occupied += resetAtlas.pixels[i] > 0 ? 1 : 0;
        }
        for (let i = 0; i < initial.pixels.length; i++) {
            changed += initial.pixels[i] !== moved.pixels[i] ? 1 : 0;
            nonfinite += Number.isFinite(moved.pixels[i]) ? 0 : 1;
        }
        const error = (await device.popErrorScope())?.message ?? null;
        await present(sceneOutput);
        return {
            profile,
            count,
            info: field.info,
            steady,
            changed,
            nonfinite,
            occupied,
            densitySum: density,
            emissionSum: emission,
            pausedImageExact: same(moved, paused),
            pausedAtlasBuilds: afterPause.atlasBuilds - beforePause.atlasBuilds,
            resetImageExact: same(initial, reset),
            resetAtlasExact: same(initialAtlas, resetAtlas),
            atlasMoves: !same(initialAtlas, movedAtlas),
            actualCamera: true,
            sourceFormats: [capture.sceneColor.format, capture.sceneDepth.format],
            error,
        };
    }
    async function nativeOcclusion() {
        await makeScene();
        field?.dispose();
        field = await cc.createAirVolumetricParticleField(app, {
            count: 1,
            width: 192,
            height: 192,
            resolutionScale: 0.5,
            sliceSize: 8,
            slices: 4,
            profile: 'fog',
        });
        const source = cc.getAirVolumetricOpaqueAttachments(camera),
            sourcePixels = await read(source.sceneColor);
        field.draw(
            sceneDraw(sceneOutput, source, {
                density: 0,
                uniformDensity: 1.7,
                emission: 0,
                albedo: [0, 0, 0],
                ambient: 0,
                lightColor: [0, 0, 0],
                shadowSteps: 0,
            }),
        );
        const result = await read(sceneOutput);
        let cover = 0,
            wrong = 0,
            darken = 0;
        const center = sourcePixels.pixels;
        // Slate foreground has a distinct authored grey colour with r>0.20 and near-balanced RGB.
        for (let i = 0; i < result.pixels.length; i += 4) {
            const r = center[i],
                g = center[i + 1],
                b = center[i + 2],
                d = Math.max(...[0, 1, 2].map((c) => Math.abs(result.pixels[i + c] - center[i + c])));
            if (r > 0.2 && g > r && b > g) {
                cover++;
                if (d > 0.012) wrong++;
            }
            if (r < 0.15 && result.pixels[i] < r - 0.005) darken++;
        }
        await present(sceneOutput);
        return { cover, wrong, darken, formats: [source.sceneColor.format, source.sceneDepth.format] };
    }
    async function lightCase() {
        await makeScene();
        field?.dispose();
        field = await cc.createAirVolumetricParticleField(app, {
            count: 10000,
            width: 192,
            height: 192,
            sliceSize: 24,
            slices: 18,
            profile: 'smoke',
            seed: 17,
        });
        const draw = sceneDraw(sceneOutput, cc.getAirVolumetricOpaqueAttachments(camera), {
            density: 1.4,
            ambient: 0.03,
            lightDirection: [0, 1, 0],
            lightColor: [1, 1, 1],
        });
        field.draw({ ...draw, shadowSteps: 0 });
        const unshadowed = await read(sceneOutput);
        field.draw({ ...draw, shadowSteps: 6 });
        const shadowed = await read(sceneOutput);
        field.draw({ ...draw, shadowSteps: 6, lightColor: [0, 0, 0] });
        const dark = await read(sceneOutput);
        const energy = (im) => im.pixels.reduce((sum, v, i) => sum + (i % 4 === 3 ? 0 : v), 0);
        const result = { unshadowed: energy(unshadowed), shadowed: energy(shadowed), dark: energy(dark) };
        field.draw({ ...draw, shadowSteps: 6 });
        await present(sceneOutput);
        return result;
    }
    async function multiple(number) {
        await makeScene();
        field?.dispose();
        field = null;
        const fields = [];
        const a = makeOut(192, 192),
            b = makeOut(192, 192),
            source = cc.getAirVolumetricOpaqueAttachments(camera);
        for (let i = 0; i < number; i++)
            fields.push(
                await cc.createAirVolumetricParticleField(app, {
                    count: 1000,
                    width: 192,
                    height: 192,
                    sliceSize: 16,
                    slices: 12,
                    profile: i % 2 ? 'fire' : 'smoke',
                    seed: i + 9,
                }),
            );
        let src = source.sceneColor,
            final = a;
        for (let i = 0; i < fields.length; i++) {
            const x = -1.2 + 0.8 * (i % 3),
                y = i < 3 ? -0.5 : 0.35;
            final = src === a ? b : a;
            fields[i].draw(
                sceneDraw(
                    final,
                    { ...source, sceneColor: src },
                    {
                        bounds: { min: [x, y, -3.0], max: [x + 0.65, y + 0.9, -2.0] },
                        density: 0.7,
                        emission: i % 2 ? 1.3 : 0,
                    },
                ),
            );
            src = final;
        }
        const before = await read(final);
        await present(final);
        const active = fields.map((f) => f.info);
        const first = fields[0];
        first.dispose();
        const disposed = first.info;
        const peers = fields.slice(1).map((f) => f.info);
        fields.forEach((f) => f.dispose());
        a.destroy();
        b.destroy();
        return { active, disposed, peers, checksum: before.pixels.reduce((s, v, i) => s + (i % 4 === 3 ? 0 : v), 0) };
    }
    async function lifecycle() {
        await makeScene();
        field?.dispose();
        field = await cc.createAirVolumetricParticleField(app, {
            count: 1000,
            width: 192,
            height: 192,
            sliceSize: 16,
            slices: 12,
            profile: 'smoke',
            seed: 51,
        });
        const source = cc.getAirVolumetricOpaqueAttachments(camera),
            base = sceneDraw(sceneOutput, source);
        field.draw(base);
        const a = await read(sceneOutput),
            atlas = await read(field.atlasTexture),
            first = field.info;
        field.draw({ ...base, bounds: { min: [0.05, -0.68, -3.4], max: [1.85, 1, -1.9] } });
        const moved = await read(sceneOutput),
            movedAtlas = await read(field.atlasTexture);
        field.draw({ ...base, bounds: { min: [10, -0.68, -3.4], max: [11.8, 1, -1.9] } });
        const outside = await read(sceneOutput);
        field.draw({ ...base, density: 0, emission: 0, uniformDensity: 0, uniformEmission: 0 });
        const clear = await read(sceneOutput),
            clearAtlas = await read(field.atlasTexture);
        const previous = field.volumeTexture;
        await field.resize(192, 192, 0.25);
        const resized = field.info;
        field.draw(base);
        const rebuilt = await read(sceneOutput);
        const next = field.volumeTexture;
        // Retirement is proved by a native validation scope on an old destroyed texture,
        // not only the internal generation/count. No unscoped error is emitted.
        const retiredProbe = device.createBuffer({
            size: 256,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        device.pushErrorScope('validation');
        const e = device.createCommandEncoder();
        e.copyTextureToBuffer({ texture: previous }, { buffer: retiredProbe, bytesPerRow: 256 }, [1, 1]);
        device.queue.submit([e.finish()]);
        const retiredError = (await device.popErrorScope())?.message ?? null;
        retiredProbe.destroy();
        field.dispose();
        const disposed = field.info;
        let refused;
        try {
            field.draw(base);
        } catch (e) {
            refused = e.code;
        }
        await present(sceneOutput);
        return {
            first,
            resized,
            disposed,
            refused,
            retiredError,
            newGeneration: previous !== next,
            moved: !same(a, moved),
            retainedAtlas: same(atlas, movedAtlas),
            clearExact: same(outside, clear),
            clearAtlasZero: clearAtlas.pixels.every((v) => v === 0),
            rebuiltVisible: !same(clear, rebuilt),
        };
    }
    async function close() {
        field?.dispose();
        baseField.dispose();
        const disposed = baseField.info;
        numeric.dispose();
        output.destroy();
        opaqueUniform.destroy();
        displayBuffer.destroy();
        if (sceneCapture) {
            camera.targetTexture = null;
            sceneCapture.destroy();
            sceneOutput.destroy();
            clock.end();
        }
        GPUBuffer.prototype.mapAsync = oldMap;
        GPUQueue.prototype.writeBuffer = oldWrite;
        await app.close();
        return { disposed };
    }
    window.volumeNative = { capabilities, analytic, business, nativeOcclusion, lightCase, multiple, lifecycle, close };
    window.volumeReady = true;
}
