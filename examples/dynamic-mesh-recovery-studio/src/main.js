import * as cc from '/build/cocosair.module.js';
import { MeshoptDecoder } from '/build/gltf-decoders/meshopt/meshopt_decoder.mjs';
import { authoredGLTF } from './morph.js';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';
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
let boundMat, dynNode, dyn, mesh, meshopt, center, image, texture, centerMat, morphAsset, morph, skin, morphMat;
let layoutRebuilds = 0,
    ownership = [];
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
async function acquireSpecimens() {
    boundMat = new cc.Material();
    boundMat.initialize({ effectName: 'builtin-unlit' });
    boundMat.setProperty('mainColor', new cc.Color(238, 130, 65, 255));
    dynNode = new cc.Node('Dynamic index specimen');
    scene.addChild(dynNode);
    dynNode.setPosition(-1.95, 0, 0);
    dyn = dynNode.addComponent(cc.MeshRenderer);
    mesh = undefined;
    rebuild();
    const loader = new cc.GLTFLoader({ meshoptDecoder: cc.createMeshoptDecoder(MeshoptDecoder) });
    meshopt = await loader.loadAsync(new URL('../assets/meshopt-required.glb', import.meta.url).href);
    center = meshopt.instantiate();
    scene.addChild(center.root);
    center.root.setPosition(0, -0.5, 0);
    image = new cc.ImageAsset({
        _data: new Uint8Array([220, 40, 30, 255, 30, 190, 70, 255, 50, 80, 220, 255, 235, 200, 30, 255]),
        _compressed: false,
        width: 2,
        height: 2,
        format: cc.gfx.Format.RGBA8,
        mipmapLevelDataSize: [],
    });
    texture = new cc.Texture2D();
    texture.setFilters(cc.Texture2D.Filter.NEAREST, cc.Texture2D.Filter.NEAREST);
    texture.setMipFilter(cc.Texture2D.Filter.NONE);
    texture.image = image;
    centerMat = center.root.getComponentInChildren(cc.MeshRenderer).getMaterialInstance(0);
    centerMat.recompileShaders({ USE_ALBEDO_MAP: true });
    centerMat.setProperty('mainTexture', texture);
    centerMat.setProperty('albedo', new cc.Vec4(1, 1, 1, 1));
    morphAsset = await new cc.GLTFLoader().parseAsync(authoredGLTF());
    morph = morphAsset.instantiate();
    scene.addChild(morph.root);
    morph.root.setPosition(1.55, -0.12, 0);
    morph.root.setScale(1.9, 1.9, 1.9);
    skin = morph.root.getComponentInChildren(cc.MeshRenderer);
    morphMat = skin.getMaterialInstance(0);
    morphMat.setProperty('albedo', new cc.Vec4(0.2, 1, 0.64, 1));
    deform();
}
function deform() {
    skin.setWeights([state.morph === 1 ? 1 : 0, state.morph === 2 ? 1 : 0], 0);
}
await acquireSpecimens();
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
// Session ownership remains the same eight real cleanup callbacks for device loss and close.
// Capture each value when registering: a retired callback may never refer to the new generation.
function registerOwnership() {
    const values = [mesh, boundMat, image, texture, meshopt, morphAsset, center, morph];
    const names = [
        'dynamic mesh',
        'unlit material',
        'decoded image',
        'sampled texture',
        'meshopt asset',
        'morph asset',
        'meshopt instance',
        'morph instance',
    ];
    ownership = names.map((name, i) => {
        const ref = values[i];
        const cleanup = i < 6 ? () => ref.destroy() : () => ref.dispose();
        return { cleanup, unregister: app.session.own(cleanup, 'EX03 ' + name) };
    });
}
registerOwnership();
let sequence = Promise.resolve(),
    retiring = false,
    lifecycleBusy = false;
