import * as cc from '/build/cocosair.module.js';
import { MeshoptDecoder } from '/build/gltf-decoders/meshopt/meshopt_decoder.mjs';
import { authoredGLTF } from './morph.js';
const $ = (id) => document.getElementById(id),
    canvas = document.querySelector('canvas'),
    backend = new URL(location.href).searchParams.get('backend') || 'webgl2';
const key = 'air-ex03-recovery-' + backend,
    defaults = { index: 65535, layout: 'full', morph: 0, seed: 17 };
let restored;
try {
    restored = JSON.parse(sessionStorage.getItem(key));
} catch {}
sessionStorage.removeItem(key);
function normalized(s = {}) {
    return {
        index: [65534, 65535, 65536].includes(s.index) ? s.index : defaults.index,
        layout: s.layout === 'lean' ? 'lean' : 'full',
        morph: [0, 1, 2].includes(s.morph) ? s.morph : 0,
        seed: Number.isFinite(s.seed) ? Math.max(0, Math.min(255, s.seed | 0)) : defaults.seed,
    };
}
let state = normalized(restored?.state),
    generation = restored?.generation || 0;
for (const [k, v] of Object.entries(state)) $(k).value = v;
const states = [],
    events = [];
for (const type of ['webglcontextlost', 'webglcontextrestored'])
    canvas.addEventListener(type, (e) => events.push({ type, trusted: e.isTrusted }));
