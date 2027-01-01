import * as cc from 'cocosair';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';
const args = new URLSearchParams(location.search),
    test = args.has('step'),
    backend = args.get('renderer') === 'webgpu' ? 'webgpu' : 'webgl2';
if (test) document.body.dataset.test = 'on';
const raw = await (await fetch(new URL('../../shared/custom-pipeline/custom-effects.json', import.meta.url))).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings(
    'rendering',
    'effectSettingsPath',
    new URL('../../shared/custom-pipeline/custom-layout.bin', import.meta.url).href,
);
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of raw) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({
        canvas: '#GameCanvas',
        renderer: backend,
        screenMode: 'container',
        container: '#stage',
        pixelRatioCap: 1,
    });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
window.__airApp = app;
if (!cc.director.root.usesCustomPipeline) throw Error('Actual stock Custom pipeline required');
const root = cc.director.root,
    builder = cc.rendering.getCustomPipeline('Custom'),
    g = cc.gfx,
    scene = new cc.Scene('Multi-camera depth and AO laboratory');
root.pipeline.pipelineSceneData.isHDR = false;
const A = 1 << 3,
    B = 1 << 4,
    DISPLAY = 1 << 5,
    UI = cc.Layers.Enum.UI_2D,
    W = 256,
    H = 256;
const state = { seed: 20261231, ao: true, depthA: false, depthB: false, reverse: false, shape: 0, closed: false };
const materials = [],
    meshes = [],
    targets = [],
    requests = new Set();
function ownMat(effect = 'builtin-unlit', defines) {
    const mat = new cc.Material();
    mat.initialize({ effectName: effect, defines });
    materials.push(mat);
    return mat;
}
function cam(name, layer, priority, offscreen = false) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(0, 0, 5);
    n.lookAt(cc.Vec3.ZERO);
    const c = n.addComponent(cc.Camera);
    Object.assign(c, {
        projection: cc.Camera.ProjectionType.PERSPECTIVE,
        fov: 45,
        near: 0.1,
        far: 30,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(10, 20, 30, 255),
        visibility: layer,
        priority,
    });
    let rt;
    if (offscreen) {
        rt = new cc.RenderTexture();
        rt.initialize({ width: W, height: H });
        targets.push(rt);
        c.targetTexture = rt;
        c.usePostProcess = true;
        const pp = n.addComponent(cc.postProcess.PostProcess);
        pp.global = false;
        c.postProcess = pp;
    }
    return { n, c, rt };
}
const a = cam('Camera A: contact AO', A, -10, true),
    b = cam('Camera B: depth explicitly requested', B, -9, true),
    display = cam('Independent two-target compositor', DISPLAY, 0),
    ui = cam('Native UI no AO', UI, 10);
const ao = a.n.addComponent(cc.postProcess.HBAO);
ao.enabled = true;
ao.needBlur = true;
ao.radiusScale = 4;
const boxMesh = cc.utils.createMesh(cc.primitives.box(), undefined, { calculateBounds: true });
meshes.push(boxMesh);
function box(name, layer, position, size, color) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.layer = layer;
    n.setPosition(...position);
    n.setScale(...size);
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = boxMesh;
    const m = ownMat();
    m.setProperty('mainColor', new cc.Color(...color, 255));
    r.setSharedMaterial(m, 0);
    return n;
}
box('A warm red main solid', A, [-0.2, 0, 1], [1.28, 1.65, 0.25], [218, 76, 55]);
box('A adjacent terracotta shoulder', A, [0.73, -0.25, 0.45], [0.95, 1.15, 0.48], [174, 84, 57]);
box('A slate platform', A, [0, -0.97, 0.4], [2.7, 0.22, 2.2], [89, 118, 135]);
box('A ivory pedestal', A, [-0.7, -0.67, 0.25], [0.4, 0.6, 0.55], [229, 210, 168]);

