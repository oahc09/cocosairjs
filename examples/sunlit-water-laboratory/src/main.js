import * as cc from 'cocosair';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';
import {
    layout,
    makeHallGLB,
    makeCraftedHallGLB,
    voxelInput,
    WATER_Y,
    POOL_Z,
    POOL_W,
    POOL_D,
    SEED,
    ABOVE,
    BELOW,
    SURFACE,
    CAUSTIC,
    HUD,
} from './layout.js';
const args = new URLSearchParams(location.search),
    canvas = document.querySelector('#GameCanvas'),
    status = document.querySelector('#status');
const $ = (id) => document.getElementById(id),
    isTest = args.has('step');
if (isTest) document.body.dataset.test = 'on';
const renderer = args.get('renderer') === 'webgl2' || !navigator.gpu ? 'webgl2' : 'webgpu';
const effects = await (
    await fetch(new URL('../../shared/custom-pipeline/custom-effects.json', import.meta.url))
).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings(
    'rendering',
    'effectSettingsPath',
    new URL('../../shared/custom-pipeline/custom-layout.bin', import.meta.url).href,
);
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const data of effects) Object.assign(new cc.EffectAsset(), data).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas, renderer, screenMode: 'container', container: '#stage', pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
window.__airApp = app;
if (!cc.director.root.usesCustomPipeline) throw Error('Sunlit laboratory requires the actual stock Custom pipeline');
const root = cc.director.root,
    native = root.device.nativeDevice,
    scene = new cc.Scene('Original Sunlit Water Laboratory');
const capability = { native: cc.airVolumetricParticleCapability().native, backend: renderer, gi: !!native, taa: true };
const state = {
    time: 2.4,
    playing: false,
    gi: true,
    volume: true,
    reflection: true,
    reflectionClip: true,
    refraction: true,
    caustics: true,
    waves: true,
    deckSelfShadow: false,
    lookdev: 'base',
    crafted: args.get('crafted') !== '0',
    bloom: true,
    scale: 1,
    taa: true,
    ui: true,
    debug: 'final',
    pose: 0,
    frames: 0,
    inputCount: 0,
    resizeCount: 0,
    closed: false,
};
let W = Math.max(32, canvas.width),
    H = Math.max(32, canvas.height),
    field,
    volumeOutput,
    baker,
    asset,
    instance,
    clock,
    busy = false,
    error = null,
    historyTexture = null,
    depthInfo = null;
const resources = { targets: [], materials: [], meshes: [], effects: [], nodes: [] },
    detachGI = [];