const app = await cc.createAirApp({
    canvas,
    renderer: backend,
    screenMode: 'container',
    container: '#host',
    pixelRatioCap: 1,
    contextLoss: { reload: () => location.reload() },
});
const d = cc.director.root.device;
if (d.gfxAPI !== (backend === 'webgl2' ? cc.gfx.API.WEBGL2 : cc.gfx.API.WEBGPU))
    throw Error('Requested backend unavailable');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('Reconstruction bench'),
    cameraNode = new cc.Node('Bench camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.near = 0.1;
camera.far = 10;
camera.visibility = cc.Layers.Enum.DEFAULT;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(12, 23, 35, 255);
const lightNode = new cc.Node('Key light');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(-20, -25, 0);
lightNode.addComponent(cc.DirectionalLight).illuminance = 48000;
const boundMat = new cc.Material();
boundMat.initialize({ effectName: 'builtin-unlit' });
boundMat.setProperty('mainColor', new cc.Color(238, 130, 65, 255));
const dynNode = new cc.Node('Dynamic index specimen');
scene.addChild(dynNode);
dynNode.setPosition(-1.95, 0, 0);
const dyn = dynNode.addComponent(cc.MeshRenderer);
let mesh,
    layoutRebuilds = 0;
const cap = { maxSubMeshes: 1, maxSubMeshVertices: 65537, maxSubMeshIndices: 3 };
function rebuild() {
    const { index, layout, seed } = state;
    const pos = new Float32Array(65537 * 3),
        lean = layout === 'lean',
        y = 0.48 + (seed % 7) * 0.018;
    pos.set([-0.48, -0.46, 0, 0.48, -0.46, 0]);
    pos.set([lean ? 0.24 : -0.15, y, 0], index * 3);
    let attrs = {};
    if (!lean) {
        const normals = new Float32Array(pos.length),
            uvs = new Float32Array(65537 * 2);
        for (const i of [0, 1, index]) normals[i * 3 + 2] = 1;
        uvs[2] = 1;
        uvs[index * 2] = 0.5;
        uvs[index * 2 + 1] = 1;
        attrs = { normals, uvs };
    }
    mesh = cc.utils.MeshUtils.createDynamicMesh(
        0,
        {
            positions: pos,
            ...attrs,
            ...(index > 65535
                ? { indices32: new Uint32Array([0, 1, index]) }
                : { indices16: new Uint16Array([0, 1, index]) }),
            minPos: new cc.Vec3(-0.48, -0.46, 0),
            maxPos: new cc.Vec3(0.48, 0.7, 0),
        },
        mesh,
        cap,
    );
    if (!dyn.mesh) {
        dyn.mesh = mesh;
        dyn.setMaterial(boundMat, 0);
    }
    layoutRebuilds++;
}
rebuild();
const loader = new cc.GLTFLoader({ meshoptDecoder: cc.createMeshoptDecoder(MeshoptDecoder) });
const meshopt = await loader.loadAsync(new URL('../assets/meshopt-required.glb', import.meta.url).href),
    center = meshopt.instantiate();
scene.addChild(center.root);
center.root.setPosition(0, -0.5, 0);
const image = new cc.ImageAsset({
    _data: new Uint8Array([220, 40, 30, 255, 30, 190, 70, 255, 50, 80, 220, 255, 235, 200, 30, 255]),
    _compressed: false,
    width: 2,
    height: 2,
    format: cc.gfx.Format.RGBA8,
    mipmapLevelDataSize: [],
});
const texture = new cc.Texture2D();
texture.setFilters(cc.Texture2D.Filter.NEAREST, cc.Texture2D.Filter.NEAREST);
texture.setMipFilter(cc.Texture2D.Filter.NONE);
texture.image = image;
const mat = center.root.getComponentInChildren(cc.MeshRenderer).getMaterialInstance(0);
mat.recompileShaders({ USE_ALBEDO_MAP: true });
mat.setProperty('mainTexture', texture);
mat.setProperty('albedo', new cc.Vec4(1, 1, 1, 1));
const morphAsset = await new cc.GLTFLoader().parseAsync(authoredGLTF()),
    morph = morphAsset.instantiate();
scene.addChild(morph.root);
morph.root.setPosition(1.55, -0.12, 0);
morph.root.setScale(1.9, 1.9, 1.9);
const skin = morph.root.getComponentInChildren(cc.MeshRenderer);
skin.getMaterialInstance(0).setProperty('albedo', new cc.Vec4(0.2, 1, 0.64, 1));
function deform() {
    skin.setWeights([state.morph === 1 ? 1 : 0, state.morph === 2 ? 1 : 0], 0);
}
deform();
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
const own = (name, fn) => app.session.own(fn, name);
own('EX03 dynamic mesh', () => mesh.destroy());
own('EX03 unlit material', () => boundMat.destroy());
own('EX03 decoded image', () => image.destroy());
own('EX03 sampled texture', () => texture.destroy());
own('EX03 meshopt asset', () => meshopt.destroy());
own('EX03 morph asset', () => morphAsset.destroy());
own('EX03 meshopt instance', () => center.dispose());
own('EX03 morph instance', () => morph.dispose());
let sequence = Promise.resolve(),
    retiring = false;
const ext = d.gl?.getExtension('WEBGL_lose_context');
function report() {
    const loaded = meshopt.meshes[0],
        ia = dyn.model?.subModels[0]?.inputAssembler;
    return {
        backend,
        generation,
        state: { ...state },
        attributes: ia?.attributes.map((o) => o.name),
        gpuStride: mesh.renderingSubMeshes[0].indexBuffer.stride,
        indices: Array.from(mesh.readIndices(0)).slice(0, 3),
        meshoptVertices: loaded.readAttribute(0, cc.gfx.AttributeName.ATTR_POSITION).length / 3,
        meshoptIndices: Array.from(loaded.readIndices(0)),
        meshoptAvailable: cc.isMeshoptAvailable(MeshoptDecoder),
        restored,
        layoutRebuilds,
        timeOrigin: performance.timeOrigin,
    };
}
async function frame() {
    for (let i = 0; i < 3; i++) await clock.step(1 / 60);
    const r = report();
    $('status').textContent =
        'Generation ' +
        generation +
        ' • GPU index ' +
        r.gpuStride * 8 +
        ' bits • ' +
        r.attributes.length +
        ' attributes • Meshopt ' +
        r.meshoptVertices +
        ' vertices • ' +
        (generation ? 'new healthy document' : 'healthy');
}
function redraw(fn) {
    sequence = sequence
        .then(async () => {
            if (retiring) return;
            fn();
            await frame();
        })
        .catch((e) => {
            window.benchError = String(e);
            $('status').textContent = String(e);
        });
    return sequence;
}
for (const k of Object.keys(defaults))
    $(k).onchange = () =>
        redraw(() => {
            const v = $(k).value;
            state = normalized({ ...state, [k]: k === 'layout' ? v : Number(v) });
            $(k).value = state[k];
            if (k === 'morph') deform();
            else rebuild();
        });
$('reset').onclick = () =>
    redraw(() => {
        state = { ...defaults };
        for (const [k, v] of Object.entries(state)) $(k).value = v;
        rebuild();
        deform();
    });
$('lose').disabled = !ext && !d.nativeDevice;
$('lose').onclick = () => {
    if (retiring) return;
    retiring = true;
    $('status').textContent = 'Retiring old GPU bindings…';
    if (d.gl) ext.loseContext();
    else d.nativeDevice.destroy();
};
app.contextHealth.onChange((info) => {
    states.push(info.state);
    if (info.state === 'lost' && ext) setTimeout(() => ext.restoreContext(), 100);
    if (info.state === 'failed')
        queueMicrotask(async () => {
            try {
                const nativeLoss = d.nativeDevice ? await d.nativeDevice.lost : null;
                clock.end();
                const cleanup = await app.close();
                sessionStorage.setItem(
                    key,
                    JSON.stringify({
                        state,
                        generation: generation + 1,
                        states,
                        events,
                        cleanup,
                        beforeOrigin: performance.timeOrigin,
                        nativeReason: nativeLoss?.reason,
                    }),
                );
                if (!app.contextHealth.requestReload()) throw Error('Engine declined healthy rebuild');
            } catch (e) {
                window.benchError = String(e);
                $('status').textContent = String(e);
            }
        });
});
await frame();
window.meshBench = {
    report,
    drain: () => sequence,
    close: async () => {
        await sequence;
        clock.end();
        return app.close();
    },
};