const owned = () => {
    if (!ownership.length) return [];
    // Include nodes and concrete owned meshes/materials, not merely the GLTF handles.
    const oldMeshopt = meshopt,
        oldMorphAsset = morphAsset;
    const entries = [
        { name: 'dynamic node', ref: dynNode },
        { name: 'dynamic mesh', ref: mesh },
        { name: 'unlit material', ref: boundMat },
        { name: 'decoded image', ref: image },
        { name: 'sampled texture', ref: texture },
        { name: 'meshopt asset', ref: meshopt, released: () => !oldMeshopt.isValid && oldMeshopt.refCount === 0 },
        {
            name: 'morph asset',
            ref: morphAsset,
            released: () => !oldMorphAsset.isValid && oldMorphAsset.refCount === 0,
        },
        { name: 'meshopt root', ref: center.root },
        { name: 'morph root', ref: morph.root },
    ];
    for (const [label, asset] of [
        ['meshopt', meshopt],
        ['morph', morphAsset],
    ]) {
        for (const [i, ref] of asset.meshes.entries()) entries.push({ name: label + ' mesh ' + i, ref });
        for (const [i, ref] of asset.materials.entries()) entries.push({ name: label + ' material ' + i, ref });
    }
    for (const [label, ref] of [
        ['meshopt live material', centerMat],
        ['morph live material', morphMat],
    ]) {
        entries.push({ name: label, ref, released: () => ref.passes.length === 0 });
    }
    return entries;
};
const ext = d.gl?.getExtension('WEBGL_lose_context');
function report() {
    if (retiring || lifecycleBusy)
        return {
            backend,
            generation,
            state: { ...state },
            timeOrigin: performance.timeOrigin,
            retiring,
            lifecycleBusy,
        };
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
            if (retiring || lifecycleBusy) return;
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
    if (retiring || lifecycleBusy) return;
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
// §25 is a healthy-device scene-resource cycle, separate from deliberate native loss
// (which necessarily reloads a whole document and cannot return a same-page receipt).
installAssetLifecycle({
    label: 'dynamic-mesh-recovery-studio',
    hold: owned,
    release: () => {
        dynNode.removeFromParent();
        center.root.removeFromParent();
        morph.root.removeFromParent();
        dynNode.destroy();
        // Transfer ownership out of the session, detach the retired renderers,
        // and retire these exact private materials before the glTF roots/assets.
        for (const ref of [centerMat, morphMat]) ref.destroy();
        for (const entry of [...ownership].reverse()) {
            entry.unregister();
            entry.cleanup();
        }
        ownership = [];
    },
    reacquire: async () => {
        await acquireSpecimens();
        registerOwnership();
        return owned();
    },
});
const lifecycle = window.__lifecycle;
let lifecycleRun;
window.__lifecycle = () => {
    if (lifecycleRun) return lifecycleRun;
    lifecycleRun = (async () => {
        await sequence;
        if (retiring) throw Error('Native device retirement already in progress');
        lifecycleBusy = true;
        // Let the actual engine update and draw on its normal clock; the shared
        // helper observes two cycles after release and two after reacquire.
        clock.end();
        try {
            return await lifecycle();
        } finally {
            clock.begin();
            lifecycleBusy = false;
            if (ownership.length) await frame();
        }
    })();
    return lifecycleRun;
};
$('lifecycle').onclick = async () => {
    $('lifecycle').disabled = true;
    try {
        const receipt = await window.__lifecycle();
        $('lifecycle').textContent =
            receipt.released && receipt.reloaded && !receipt.errors.length
                ? 'Rebuilt ' + receipt.held + ' resources'
                : 'Lifecycle failed';
    } catch (error) {
        window.benchError = String(error);
        $('status').textContent = String(error);
    }
};
window.meshBench = {
    report,
    drain: () => sequence,
    close: async () => {
        await sequence;
        if (lifecycleRun) await lifecycleRun;
        clock.end();
        return app.close();
    },
};
