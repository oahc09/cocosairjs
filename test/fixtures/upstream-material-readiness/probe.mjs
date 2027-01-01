// Reuse the independently authored camera-shadow-deform native fixture geometry and its
// exact color/depth/shadow bitmap oracle. Added U02 load and native compile boundaries.
import * as cc from '/build/cocosair.module.js';
import { observeNative } from './observe.mjs';
const backend = new URL(location.href).searchParams.get('backend') || 'webgl2';
const data = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of data) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: backend, pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
if (!cc.director.root.usesCustomPipeline) throw Error('Native Custom pipeline did not initialize');
const observed = observeNative(cc.director.root.device, backend);
const bank = new cc.AssetBank();
const loadReceipts = [],
    terminal = (p) =>
        p.then(
            (value) => ({ status: 'fulfilled', value }),
            (e) => ({ status: 'rejected', code: e.code, message: String(e) }),
        );
if (backend === 'webgpu') {
    const device = cc.director.root.device,
        glslang = device.glslang,
        compile = glslang.compileGLSL;
    glslang.compileGLSL = function (source, ...rest) {
        try {
            return compile.call(this, source, ...rest);
        } catch (error) {
            (window.cameraDiagnostics ??= []).push({ stage: rest[0], source, error: String(error) });
            throw error;
        }
    };
    const native = device.nativeDevice,
        createShader = native.createShaderModule.bind(native),
        createPipeline = native.createRenderPipeline.bind(native),
        shaderTexts = new Map();
    native.createShaderModule = function (info) {
        const module = createShader(info);
        shaderTexts.set(module, info.code);
        return module;
    };
    native.createRenderPipeline = function (info) {
        const locations = info.vertex.buffers.flatMap((b) => b.attributes.map((a) => a.shaderLocation));
        if (locations.some((x) => x >= native.limits.maxVertexAttributes)) {
            (window.cameraDiagnostics ??= []).push({
                stage: 'vertex-pipeline-layout',
                locations,
                limit: native.limits.maxVertexAttributes,
                label: info.vertex.module.label,
                shader: shaderTexts.get(info.vertex.module),
                buffers: info.vertex.buffers,
            });
        }
        return createPipeline(info);
    };
    const twgsl = device.twgsl,
        convert = twgsl.convertSpirV2WGSL;
    twgsl.convertSpirV2WGSL = function (...rest) {
        try {
            return convert.apply(this, rest);
        } catch (error) {
            (window.cameraDiagnostics ??= []).push({ stage: 'WGSL', error: String(error) });
            throw error;
        }
    };
}

const builder = cc.rendering.getCustomPipeline('Custom'),
    g = cc.gfx,
    scene = new cc.Scene('EX05 native color/depth/shadow morphology');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const actualShadowSources = [];
if (backend === 'webgl2') {
    const gl = cc.director.root.device.gl,
        source = gl.shaderSource.bind(gl);
    gl.shaderSource = function (shader, text) {
        if (text.includes('vec4 baseColor = albedo;') && text.includes('v_clip_depth'))
            actualShadowSources.push(
                text
                    .split('\n')
                    .filter((l) =>
                        /#define USE_ALPHA_TEST|#define USE_ALBEDO_MAP|#define ALBEDO_UV|#define ALPHA_TEST_CHANNEL|#define HAS_SECOND_UV/.test(
                            l,
                        ),
                    ),
            );
        return source(shader, text);
    };
}
const width = 256,
    height = 256;