function target(name, width, height, format) {
    const rt = new cc.RenderTexture(name);
    const color = new cc.gfx.ColorAttachment();
    color.format = format ?? cc.gfx.Format.RGBA8;
    const ds = new cc.gfx.DepthStencilAttachment();
    ds.format = cc.gfx.Format.DEPTH_STENCIL;
    rt.initialize({ name, width, height, passInfo: new cc.gfx.RenderPassInfo([color], ds) });
    resources.targets.push(rt);
    return rt;
}
function camera(name, layer, priority, clearColor, rt) {
    const n = new cc.Node(name);
    scene.addChild(n);
    const c = n.addComponent(cc.Camera);
    Object.assign(c, {
        visibility: layer,
        priority,
        near: 0.1,
        far: 45,
        fov: 45,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor,
    });
    if (rt) c.targetTexture = rt;
    return { n, c, rt };
}
const reflection = camera(
    'Planar reflection capture',
    ABOVE,
    -30,
    new cc.Color(110, 150, 175, 255),
    target('Planar reflection', Math.round(W * 0.75), Math.round(H * 0.75)),
);
const refraction = camera(
    'Below-water refraction capture',
    BELOW,
    -20,
    new cc.Color(5, 40, 43, 255),
    target('Refraction', Math.round(W * 0.75), Math.round(H * 0.75)),
);
const caustic = camera(
    'Refracted sunlight Jacobian landing',
    CAUSTIC,
    -40,
    new cc.Color(0, 0, 0, 255),
    target('Caustic', 384, 384, state.crafted && native ? cc.gfx.Format.RGBA16F : cc.gfx.Format.RGBA8),
);
caustic.n.setPosition(0, 8, POOL_Z);
caustic.n.lookAt(new cc.Vec3(0, -0.78, POOL_Z), new cc.Vec3(0, 0, -1));
caustic.c.projection = cc.Camera.ProjectionType.ORTHO;
caustic.c.orthoHeight = 4.5;
const main = camera(
    'Scene TAAU camera',
    ABOVE | BELOW | SURFACE,
    0,
    new cc.Color(45, 67, 69, 255),
    native ? target('Native scene', W, H) : null,
);
const ui = camera(
    'Native unscaled UI camera',
    HUD,
    10,
    new cc.Color(0, 0, 0, 0),
    native ? target('Native UI', W, H) : null,
);
ui.c.projection = cc.Camera.ProjectionType.ORTHO;
ui.c.orthoHeight = H / 2;
ui.n.setPosition(0, 0, 10);
ui.n.lookAt(cc.Vec3.ZERO);
if (!native) ui.c.clearFlags = cc.Camera.ClearFlag.DONT_CLEAR;
main.c.usePostProcess = true;
const pp = main.n.addComponent(cc.postProcess.PostProcess);
pp.global = false;
pp.shadingScale = state.scale;
main.c.postProcess = pp;
const taa = main.n.addComponent(cc.postProcess.TAA);
taa.temporalUpscale = true;
taa.sampleScale = 1;
taa.feedback = 0.9;
taa.reconstructionFilter = 'lanczos2';
const ao = main.n.addComponent(cc.postProcess.HBAO);
ao.enabled = false;
ao.radiusScale = 6;
ao.blurSharpness = 8;
ao.aoSaturation = 1.1;
const bloom = main.n.addComponent(cc.postProcess.Bloom);
bloom.threshold = 0.78;
bloom.intensity = 0.45;
bloom.iterations = 3;
scene.globals.ambient.skyIllum = 5000;
scene.globals.ambient.skyColor = new cc.Vec4(0.6, 0.74, 0.83, 1);
scene.globals.ambient.groundColor = new cc.Vec4(0.32, 0.27, 0.18, 1);
scene.globals.skybox.enabled = false;
const lamp = new cc.Node('Sun through open roof');
scene.addChild(lamp);
lamp.setPosition(-5, 10, 5);
lamp.lookAt(new cc.Vec3(0, 0, 0));
const sun = lamp.addComponent(cc.DirectionalLight);
sun.illuminance = 14000;
sun.shadowEnabled = true;
sun.shadowFixedArea = true;
sun.shadowOrthoSize = 9;
sun.shadowNear = 0.1;
sun.shadowFar = 40;
sun.shadowPcf = 1;
sun.shadowBias = 0.0035;
sun.shadowNormalBias = 0.05;
scene.globals.shadows.type = 1;
scene.globals.shadows.shadowMapSize = 1024;
scene.globals.shadows.enabled = true;
sun.color = new cc.Color(255, 231, 184);
function lookdev(mode) {
    if (!['base', 'ao', 'light', 'combined'].includes(mode)) throw Error('invalid authored lighting probe');
    state.lookdev = mode;
    ao.enabled = mode === 'ao' || mode === 'combined';
    const directional = mode === 'light' || mode === 'combined';
    scene.globals.ambient.skyIllum = directional ? 1850 : 5000;
    scene.globals.ambient.groundColor = directional
        ? new cc.Vec4(0.14, 0.19, 0.22, 1)
        : new cc.Vec4(0.32, 0.27, 0.18, 1);
    sun.illuminance = directional ? 23000 : 14000;
    sun.color = directional ? new cc.Color(255, 220, 176) : new cc.Color(255, 231, 184);
}
const initialLook = args.get('look') || (state.crafted ? 'combined' : 'base');
lookdev(initialLook);
const authored = layout();
const model = state.crafted ? await makeCraftedHallGLB(authored) : makeHallGLB(cc.primitives.box(), authored);
const byName = new Map(authored.map((row, index) => [row.name + '__' + index, row])),
    pbrRenderers = [];