// Original authorized repository fixture: actual legal glTF MASK source, not a painted panel.
function cutoutDoc() {
    const arrays = [
        new Float32Array([-0.9, -0.9, 0, 0.9, -0.9, 0, 0.9, 0.9, 0, -0.9, 0.9, 0]),
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        new Uint16Array([0, 1, 2, 0, 2, 3]),
    ];
    let offset = 0;
    const views = arrays.map((a) => {
        const v = { buffer: 0, byteOffset: offset, byteLength: a.byteLength };
        offset += a.byteLength;
        return v;
    });
    const bytes = new Uint8Array(offset);
    arrays.forEach((a, i) => bytes.set(new Uint8Array(a.buffer), views[i].byteOffset));
    const accessors = arrays.map((a, i) => ({
        bufferView: i,
        componentType: i === 3 ? 5123 : 5126,
        count: i === 3 ? 6 : 4,
        type: ['VEC3', 'VEC3', 'VEC2', 'SCALAR'][i],
    }));
    accessors[0].min = [-0.9, -0.9, 0];
    accessors[0].max = [0.9, 0.9, 0];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    const ctx = canvas.getContext('2d');
    const im = ctx.createImageData(4, 4);
    for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) im.data.set([32, 240, 32, x < 2 ? 255 : 0], (y * 4 + x) * 4);
    ctx.putImageData(im, 0, 0);
    return JSON.stringify({
        asset: { version: '2.0' },
        extensionsUsed: ['KHR_materials_unlit'],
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
                alphaMode: 'MASK',
                alphaCutoff: 0.5,
                doubleSided: false,
                extensions: { KHR_materials_unlit: {} },
                pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    });
}
let asset, cutout;
function ownedCutout() {
    if (!asset || !cutout) return [];
    const entries = [
        { name: 'Cutout glTF asset', ref: asset },
        { name: 'Cutout scene root', ref: cutout.root },
    ];
    for (const [kind, list] of Object.entries({
        mesh: asset.meshes,
        material: asset.materials,
        texture: asset.textures,
    }))
        [...new Set(list)].forEach((ref, i) => entries.push({ name: 'Cutout ' + kind + ' ' + i, ref }));
    return entries;
}
async function acquireCutout() {
    asset = await new cc.GLTFLoader().parseAsync(cutoutDoc());
    cutout = asset.instantiate();
    scene.addChild(cutout.root);
    cutout.root.setPosition(0, 0, -2);
    cutout.root.walk((n) => (n.layer = B));
    cutout.root.setRotationFromEuler(0, state.shape * 25, 0);
    return ownedCutout();
}
function releaseCutout() {
    cutout?.dispose();
    asset?.destroy();
    cutout = asset = null;
}
await acquireCutout();
installAssetLifecycle({
    label: 'multi-camera-depth-ao',
    hold: ownedCutout,
    release: releaseCutout,
    reacquire: acquireCutout,
});
b.c.usePostProcess = false; // User-authored explicit pass also works with stock default route.
const template = raw.find((x) => x.name === 'pipeline/post-process/hbao');
const depthEffect = new cc.EffectAsset();
depthEffect.name = 'air-camera-laboratory-explicit-depth';
const tech = JSON.parse(JSON.stringify(template.techniques[0]));
tech.passes = tech.passes.slice(0, 1);
const shader = JSON.parse(JSON.stringify(template.shaders.find((x) => x.name === tech.passes[0].program)));
shader.name = depthEffect.name + '|diagnostic';
shader.hash = (shader.hash ^ 0x218a1122) >>> 0;
tech.passes[0].program = shader.name;
const main = /float ao = CalculateAO\(v_uv\);\s*fragColor = vec4\(ao, ao, ao, 1.0\);/;
const diag =
    'float d=texture(DepthTex,v_uv).r; float eye=3.0/(30.0-d*29.9); float v=clamp(eye/10.0,0.0,1.0); fragColor=vec4(v,v,v,1.0);';