const cameraNode = new cc.Node('camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
cameraNode.lookAt(cc.Vec3.ZERO);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.near = 0.1;
camera.far = 10;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(10, 20, 30, 255);
camera.visibility = cc.Layers.Enum.DEFAULT;
camera.usePostProcess = true;
const target = new cc.RenderTexture();
target.initialize({ width, height });
camera.targetTexture = target;
const pp = cameraNode.addComponent(cc.postProcess.PostProcess);
pp.global = false;
camera.postProcess = pp;
const lightNode = new cc.Node('aligned directional shadow');
scene.addChild(lightNode);
lightNode.setPosition(0, 0, 3);
lightNode.lookAt(cc.Vec3.ZERO);
const light = lightNode.addComponent(cc.DirectionalLight);
light.shadowEnabled = true;
light.shadowFixedArea = true;
light.shadowOrthoSize = 1;
light.shadowNear = 0.1;
light.shadowFar = 10;
light.shadowPcf = 0;
light.illuminance = 10000;
scene.globals.shadows.type = 1;
scene.globals.shadows.shadowMapSize = width;
scene.globals.shadows.enabled = true;
function doc(mask) {
    const arrays = [
        new Float32Array([-0.5, -0.25, 0, 0.5, -0.25, 0, 0.5, 0.25, 0, -0.5, 0.25, 0]),
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        new Float32Array([0.3, 0, 0, 0.3, 0, 0, 0.3, 0, 0, 0.3, 0, 0]),
        new Uint16Array([0, 1, 2, 0, 2, 3]),
    ];
    let n = 0;
    const views = arrays.map((a) => {
        const r = { buffer: 0, byteOffset: n, byteLength: a.byteLength };
        n += a.byteLength;
        return r;
    });
    const bytes = new Uint8Array(n);
    arrays.forEach((a, i) => bytes.set(new Uint8Array(a.buffer), views[i].byteOffset));
    const accessors = arrays.map((a, i) => ({
        bufferView: i,
        componentType: i === 4 ? 5123 : 5126,
        count: i === 4 ? 6 : 4,
        type: i === 4 ? 'SCALAR' : i === 2 ? 'VEC2' : 'VEC3',
    }));
    accessors[0].min = [-0.5, -0.25, 0];
    accessors[0].max = [0.5, 0.25, 0];
    accessors[3].min = accessors[3].max = [0.3, 0, 0];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    const ctx = canvas.getContext('2d');
    const im = ctx.createImageData(4, 4);
    for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) im.data.set([32, 240, 32, x >= 2 ? 0 : 255], (y * 4 + x) * 4);
    ctx.putImageData(im, 0, 0);
    return JSON.stringify({
        asset: { version: '2.0', generator: 'Air independently authored morph/shadow fixture' },
        buffers: [
            {
                byteLength: bytes.length,
                uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes)),
            },
        ],
        bufferViews: views,
        accessors,
        images: [{ uri: canvas.toDataURL('image/png') }],
        samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
        textures: [{ sampler: 0, source: 0 }],
        materials: [
            {
                alphaMode: mask ? 'MASK' : 'OPAQUE',
                alphaCutoff: 0.5,
                emissiveFactor: [0, 0.8, 0],
                pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 },
            },
        ],
        meshes: [
            {
                weights: [0],
                primitives: [
                    {
                        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
                        indices: 4,
                        material: 0,
                        targets: [{ POSITION: 3 }],
                    },
                ],
            },
        ],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    });
}
const order = [0, 1],
    assets = [],
    instances = [];