function walk(node) {
    const data = byName.get(node.name);
    if (data) {
        node.layer = data.layer;
        const r = node.getComponent(cc.MeshRenderer);
        if (r) {
            // Large planar floor receivers need not cast onto themselves. They still receive
            // actual shadows from the roof, columns and furniture, avoiding the observed self-shadow moire.
            const floorReceiver = data.name.endsWith('deck') || data.name === 'Front walkway';
            r.shadowCastingMode =
                floorReceiver && !state.deckSelfShadow
                    ? cc.MeshRenderer.ShadowCastingMode.OFF
                    : cc.MeshRenderer.ShadowCastingMode.ON;
            r.receiveShadow = true;
            pbrRenderers.push({ r, data, node });
        }
    }
    for (const child of node.children) walk(child);
}
let mover;
function ownedHall() {
    if (!asset || !instance) return [];
    const entries = [
        { name: 'Hall glTF asset', ref: asset },
        { name: 'Hall scene root', ref: instance.root },
    ];
    for (const [kind, list] of Object.entries({
        mesh: asset.meshes,
        material: asset.materials,
        texture: asset.textures,
    }))
        [...new Set(list)].forEach((ref, i) => entries.push({ name: 'Hall ' + kind + ' ' + i, ref }));
    return entries;
}
function attachHallGI() {
    if (!baker) return;
    // Actual renderer-owned glTF PBR instance bindings; never attach shared asset materials.
    for (const { r, data } of pbrRenderers)
        if (data.layer === ABOVE && data.bake && data.material !== 5)
            detachGI.push(baker.attachMaterial(r.getMaterialInstance(0), 0.65));
}
async function acquireHall() {
    asset = await new cc.GLTFLoader({ directGGXMultiscatter: true }).parseAsync(model);
    instance = asset.instantiate();
    scene.addChild(instance.root);
    walk(instance.root);
    if (pbrRenderers.length !== authored.length)
        throw Error('authored glTF actual node count ' + pbrRenderers.length + ' / ' + authored.length);
    mover = pbrRenderers.find((v) => v.data.name === 'Moving inspection float');
    if (!taa.trackRigidMotion(mover.r)) throw Error('moving inspection object not admitted');
    attachHallGI();
    return ownedHall();
}
function releaseHall() {
    if (mover) taa.untrackRigidMotion(mover.r);
    mover = null;
    for (const off of detachGI.splice(0)) off();
    pbrRenderers.length = 0;
    instance?.dispose();
    asset?.destroy();
    instance = asset = null;
}
await acquireHall();
installAssetLifecycle({
    label: 'sunlit-water-laboratory',
    hold: ownedHall,
    release: () => {
        releaseHall();
        taa.resetHistory();
    },
    reacquire: async () => {
        const held = await acquireHall();
        waveState();
        taa.resetHistory();
        return held;
    },
});
const effectDefs = await Promise.all(
    ['water', 'caustic', 'floor'].map(async (id) => [
        id,
        await (
            await fetch(
                new URL(
                    '../' + (id === 'caustic' && state.crafted ? 'caustic-additive' : id) + '.effect.json',
                    import.meta.url,
                ),
            )
        ).json(),
    ]),
);
const mats = {};
for (const [id, data] of effectDefs) {
    const effect = Object.assign(new cc.EffectAsset(), data);
    effect.onLoaded();
    resources.effects.push(effect);
    const mat = new cc.Material();
    mat.initialize({ effectAsset: effect });
    resources.materials.push(mat);
    mats[id] = mat;
}
function grid(width, depth, cellsX, cellsZ) {
    const positions = [],
        indices = [];
    for (let z = 0; z <= cellsZ; z++)
        for (let x = 0; x <= cellsX; x++) positions.push((x / cellsX - 0.5) * width, 0, (z / cellsZ - 0.5) * depth);
    for (let z = 0; z < cellsZ; z++)
        for (let x = 0; x < cellsX; x++) {
            const a = z * (cellsX + 1) + x,
                b = a + cellsX + 1;
            indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
    return { positions, indices };
}
function surface(name, geometry, material, layer, p) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(...p);
    n.layer = layer;
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = cc.utils.createMesh(geometry, undefined, { calculateBounds: true });
    r.setSharedMaterial(material, 0);
    resources.meshes.push(r.mesh);
    resources.nodes.push(n);
    return n;
}
surface('True displaced water surface', grid(POOL_W, POOL_D, 100, 86), mats.water, SURFACE, [0, WATER_Y, POOL_Z]);
surface('Shared wave refracted-ray landing', grid(POOL_W, POOL_D, 100, 86), mats.caustic, CAUSTIC, [
    0,
    WATER_Y,
    POOL_Z,
]);
surface('Submerged tiled caustic receiver', grid(POOL_W, POOL_D, 10, 10), mats.floor, BELOW, [0, -0.78, POOL_Z]);
// True surrounding architecture/sky geometry instead of a black clear or a CSS backdrop.
function environmentBox(name, p, size, color) {
    const material = new cc.Material();
    material.initialize({ effectName: 'builtin-unlit' });
    material.setProperty('mainColor', new cc.Color(...color, 255));
    resources.materials.push(material);
    const node = surface(name, cc.primitives.box(), material, ABOVE, p);
    node.setScale(...size);
    return node;
}
environmentBox('Surrounding charcoal court', [0, -1.5, 0], [45, 0.2, 45], [34, 56, 56]);
environmentBox('Exterior daylight beyond west apertures', [-12, 7, 0], [0.18, 18, 46], [49, 89, 101]);
environmentBox('Exterior daylight beyond rear apertures', [0, 7, -13], [46, 18, 0.18], [58, 98, 106]);
mats.water.setProperty('reflectionMap', reflection.rt);
mats.water.setProperty('refractionMap', refraction.rt);
mats.floor.setProperty('causticMap', caustic.rt);
const impact = new cc.Vec4(0, 0, 0, 0),
    wave = new cc.Vec4(),
    v = (a) => new cc.Vec3(...a);