for (const lang of ['glsl3', 'glsl4']) {
    if (!main.test(shader[lang].frag)) throw Error('Pinned actual depth diagnostic source mismatch');
    shader[lang].frag = shader[lang].frag.replace(main, diag);
}
delete shader.wgsl;
depthEffect.shaders = [shader];
depthEffect.techniques = [tech];
depthEffect.onLoaded();
const depthMaterial = new cc.Material();
depthMaterial.initialize({ effectAsset: depthEffect });
materials.push(depthMaterial);
// Reuse the existing Code First render extension; consume the current camera's
// ForwardDS rather than allocating another depth prepass or a global shared target.
class DepthRequest extends cc.postProcess.BasePass {
    constructor() {
        super();
        this.name = 'AIRLaboratoryExplicitDepth';
        this.outputNames = ['AIRLaboratoryDepthColor'];
    }
    checkEnable(camera) {
        return requests.has(camera);
    }
    slotName(camera, index = 0) {
        return index === 1 ? this.context.depthSlotName : super.slotName(camera, index);
    }
    render(camera, ppl) {
        const ctx = this.context,
            source = ctx.depthSlotName;
        if (!source || !ppl.containsResource(source)) throw Error('AIR_DEPTH_REQUEST_NO_SOURCE');
        ctx.clearBlack();
        ctx.material = depthMaterial;
        ctx.addRenderPass('hbao-pass', this.name + this.getCameraUniqueID(camera))
            .setPassInput(source, 'DepthTex')
            .addRasterView(this.slotName(camera), g.Format.RGBA8)
            .blitScreen(0)
            .version();
    }
}
builder.insertPass(new DepthRequest(), cc.postProcess.ForwardTransparencyPass, 'forward');
builder.insertPass(new DepthRequest(), cc.postProcess.ForwardTransparencySimplePass, 'default');
display.c.projection = cc.Camera.ProjectionType.ORTHO;
display.c.orthoHeight = 1.35;
display.c.clearColor = new cc.Color(12, 22, 36, 255);
const quad = cc.utils.createMesh(
    {
        positions: [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        // RenderTexture raster origin is native to the backend. Keep the actual GPU sampled panel upright.
        uvs: root.device.capabilities.screenSpaceSignY < 0 ? [0, 1, 1, 1, 0, 0, 1, 0] : [0, 0, 1, 0, 0, 1, 1, 1],
        indices: [0, 1, 2, 2, 1, 3],
    },
    undefined,
    { calculateBounds: true },
);
meshes.push(quad);
function panel(name, rt, x) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.layer = DISPLAY;
    n.setPosition(x, -0.06, 0);
    n.setScale(1.91, 1.91, 1);
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = quad;
    const m = ownMat('builtin-unlit', { USE_TEXTURE: true });
    m.setProperty('mainTexture', rt);
    r.setSharedMaterial(m, 0);
    return n;
}
const screenA = panel('Native sampled camera A', a.rt, -1.02),
    screenB = panel('Native sampled camera B', b.rt, 1.02);