for (const i of order) {
    const url = await window.publishFixture(doc(!!i), i);
    observed.mark('asset-' + i + '-requested');
    if (i === 1) {
        // The test server serves a well-formed HTTP 503 until an explicit same-URL repair.
        const failed = await terminal(bank.load(url));
        loadReceipts.push({ i, failure: failed.status, code: failed.code, bank: [bank.size, bank.inFlightCount] });
        if (failed.status !== 'rejected') throw Error('failure control did not reject');
        await window.repairFixture(i);
    }
    const cancellation = new AbortController();
    const a = terminal(bank.load(url, { signal: cancellation.signal }));
    const b = terminal(bank.load(url));
    const c = terminal(bank.load(url));
    const flight = bank.inFlightCount;
    await window.awaitRequest(i);
    cancellation.abort();
    const cancelled = await a;
    const [first, second] = await Promise.all([b, c]);
    if (
        cancelled.status !== 'rejected' ||
        first.status !== 'fulfilled' ||
        second.status !== 'fulfilled' ||
        first.value !== second.value
    )
        throw Error('actual AssetBank shared subscription contract failed');
    assets[i] = first.value;
    observed.mark('asset-' + i + '-ready');
    loadReceipts.push({
        i,
        flight,
        cancelled: cancelled.code,
        sameAsset: first.value === second.value,
        refs: bank.refCount(url),
        bank: [bank.size, bank.inFlightCount],
    });
    observed.mark('asset-' + i + '-instantiate');
    instances[i] = assets[i].instantiate();
    observed.mark('asset-' + i + '-instantiated');
}
for (const i of instances) {
    scene.addChild(i.root);
    i.root.walk((n) => (n.layer = cc.Layers.Enum.DEFAULT));
}
const renderers = instances.map((i) => i.root.getComponentInChildren(cc.MeshRenderer));
for (const r of renderers) r.shadowCastingMode = cc.MeshRenderer.ShadowCastingMode.ON;
instances[1].root.active = false;
const template = data.find((x) => x.name === 'pipeline/post-process/hbao'),
    effect = new cc.EffectAsset();
effect.name = 'air-test-color-depth-shadow-mask';
const tech = JSON.parse(JSON.stringify(template.techniques[0]));
tech.passes = tech.passes.slice(0, 1);
const shader = JSON.parse(JSON.stringify(template.shaders.find((x) => x.name === tech.passes[0].program)));
shader.name = effect.name + '|diagnostic';
shader.hash = (shader.hash ^ 0x218a1292) >>> 0;
tech.passes[0].program = shader.name;
const body = /float ao = CalculateAO\(v_uv\);\s*fragColor = vec4\(ao, ao, ao, 1.0\);/;
for (const lang of ['glsl3', 'glsl4']) {
    if (!body.test(shader[lang].frag)) throw Error('diagnostic source missing');
    shader[lang].frag = shader[lang].frag.replace(
        body,
        'float d=texture(DepthTex,v_uv).r; float mask=d<0.9999?1.0:0.0; fragColor=vec4(mask,mask,mask,1.0);',
    );
}
delete shader.wgsl;
effect.shaders = [shader];
effect.techniques = [tech];
effect.onLoaded();
const material = new cc.Material();
material.initialize({ effectAsset: effect });
let mode = 'color',
    resources = [];