const posePath = [
    { eye: [8.8, 5.8, 10.2], look: [-0.25, 1.35, -0.45] },
    { eye: [7.45, 4.85, 11.3], look: [0.1, 1.0, -0.75] },
    { eye: [10.2, 5.65, 8.4], look: [-0.65, 1.25, -0.5] },
];
function updateCamera() {
    const { eye, look } = posePath[state.pose];
    main.n.setPosition(v(eye));
    main.n.lookAt(v(look));
    refraction.n.setPosition(v(eye));
    refraction.n.lookAt(v(look));
    // Mirror both eye and aim about the water. RT raster orientation is not manually guessed:
    // the water samples using this exact real camera's reflection projection.
    reflection.n.setPosition(eye[0], 2 * WATER_Y - eye[1], eye[2]);
    reflection.n.lookAt(new cc.Vec3(look[0], 2 * WATER_Y - look[1], look[2]), new cc.Vec3(0, 1, 0));
    mats.water.setProperty('eye', new cc.Vec4(...eye, 1));
}
function matrices() {
    const mirror = reflection.c.camera;
    // Rebuild the ordinary projection for each pose (including the A/B
    // unclipped control). Clip the same complete geometry at mean water
    // height so the real court/decks below the mirror cannot occlude the hall.
    mirror.fov = mirror.fov;
    mirror.update(true);
    if (state.reflectionClip) {
        const plane = new cc.Vec4(0, 1, 0, -WATER_Y).transformMat4(mirror.matView.clone().invert().transpose());
        mirror.calculateObliqueMat(plane);
    }
    for (const c of [refraction, caustic]) c.c.camera.update(true);
    mats.water.setProperty('reflectionVP', reflection.c.camera.matViewProj);
    mats.water.setProperty('refractionVP', refraction.c.camera.matViewProj);
    mats.floor.setProperty('causticVP', caustic.c.camera.matViewProj);
}
function waveState() {
    wave.set(state.waves ? 0.065 : 0, state.time, (SEED % 1000) * 0.073, state.crafted ? 1 : 0);
    mats.water.setProperty('wave', wave);
    mats.caustic.setProperty('wave', wave);
    mats.water.setProperty('impact', impact);
    mats.caustic.setProperty('impact', impact);
    mats.water.setProperty('channels', new cc.Vec4(+state.reflection, +state.refraction, 0, 0));
    mats.water.setProperty('optics', new cc.Vec4(0.033, 1.0, 0, native ? 1 : 0));
    mats.floor.setProperty('settings', new cc.Vec4(+state.caustics, native ? 1 : 0, 0, 0));
    if (!mover) return;
    mover.node.setPosition(
        mover.data.p[0] + Math.sin(state.time * 0.68) * 0.46,
        mover.data.p[1] + Math.sin(state.time * 1.9) * 0.03,
        mover.data.p[2],
    );
    mover.node.setRotationFromEuler(0, state.time * 12, 0);
}
// Main and UI are wholly independent native render windows. Graphics and Label are actual Cocos nodes.
const uiRoot = new cc.Node('Native UI canvas');
scene.addChild(uiRoot);
uiRoot.layer = HUD;
uiRoot.addComponent(cc.UITransform).setContentSize(W, H);
const nativeCanvas = uiRoot.addComponent(cc.Canvas);
nativeCanvas.alignCanvasWithScreen = false;
nativeCanvas.cameraComponent = ui.c;
const panel = new cc.Node('Native HUD panel/pixel calibration');
uiRoot.addChild(panel);
panel.layer = HUD;
panel.addComponent(cc.UITransform).setContentSize(W, H);
const gfx = panel.addComponent(cc.Graphics);
function label(name, text, font, color) {
    const n = new cc.Node(name);
    uiRoot.addChild(n);
    n.layer = HUD;
    n.addComponent(cc.UITransform).setContentSize(260, 32);
    const l = n.addComponent(cc.Label);
    l.string = text;
    l.fontSize = font;
    l.lineHeight = font + 5;
    l.color = color;
    l.horizontalAlign = cc.Label.HorizontalAlign.LEFT;
    return n;
}
const title = label('Native heading', 'SUNLIT  /  WATER LAB', 19, new cc.Color(246, 240, 210));
const sub = label('Native subheading', '01   /   LIGHT     WATER     ATMOSPHERE', 10, new cc.Color(192, 213, 205));
function layoutUI() {
    uiRoot.getComponent(cc.UITransform).setContentSize(W, H);
    panel.getComponent(cc.UITransform).setContentSize(W, H);
    ui.c.orthoHeight = H / 2;
    gfx.clear();
    const left = -W / 2 + 11,
        top = H / 2 - 10;
    gfx.fillColor = new cc.Color(17, 43, 44, 255);
    gfx.roundRect(left, top - 53, Math.min(W - 22, 286), 53, 5);
    gfx.fill();
    gfx.fillColor = new cc.Color(222, 183, 102, 255);
    gfx.rect(left, top - 53, 3, 53);
    gfx.fill();
    gfx.fillColor = new cc.Color(242, 236, 211, 255);
    for (let i = 0; i < 12; i += 2) gfx.rect(left + 10 + i, top - 47, 1, 7);
    gfx.fill();
    title.setPosition(left + 141, top - 17, 0);
    sub.setPosition(left + 141, top - 36, 0);
}
layoutUI();
updateCamera();
waveState();
if (native) {
    baker = await cc.createAirVoxelProbeBaker(app);
    attachHallGI();
    await baker.start(voxelInput(authored));
    while (!baker.progress.ready) await baker.advance(6);
    volumeOutput = native.createTexture({
        size: [W, H],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    field = await cc.createAirVolumetricParticleField(app, {
        count: 1000,
        width: W,
        height: H,
        resolutionScale: 0.5,
        profile: 'smoke',
        sliceSize: 24,
        slices: 18,
        seed: SEED,
    });
}
// Stock TAAU actual history resource observed by the same camera graph. Diagnostics only; no replacement pass.
const builder = cc.rendering.getCustomPipeline('Custom'),
    originalRenderCamera = builder.renderCamera;
let historyName = null,
    historyPass = null,
    activeGraph = [];
builder.renderCamera = function (camera, pipeline) {
    if (camera !== main.c.camera) return originalRenderCamera.call(this, camera, pipeline);
    historyName = null;
    historyPass = null;
    activeGraph = [];
    const add = pipeline.addRenderPass,
        restores = [];
    pipeline.addRenderPass = function (width, height, layout, ...rest) {
        const pass = add.call(this, width, height, layout, ...rest),
            row = { width, height, layout, name: null, outputs: [] };
        activeGraph.push(row);
        const rt = pass.addRenderTarget;
        restores.push(() => (pass.addRenderTarget = rt));
        pass.addRenderTarget = function (name, ...a) {
            row.outputs.push(name);
            return rt.call(this, name, ...a);
        };
        const queue = pass.addQueue;
        restores.push(() => (pass.addQueue = queue));
        pass.addQueue = function (...a) {
            const q = queue.call(this, ...a),
                quad = q.addCameraQuad;
            row.name = pass.name;
            if (pass.name?.startsWith('CameraTAAUResolve')) {
                historyName = row.outputs[0] ?? null;
                historyPass = pass.name;
            }
            if (typeof quad === 'function') {
                restores.push(() => (q.addCameraQuad = quad));
                q.addCameraQuad = function (...ar) {
                    row.name = pass.name;
                    return quad.call(this, ...ar);
                };
            }
            return q;
        };
        return pass;
    };
    try {
        return originalRenderCamera.call(this, camera, pipeline);
    } finally {
        for (const undo of restores.reverse()) undo();
        pipeline.addRenderPass = add;
    }
};
function nativeTexture(rt) {
    return rt.getGFXTexture().getTextureHandle();
}
let presentColor, presentDepth, presentBuffer, presentSampler, context, format;
if (native) {
    context = canvas.getContext('webgpu');
    format = context.getCurrentTexture().format;
    const vertex =
        '@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);}';
    const common =
        '@group(0) @binding(1) var ui:texture_2d<f32>; @group(0) @binding(2) var<uniform> info:vec4f; fn finish(c:vec3f,p:vec2i)->vec4f{var rgb=max(c,vec3f(0.));if(info.w>.5){let u=textureLoad(ui,p,0);rgb=rgb*(1.-u.a)+u.rgb;}rgb=clamp(rgb,vec3f(0.),vec3f(1.));let srgb=select(1.055*pow(rgb,vec3f(1./2.4))-.055,12.92*rgb,rgb<vec3f(.0031308));return vec4f(select(srgb,rgb,info.z>.5),1.);}';
    const color =
        vertex +
        common +
        ' @group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(3) var sm:sampler; @fragment fn f(@builtin(position) pos:vec4f)->@location(0) vec4f {return finish(textureSampleLevel(src,sm,pos.xy/info.xy,0.).rgb,vec2i(pos.xy));}';
    const depth =
        vertex +
        common +
        ' @group(0) @binding(0) var src:texture_depth_2d; @fragment fn f(@builtin(position) pos:vec4f)->@location(0) vec4f {let dim=textureDimensions(src);let uv=pos.xy/info.xy;let d=textureLoad(src,vec2i(min(vec2u(uv*vec2f(dim)),dim-vec2u(1u))),0);let eye=.1*45./max(45.-d*(45.-.1),.0001);return finish(vec3f(1.-eye/45.),vec2i(pos.xy));}';
    for (const [kind, code] of [
        ['color', color],
        ['depth', depth],
    ]) {
        const module = native.createShaderModule({ label: 'Sunlit laboratory ' + kind, code });
        const diagnostics = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
        if (diagnostics.length) throw Error(diagnostics.map((d) => d.message).join('; '));
        const pipeline = await native.createRenderPipelineAsync({
            layout: 'auto',
            vertex: { module, entryPoint: 'v' },
            fragment: { module, entryPoint: 'f', targets: [{ format }] },
        });
        if (kind === 'color') presentColor = pipeline;
        else presentDepth = pipeline;
    }
    presentBuffer = native.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    presentSampler = native.createSampler({ minFilter: 'linear', magFilter: 'linear' });
}
function onBefore() {
    if (busy || state.closed) return;
    if (state.playing) state.time += 1 / 60;
    waveState();
    matrices();
}
function onAfter() {
    if (busy || state.closed || error) return;
    try {
        const temporal = builder
            .getCameraPasses(main.c.camera)
            .find((p) => p.name === 'TAAPass')
            ?.getTemporalUpscaleStatus?.(main.c.camera);
        if (native) {
            const source = cc.getAirVolumetricOpaqueAttachments(main.c);
            depthInfo = {
                width: source.sceneDepth.width,
                height: source.sceneDepth.height,
                offset: source.sceneDepthRasterUVOffset ?? [0, 0],
                format: source.sceneDepth.format,
            };
            const draw = {
                ...source,
                output: volumeOutput,
                bounds: { min: [-2.4, 0.35, -1.65], max: [1.7, 2.45, 1.6] },
                density: state.crafted ? 0.076 : 0.11,
                emission: 0,
                uniformDensity: state.crafted ? 0.005 : 0.01,
                uniformEmission: 0,
                albedo: [0.8, 0.88, 1],
                ambient: 0.24,
                lightColor: [0.95, 0.86, 0.66],
                lightDirection: [-0.42, 0.87, 0.25],
                anisotropy: 0.12,
                shadowSteps: 3,
                raySteps: 36,
            };
            if (state.volume) {
                if (state.playing)
                    field.stepAndDraw({ dt: 1 / 60, buoyancy: 0.04, turbulence: 0.055, drag: 0.12 }, draw);
                else field.draw(draw);
            }
            const actual = historyName && root.pipeline._executor?._context.deviceTextures.get(historyName)?.texture;
            historyTexture = actual?.getTextureHandle() ?? null;
            const channels = {
                final: state.volume ? volumeOutput : source.sceneColor,
                scene: source.sceneColor,
                history: historyTexture,
                reflection: nativeTexture(reflection.rt),
                refraction: nativeTexture(refraction.rt),
                caustics: nativeTexture(caustic.rt),
                gi: baker.texture?.getGFXTexture()?.getTextureHandle(),
                ui: nativeTexture(ui.rt),
                depth: source.sceneDepth,
            };
            const tex = channels[state.debug] ?? channels.scene,
                depth = state.debug === 'depth',
                pipeline = depth ? presentDepth : presentColor,
                current = context.getCurrentTexture();
            native.queue.writeBuffer(
                presentBuffer,
                0,
                new Float32Array([
                    current.width,
                    current.height,
                    format.endsWith('srgb') ? 1 : 0,
                    +(state.debug === 'final' && state.ui),
                ]),
            );
            const entries = [
                { binding: 0, resource: tex.createView(depth ? { aspect: 'depth-only' } : {}) },
                { binding: 1, resource: nativeTexture(ui.rt).createView() },
                { binding: 2, resource: { buffer: presentBuffer } },
            ];
            if (!depth) entries.push({ binding: 3, resource: presentSampler });
            const group = native.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
                encoder = native.createCommandEncoder(),
                pass = encoder.beginRenderPass({
                    colorAttachments: [
                        { view: current.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
                    ],
                });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.draw(3);
            pass.end();
            native.queue.submit([encoder.finish()]);
        }
        state.frames++;
        status.value = [
            native ? 'Native WebGPU: GI + steam + temporal' : 'WebGL2 fallback: no GI/optical steam',
            W + '×' + H,
            temporal?.active ? 'TAAU ' + Math.round(state.scale * 100) + '%' : (temporal?.reason ?? 'TAAU off'),
        ].join(' | ');
        window.__appReady = true;
    } catch (e) {
        error = e.stack || String(e);
        status.value = String(e);
        console.error(e);
    }
}
async function setGI(enabled) {
    state.gi = enabled;
    if (!native) return;
    if (!enabled) {
        baker.invalidate();
        return;
    }
    if (baker.progress.ready) return;
    await baker.start(voxelInput(authored));
    while (!baker.progress.ready) await baker.advance(6);
}
async function set(name, value) {
    if (name === 'gi') {
        busy = true;
        try {
            await setGI(!!value);
        } finally {
            busy = false;
        }
    } else if (name === 'deckSelfShadow') {
        state.deckSelfShadow = !!value;
        for (const { r, data } of pbrRenderers)
            if (data.name.endsWith('deck') || data.name === 'Front walkway')
                r.shadowCastingMode = value
                    ? cc.MeshRenderer.ShadowCastingMode.ON
                    : cc.MeshRenderer.ShadowCastingMode.OFF;
    } else if (name === 'ao') {
        const lit = state.lookdev === 'combined' || state.lookdev === 'light';
        lookdev(value ? (lit ? 'combined' : 'ao') : lit ? 'light' : 'base');
    } else if (name === 'lookdev') {
        lookdev(value);
    } else if (name === 'feedback') {
        if (!Number.isFinite(value) || value < 0 || value > 1) throw Error('invalid temporal feedback');
        taa.feedback = value;
    } else if (name === 'scale') {
        state.scale = Number(value);
        pp.shadingScale = state.scale;
        taa.resetHistory();
    } else if (name === 'taa') {
        state.taa = !!value;
        taa.enabled = state.taa;
        taa.resetHistory();
    } else if (name === 'pose') {
        state.pose = Number(value) % posePath.length;
        updateCamera();
        taa.resetHistory();
    } else if (name === 'debug') {
        state.debug = String(value);
    } else if (name in state) state[name] = !!value;
    bloom.enabled = state.bloom;
    uiRoot.active = state.ui;
    if (name !== 'debug' && name !== 'playing') taa.resetHistory();
    waveState();
    updateControlState();
}
function updateControlState() {
    for (const name of ['gi', 'volume', 'reflection', 'refraction', 'caustics', 'waves', 'bloom'])
        $(name).setAttribute('aria-pressed', String(state[name]));
    $('ao').setAttribute('aria-pressed', String(ao.enabled));
    $('taa').setAttribute('aria-pressed', String(state.taa));
    $('play').textContent = state.playing ? 'Pause' : 'Play';
    $('play').setAttribute('aria-pressed', String(state.playing));
    $('scale').value = String(state.scale);
    $('debug').value = state.debug;
}
async function reset() {
    state.time = 2.4;
    state.pose = 0;
    state.playing = false;
    state.reflection =
        state.refraction =
        state.caustics =
        state.waves =
        state.bloom =
        state.volume =
        state.ui =
        state.taa =
            true;
    state.reflectionClip = true;
    state.scale = 1;
    state.debug = 'final';
    pp.shadingScale = 1;
    taa.enabled = true;
    taa.feedback = 0.9;
    await set('deckSelfShadow', false);
    lookdev(initialLook);
    bloom.enabled = true;
    uiRoot.active = true;
    impact.set(0, 0, 0, 0);
    field?.reset(SEED);
    if (native && !state.gi) await set('gi', true);
    updateCamera();
    waveState();
    taa.resetHistory();
    updateControlState();
}
let resizePromise = null;
async function resize(w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 32 || h < 32 || w > 2048 || h > 2048)
        throw Error('invalid authored laboratory extent');
    if (w === W && h === H) return;
    busy = true;
    try {
        W = w;
        H = h;
        reflection.rt.resize(Math.round(w * 0.75), Math.round(h * 0.75));
        refraction.rt.resize(Math.round(w * 0.75), Math.round(h * 0.75));
        if (native) {
            main.rt.resize(w, h);
            ui.rt.resize(w, h);
            await field.resize(w, h, 0.5);
            await native.queue.onSubmittedWorkDone();
            volumeOutput.destroy();
            volumeOutput = native.createTexture({
                size: [w, h],
                format: 'rgba16float',
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
            });
        }
        mats.water.setProperty('reflectionMap', reflection.rt);
        mats.water.setProperty('refractionMap', refraction.rt);
        layoutUI();
        updateCamera();
        taa.resetHistory();
        state.resizeCount++;
    } finally {
        busy = false;
    }
}
const onResize = () => {
    if (state.closed || resizePromise) return;
    const w = canvas.width,
        h = canvas.height;
    if (w === W && h === H) return;
    resizePromise = resize(w, h)
        .catch((e) => {
            error = String(e);
            console.error(e);
        })
        .finally(() => (resizePromise = null));
};
function ripple(x, y) {
    const ray = main.c.screenPointToRay(x, y),
        dy = ray.d.y;
    if (Math.abs(dy) < 0.00001) return false;
    const k = (WATER_Y - ray.o.y) / dy,
        px = ray.o.x + k * ray.d.x,
        pz = ray.o.z + k * ray.d.z;
    if (k <= 0 || Math.abs(px) > POOL_W / 2 || Math.abs(pz - POOL_Z) > POOL_D / 2) return false;
    impact.set(px, pz, state.time, 1);
    state.inputCount++;
    return true;
}
const onPointer = (e) => {
    const rect = canvas.getBoundingClientRect();
    ripple(((e.clientX - rect.left) * W) / rect.width, ((rect.bottom - e.clientY) * H) / rect.height);
};
canvas.addEventListener('pointerdown', onPointer);
window.addEventListener('resize', onResize);
for (const name of ['gi', 'volume', 'reflection', 'refraction', 'caustics', 'waves', 'bloom'])
    $(name).onclick = () => void set(name, !state[name]).catch((e) => console.error(e));
$('ao').onclick = () => void set('ao', !ao.enabled);
$('taa').onclick = () => void set('taa', !state.taa);
$('play').onclick = () => void set('playing', !state.playing);
$('camera').onclick = () => void set('pose', state.pose + 1);
$('reset').onclick = () => void reset();
$('scale').onchange = (e) => void set('scale', Number(e.target.value));
$('debug').onchange = (e) => void set('debug', e.target.value);
if (!native) {
    $('gi').disabled = $('volume').disabled = $('debug').disabled = true;
    state.gi = false;
    state.volume = false;
}
updateControlState();
async function close() {
    if (state.closed) return;
    state.closed = true;
    cc.director.off(cc.Director.EVENT_BEFORE_DRAW, onBefore);
    cc.director.off(cc.Director.EVENT_AFTER_DRAW, onAfter);
    window.removeEventListener('resize', onResize);
    canvas.removeEventListener('pointerdown', onPointer);
    builder.renderCamera = originalRenderCamera;
    clock?.end();
    await resizePromise;
    if (native) await native.queue.onSubmittedWorkDone();
    field?.dispose();
    releaseHall();
    baker?.dispose();
    volumeOutput?.destroy();
    presentBuffer?.destroy();
    for (const n of resources.nodes) n.destroy();
    for (const m of resources.meshes) m.destroy();
    for (const m of resources.materials) m.destroy();
    for (const e of resources.effects) e.destroy();
    for (const t of resources.targets) t.destroy();
    await app.close();
}
window.__airSunlit = {
    state: () => ({
        ...state,
        error,
        capability,
        layoutCount: pbrRenderers.length,
        qualityStatus:
            state.scale === 0.5
                ? 'experimental — richer scene did not meet original static SSIM target'
                : 'scoped software GPU only — physical acceptance pending',
        giProgress: baker?.progress,
        volumeInfo: field?.info,
        depthInfo,
        historyPass,
        historyName,
        historyAvailable: !!historyTexture,
        graph: activeGraph,
        temporal: builder
            .getCameraPasses(main.c.camera)
            .find((p) => p.name === 'TAAPass')
            ?.getTemporalUpscaleStatus?.(main.c.camera),
        extent: [W, H],
    }),
    set,
    reset,
    resize,
    ripple,
    close,
    async step(n = 1) {
        if (!clock) throw Error('step mode not active');
        for (let i = 0; i < n; i++) await clock.step(1 / 60);
        if (native) await native.queue.onSubmittedWorkDone();
        if (error) throw Error(error);
    },
    targets: () =>
        native
            ? {
                  scene: nativeTexture(main.rt),
                  reflection: nativeTexture(reflection.rt),
                  refraction: nativeTexture(refraction.rt),
                  caustics: nativeTexture(caustic.rt),
                  ui: nativeTexture(ui.rt),
                  volume: volumeOutput,
                  history: historyTexture,
                  depth: cc.getAirVolumetricOpaqueAttachments(main.c).sceneDepth,
              }
            : null,
    device: native,
    scene,
    camera: main.c,
};
window.__airSunlit.close = close;
cc.director.on(cc.Director.EVENT_BEFORE_DRAW, onBefore);
cc.director.on(cc.Director.EVENT_AFTER_DRAW, onAfter);
app.run(scene);
if (isTest) {
    clock = cc.createStepClock({ stepTimeoutMs: 15000 });
    clock.begin();
}
window.addEventListener('pagehide', () => void close(), { once: true });