ui.c.projection = cc.Camera.ProjectionType.ORTHO;
ui.c.orthoHeight = 1.35;
ui.c.clearFlags = cc.Camera.ClearFlag.DONT_CLEAR;
const uiRoot = new cc.Node('Native independent UI labels');
scene.addChild(uiRoot);
uiRoot.layer = UI;
uiRoot.addComponent(cc.RenderRoot2D);
function caption(name, text, x, y, size, color) {
    const n = new cc.Node(name);
    n.layer = UI;
    uiRoot.addChild(n);
    n.setPosition(x, y, 0);
    n.addComponent(cc.UITransform).setContentSize(420, 32);
    const l = n.addComponent(cc.Label);
    l.string = text;
    l.fontSize = size;
    l.lineHeight = size + 4;
    l.color = new cc.Color(...color, 255);
    return n;
}
// Native UI uses screen pixels in its own camera, never participating in AO.
const title = caption(
    'Native independent title',
    'M U L T I   C A M E R A    /    D E P T H',
    0,
    0,
    19,
    [236, 222, 181],
);
const captionA = caption('Native label A', 'A  ·  contact AO', 0, 0, 14, [242, 175, 139]);
const captionB = caption('Native label B', 'B  ·  explicit depth', 0, 0, 14, [144, 222, 174]);
let layoutExtent = '';
function layout() {
    const canvas = document.getElementById('GameCanvas'),
        w = canvas.width || 640,
        h = canvas.height || 400;
    layoutExtent = w + 'x' + h;
    ui.c.orthoHeight = h / 2;
    title.setPosition(0, h / 2 - 26, 0);
    captionA.setPosition(-w * 0.25, h / 2 - 62, 0);
    captionB.setPosition(w * 0.25, h / 2 - 62, 0);
    const halfWidth = (display.c.orthoHeight * w) / h,
        span = Math.min(1.91, halfWidth * 0.88);
    screenA.setScale(span, span, 1);
    screenB.setScale(span, span, 1);
    screenA.setPosition(-span * 0.535, -0.08, 0);
    screenB.setPosition(span * 0.535, -0.08, 0);
}
let graph = [];
const orig = builder.renderCamera;
builder.renderCamera = function (cam, ppl) {
    const who = cam === a.c.camera ? 'A' : cam === b.c.camera ? 'B' : cam === ui.c.camera ? 'UI' : 'display',
        add = ppl.addRenderPass,
        own = Object.hasOwn(ppl, 'addRenderPass'),
        undo = [];
    function wrap(obj, key, fn) {
        const had = Object.hasOwn(obj, key),
            old = obj[key];
        undo.push(() => {
            if (had) obj[key] = old;
            else delete obj[key];
        });
        obj[key] = fn(old);
    }
    ppl.addRenderPass = function (w, h, layout, ...args) {
        const job = add.call(this, w, h, layout, ...args),
            rec = { who, w, h, layout, depth: [], inputs: {}, name: '' };
        graph.push(rec);
        wrap(
            job,
            'addDepthStencil',
            (old) =>
                function (resource, ...p) {
                    rec.depth.push(resource);
                    return old.call(this, resource, ...p);
                },
        );
        wrap(
            job,
            'addTexture',
            (old) =>
                function (resource, binding, ...p) {
                    rec.inputs[binding] = resource;
                    return old.call(this, resource, binding, ...p);
                },
        );
        undo.push(() => {
            rec.name = job.name ?? '';
        });
        return job;
    };
    try {
        return orig.call(this, cam, ppl);
    } finally {
        while (undo.length) undo.pop()();
        if (own) ppl.addRenderPass = add;
        else delete ppl.addRenderPass;
    }
};
const clearGraph = () => {
    graph = [];
    const canvas = document.getElementById('GameCanvas');
    if (layoutExtent !== canvas.width + 'x' + canvas.height) layout();
};
cc.director.on(cc.Director.EVENT_BEFORE_DRAW, clearGraph);
app.run(scene);
b.c.camera.pipeline = 'default';
layout();
window.addEventListener('resize', layout);
const clock = test ? cc.createStepClock() : null;
clock?.begin();
const $ = (id) => document.getElementById(id);
function apply() {
    ao.enabled = state.ao;
    requests.clear();
    if (state.depthA) requests.add(a.c.camera);
    if (state.depthB) requests.add(b.c.camera);
    a.c.priority = state.reverse ? -9 : -10;
    b.c.priority = state.reverse ? -10 : -9;
    cutout?.root.setRotationFromEuler(0, state.shape * 25, 0);
    for (const k of ['ao', 'depthA', 'depthB', 'reverse']) $(k).setAttribute('aria-pressed', String(state[k]));
    captionA.getComponent(cc.Label).string =
        'A  ·  ' + (state.depthA ? 'depth request' : state.ao ? 'contact AO' : 'color only');
    captionB.getComponent(cc.Label).string = 'B  ·  ' + (state.depthB ? 'explicit depth' : 'color / cutout');
    $('status').textContent = backend + ' · real per-camera targets · software/physical status verified separately';
}
function set(k, v) {
    if (!['ao', 'depthA', 'depthB', 'reverse', 'shape'].includes(k)) throw Error('Invalid control');
    state[k] = v;
    apply();
}
function reset() {
    Object.assign(state, { ao: true, depthA: false, depthB: false, reverse: false, shape: 0 });
    apply();
}
for (const k of ['ao', 'depthA', 'depthB', 'reverse']) $(k).onclick = () => set(k, !state[k]);
$('shape').onclick = () => set('shape', (state.shape + 1) % 3);
$('reset').onclick = reset;
reset();
function receipt() {
    const depthSlots = ['A', 'B'].map(
        (w) => graph.find((x) => x.who === w && x.name.startsWith('ForwardPass_'))?.depth[0],
    );
    return {
        ...state,
        backend,
        extent: [document.getElementById('GameCanvas').width, document.getElementById('GameCanvas').height],
        displayWindow: [display.c.camera.window.width, display.c.camera.window.height],
        depthSlots,
        forward: ['A', 'B'].map((w) => graph.filter((x) => x.who === w && x.name.startsWith('ForwardPass_')).length),
        aoCounts: ['A', 'B', 'UI', 'display'].map(
            (w) => graph.filter((x) => x.who === w && x.name.startsWith('CameraHBAO')).length,
        ),
        requests: graph
            .filter((x) => x.name.startsWith('AIRLaboratoryExplicitDepth'))
            .map((x) => ({ who: x.who, source: x.inputs.DepthTex })),
        aoInputs: graph
            .filter((x) => x.name.startsWith('CameraHBAO') && x.inputs.DepthTex)
            .map((x) => ({ who: x.who, source: x.inputs.DepthTex })),
    };
}
async function close() {
    if (state.closed) return;
    state.closed = true;
    requests.clear();
    builder.renderCamera = orig;
    cc.director.off(cc.Director.EVENT_BEFORE_DRAW, clearGraph);
    window.removeEventListener('resize', layout);
    clock?.end();
    await root.device.nativeDevice?.queue.onSubmittedWorkDone();
    releaseCutout();
    for (const t of targets) t.destroy();
    for (const m of meshes) m.destroy();
    for (const m of materials) m.destroy();
    depthEffect.destroy();
    await app.close();
}
window.__cameraLaboratory = {
    set,
    reset,
    receipt,
    close,
    targets: [a.rt, b.rt],
    device: root.device,
    async step(n = 1) {
        if (!clock) throw Error('Not deterministic step mode');
        for (let i = 0; i < n; i++) {
            graph = [];
            await clock.step(1 / 60);
        }
        await root.device.nativeDevice?.queue.onSubmittedWorkDone();
        return receipt();
    },
};