class Diagnostic extends cc.postProcess.BasePass {
    constructor() {
        super();
        this.name = 'AIRShadowDeformDiagnostic';
        this.outputNames = ['AIRShadowDeformColor'];
    }
    checkEnable(c) {
        return c === camera.camera && mode !== 'color';
    }
    render(c, ppl) {
        const ctx = this.context,
            source = mode === 'depth' ? ctx.depthSlotName : ctx.shadowPass?.mainLightShadows[0];
        if (!source || !ppl.containsResource(source)) throw Error('AIR_DIAGNOSTIC_NO_SOURCE ' + mode + ' ' + source);
        resources.push({ mode, source });
        ctx.clearBlack();
        ctx.material = material;
        ctx.addRenderPass('hbao-pass', this.name + this.getCameraUniqueID(c))
            .setPassInput(source, 'DepthTex')
            .addRasterView(this.slotName(c), g.Format.RGBA8)
            .blitScreen(0)
            .version();
    }
}
builder.insertPass(new Diagnostic(), cc.postProcess.ForwardTransparencyPass, 'forward');
builder.insertPass(new Diagnostic(), cc.postProcess.ForwardTransparencySimplePass, 'default');
observed.mark('app-run');
app.run(scene);
observed.mark('app-run-returned');
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const gpu = backend === 'webgpu' ? cc.director.root.device.nativeDevice : null;
async function read() {
    if (!gpu) return target.readPixels();
    const bpr = Math.ceil((width * 4) / 256) * 256,
        b = gpu.createBuffer({ size: bpr * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: target.getGFXTexture().gpuTexture.gpuTexture },
            { buffer: b, bytesPerRow: bpr, rowsPerImage: height },
            { width, height, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([e.finish()]);
        await b.mapAsync(GPUMapMode.READ);
        const r = new Uint8Array(b.getMappedRange()),
            out = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y++)
            out.set(r.subarray((height - 1 - y) * bpr, (height - 1 - y) * bpr + width * 4), y * width * 4);
        return out;
    } finally {
        b.destroy();
    }
}
function bitmap(px, kind) {
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i++)
        out[i] = kind === 'color' ? +(px[4 * i + 1] > 70 && px[4 * i + 1] > 2 * px[4 * i]) : +(px[4 * i] > 127);
    return out;
}
function bounds(b) {
    let x0 = width,
        x1 = -1,
        y0 = height,
        y1 = -1,
        count = 0;
    for (let i = 0; i < b.length; i++)
        if (b[i]) {
            const x = i % width,
                y = Math.floor(i / width);
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
            count++;
        }
    return { x0, x1, y0, y1, count };
}
function diff(a, b) {
    let changed = 0,
        outside1 = 0;
    for (let i = 0; i < a.length; i++) {
        if (a[i] === b[i]) continue;
        changed++;
        const x = i % width,
            y = Math.floor(i / width);
        let match = false;
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
                if (
                    x + dx >= 0 &&
                    x + dx < width &&
                    y + dy >= 0 &&
                    y + dy < height &&
                    b[(y + dy) * width + x + dx] === a[i]
                )
                    match = true;
            }
        if (!match) outside1++;
    }
    return { changed, outside1 };
}
const captures = {},
    rows = [];
function png(px) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d'),
        im = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++)
        im.data.set(px.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    ctx.putImageData(im, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
}
try {
    for (const i of order) {
        instances[1 - i].root.active = false;
        instances[i].root.active = true;
        for (const weight of [0, 1]) {
            renderers[i].setWeight(weight, 0, 0);
            const all = {};
            for (const kind of ['color', 'depth', 'shadow']) {
                mode = kind;
                observed.mark('frame-' + i + '-' + weight + '-' + kind);
                gpu?.pushErrorScope('validation');
                await clock.step(1 / 60);
                observed.mark('readback-' + i + '-' + weight + '-' + kind);
                const px = await read(),
                    err = gpu ? ((await gpu.popErrorScope())?.message ?? 0) : cc.director.root.device.gl.getError();
                if (err) throw Error('native ' + kind + ' ' + err);
                const b = bitmap(px, kind);
                all[kind] = b;
                captures[`${i ? 'cutout' : 'opaque'}-${weight}-${kind}`] = png(px);
            }
            const cb = bounds(all.color),
                db = bounds(all.depth),
                sb = bounds(all.shadow),
                cd = diff(all.color, all.depth),
                cs = diff(all.color, all.shadow),
                sc = diff(all.shadow, all.color);
            rows.push({
                type: i ? 'MASK' : 'OPAQUE',
                weight,
                color: cb,
                depth: db,
                shadow: sb,
                cd,
                cs,
                sc,
                status:
                    cb.count === (i ? 4096 : 8192) &&
                    cb.x0 === (weight ? 102 : 64) &&
                    cb.x1 === (weight ? (i ? 165 : 229) : i ? 127 : 191) &&
                    cb.y0 === 96 &&
                    cb.y1 === 159 &&
                    db.count > 0 &&
                    sb.count > 0 &&
                    !cd.outside1 &&
                    !cs.outside1 &&
                    !sc.outside1
                        ? 'PASS'
                        : 'FAIL',
            });
        }
    }
    const modelShaders = renderers.map((r) =>
        r.model?.subModels.map((sm) =>
            sm.shaders.map((shader, i) => ({
                name: shader.name,
                typedID: shader.typedID,
                passProgram: sm.passes[i].program,
                phase: sm.passes[i].phase,
                phaseID: sm.passes[i]._phaseID,
                alpha: sm.passes[i].defines.USE_ALPHA_TEST,
                shaderSource: shader.stages
                    ?.find((s) => s.source.includes('vec4 baseColor = albedo;'))
                    ?.source.split('\n')
                    .filter((l) => /define USE_ALPHA_TEST/.test(l)),
            })),
        ),
    );
    const lib = cc.rendering.programLib;
    const keys = renderers.map((r) => {
        const sm = r.model.subModels[0],
            p = sm.passes.find((p) => p.program.includes('shadow-caster')),
            defs = { ...p.defines };
        for (const patch of sm.patches || []) defs[patch.name] = patch.value;
        const info = lib.getProgramInfo(p._phaseID, p.program);
        return {
            key: lib.getKey(p._phaseID, p.program, defs),
            uber: info.uber,
            hash: info.hash,
            defines: info.defines.map((d) => ({
                name: d.name,
                type: d.type,
                range: d.range,
                options: d.options,
                offset: d._offset,
                value: defs[d.name],
                mapped: defs[d.name] === undefined ? null : d._map?.(defs[d.name]),
            })),
        };
    });
    const passes = renderers.map((r) => {
        const m = r.getMaterialInstance(0);
        const ref = m.getProperty('mainTexture')?.getGFXTexture?.();
        return m.passes.map((p) => {
            const binding = p.getBinding('albedoMap'),
                tex = binding >= 0 ? p.descriptorSet.getTexture(binding) : null;
            const src = m.effectAsset.shaders.find((s) => s.name === p.program);
            return {
                program: p.program,
                phase: p.phase,
                texture: { binding, ref: !!ref, tex: !!tex, same: tex === ref, width: tex?.width, height: tex?.height },
                uniforms: {
                    uv0: p.getHandle('airAlbedoUV0') ? p.getUniform(p.getHandle('airAlbedoUV0'), new cc.Vec4()) : null,
                    uv1: p.getHandle('airAlbedoUV1') ? p.getUniform(p.getHandle('airAlbedoUV1'), new cc.Vec4()) : null,
                    scaleCutoff: p.getHandle('albedoScaleAndCutoff')
                        ? p.getUniform(p.getHandle('albedoScaleAndCutoff'), new cc.Vec4())
                        : null,
                    albedo: p.getHandle('albedo') ? p.getUniform(p.getHandle('albedo'), new cc.Vec4()) : null,
                },
                defines: Object.fromEntries(Object.entries(p.defines).filter(([k]) => /ALPHA|ALBEDO|UV|MORPH/.test(k))),
                props: { albedo: m.getProperty('mainColor'), cutoff: m.getProperty('albedoScaleAndCutoff') },
                frag: src?.name.includes('shadow-caster')
                    ? src.glsl3.frag
                    : src?.glsl3.frag
                          .split('\n')
                          .filter((l) => /ALPHA|discard|albedoMap|aCutoff|albedoScaleAndCutoff/.test(l)),
                vert: src?.glsl3.vert
                    .split('\n')
                    .filter((l) => /ALPHA|v_uv|ALBEDO/.test(l))
                    .slice(0, 35),
            };
        });
    });
    window.cameraReceipt = {
        rows,
        resources,
        captures,
        modelShaders,
        keys: keys.map((k) => k.key),
        loadReceipts,
        native: observed.rows,
    };
} catch (e) {
    window.cameraError = e.stack || String(e);
} finally {
    try {
        await clock.end();
        instances.forEach((i) => i.dispose());
        bank.releaseAll();
        target.destroy();
        material.destroy();
        await observed.finish();
        await app.close();
        if (window.cameraReceipt)
            window.cameraReceipt.cleanup = { bank: [bank.size, bank.inFlightCount], closed: true };
    } catch (e) {
        window.cameraError ??= e.stack || String(e);
    }
    window.cameraDone = true;
}
