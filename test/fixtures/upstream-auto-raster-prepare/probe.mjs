import * as cc from '/build/cocosair.module.js';
const mode = new URL(location.href).searchParams.get('mode') || 'cold';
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
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu', pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
const device = cc.director.root.device,
    native = device.nativeDevice,
    g = cc.gfx,
    r = cc.rendering;
if (!cc.director.root.usesCustomPipeline || !native) throw Error('actual Custom WebGPU required');
const ppl = cc.director.root.customPipeline;
if (typeof ppl.executePreparedRasterGraph !== 'function') throw Error('no public preparation entry');
ppl.pipelineSceneData.isHDR = false;
const width = 128,
    height = 128,
    scene = new cc.Scene('Actual managed offscreen cold graph');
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
camera.visibility = cc.Layers.Enum.DEFAULT;
scene.globals.shadows.enabled = false;
function authoredGltf(mask) {
    const arrays = [
        new Float32Array([-0.38, -0.36, 0, 0.38, -0.36, 0, 0.38, 0.36, 0, -0.38, 0.36, 0]),
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        new Uint16Array([0, 1, 2, 0, 2, 3]),
    ];
    let n = 0;
    const views = arrays.map((a) => {
        const v = { buffer: 0, byteOffset: n, byteLength: a.byteLength };
        n += a.byteLength;
        return v;
    });
    const bytes = new Uint8Array(n);
    arrays.forEach((a, i) => bytes.set(new Uint8Array(a.buffer), views[i].byteOffset));
    const accessors = arrays.map((a, i) => ({
        bufferView: i,
        componentType: i === 3 ? 5123 : 5126,
        count: i === 3 ? 6 : 4,
        type: i === 3 ? 'SCALAR' : i === 2 ? 'VEC2' : 'VEC3',
    }));
    accessors[0].min = [-0.38, -0.36, 0];
    accessors[0].max = [0.38, 0.36, 0];
    const c = window.document.createElement('canvas');
    c.width = c.height = 4;
    const ctx = c.getContext('2d'),
        image = ctx.createImageData(4, 4);
    for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) image.data.set([255, 255, 255, mask && x >= 2 ? 0 : 255], (y * 4 + x) * 4);
    ctx.putImageData(image, 0, 0);
    return JSON.stringify({
        asset: { version: '2.0', generator: 'Air independent cold ordinary graph' },
        extensionsUsed: ['KHR_materials_unlit'],
        buffers: [
            { byteLength: n, uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes)) },
        ],
        bufferViews: views,
        accessors,
        images: [{ uri: c.toDataURL('image/png') }],
        samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
        textures: [{ source: 0, sampler: 0 }],
        materials: [
            {
                extensions: { KHR_materials_unlit: {} },
                alphaMode: mask ? 'MASK' : 'OPAQUE',
                alphaCutoff: 0.5,
                doubleSided: true,
                pbrMetallicRoughness: {
                    baseColorFactor: mask ? [0.08, 0.8, 0.08, 1] : [0.8, 0.08, 0.08, 1],
                    baseColorTexture: { index: 0 },
                    metallicFactor: 0,
                    roughnessFactor: 1,
                },
            },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    });
}
const assets = [],
    instances = [],
    validationErrors = [],
    events = [],
    prepared = new Set(),
    images = {},
    rows = [];
let active = false,
    intervention,
    pipelineAtDraw,
    nextId = 0,
    epoch = 0,
    preGraphDrawCount = 0;
const identities = new WeakMap();
function id(obj) {
    if (!obj) return null;
    if (!identities.has(obj)) identities.set(obj, ++nextId);
    return identities.get(obj);
}
function trace(kind, extra = {}) {
    if (active) events.push({ kind, ...extra });
}
const onError = (e) => validationErrors.push(e.error?.message || String(e.error));
native.addEventListener('uncapturederror', onError);
const originalAsync = native.createRenderPipelineAsync,
    originalSync = native.createRenderPipeline,
    originalSubmit = native.queue.submit;
native.createRenderPipelineAsync = function (info) {
    const launchEpoch = epoch;
    trace('async-start', { label: info.vertex.module.label, formats: info.fragment?.targets?.map((t) => t?.format) });
    const operation = originalAsync.call(this, info);
    if (active && intervention) {
        const action = intervention;
        intervention = null;
        action();
    }
    return operation.then(
        (p) => {
            prepared.add(p);
            if (epoch === launchEpoch) trace('async-ready', { id: id(p) });
            return p;
        },
        (e) => {
            if (epoch === launchEpoch) trace('async-failed', { message: e.message });
            throw e;
        },
    );
};
native.createRenderPipeline = function (info) {
    const p = originalSync.call(this, info);
    trace('sync-create', { id: id(p), label: info.vertex.module.label });
    return p;
};
native.queue.submit = function (cmds) {
    trace('submit', { count: cmds.length });
    return originalSubmit.call(this, cmds);
};
const proto = GPURenderPassEncoder.prototype,
    methods = { setPipeline: proto.setPipeline, draw: proto.draw, drawIndexed: proto.drawIndexed };
proto.setPipeline = function (p) {
    pipelineAtDraw = p;
    trace('set-pipeline', { id: id(p), prepared: prepared.has(p) });
    return methods.setPipeline.call(this, p);
};
for (const method of ['draw', 'drawIndexed'])
    proto[method] = function (...args) {
        if (epoch === 0) preGraphDrawCount++;
        trace(method, { id: id(pipelineAtDraw), prepared: prepared.has(pipelineAtDraw), args });
        return methods[method].apply(this, args);
    };
function build(extra = false) {
    ppl.beginSetup();
    ppl.addRenderTarget('u02-cold-color', g.Format.RGBA8, width, height);
    // Real resource descriptor declares TRANSFER_SRC for the independent native pixel oracle.
    const graph = ppl.resourceGraph;
    graph.getDesc(graph.vertex('u02-cold-color')).flags |= r.ResourceFlags.TRANSFER_SRC;
    ppl.addDepthStencil('u02-cold-depth', g.Format.DEPTH_STENCIL, width, height);
    const pass = ppl.addRenderPass(width, height, 'default');
    pass.addRenderTarget('u02-cold-color', g.LoadOp.CLEAR, g.StoreOp.STORE, new g.Color(0, 0, 0, 1));
    pass.addDepthStencil('u02-cold-depth', g.LoadOp.CLEAR, g.StoreOp.STORE, 1, 0, g.ClearFlagBit.DEPTH_STENCIL);
    pass.addQueue(r.QueueHint.RENDER_OPAQUE, 'default').addScene(
        camera.camera,
        r.SceneFlags.OPAQUE | r.SceneFlags.MASK,
    );
    if (extra) {
        const other = ppl.addRenderPass(width, height, 'default');
        other.addRenderTarget('u02-cold-color', g.LoadOp.CLEAR, g.StoreOp.STORE, new g.Color(0, 0, 0, 1));
    }
    ppl.endSetup();
    return {
        vertices: ppl.renderGraph.nv(),
        compiledValidity: Array.from({ length: ppl.renderGraph.nv() }, (_, i) => ppl.renderGraph.getValid(i)),
    };
}
function updateRenderer() {
    scene.renderScene.update(cc.director.getTotalFrames());
    camera.camera.update(true);
}
function drawEvents(log) {
    return log.filter((x) => x.kind === 'draw' || x.kind === 'drawIndexed');
}
function owner() {
    const c = ppl._executor?._context;
    const texture = c?.deviceTextures?.get('u02-cold-color')?.texture;
    const pass = c && Array.from(c.devicePasses.values()).find((p) => p.framebuffer.colorTextures.includes(texture));
    return {
        texture: id(texture),
        nativeTexture: id(texture?.gpuTexture?.gpuTexture),
        framebuffer: id(pass?.framebuffer),
        renderPass: id(pass?.renderPass),
        passes: c?.devicePasses.size ?? 0,
        textures: c?.deviceTextures.size ?? 0,
    };
}
async function tryGraph(label, { action, signal, extra = false, busy = false, microAbort } = {}) {
    updateRenderer();
    const graph = build(extra);
    const before = cc.director.getTotalFrames(),
        start = events.length;
    active = true;
    epoch++;
    intervention = action;
    let receipt, error, busyError;
    try {
        const task = ppl.executePreparedRasterGraph(signal, 15000);
        if (busy) {
            try {
                ppl.beginSetup();
            } catch (e) {
                busyError = String(e.message);
            }
        }
        if (microAbort) queueMicrotask(microAbort);
        receipt = await task;
    } catch (e) {
        error = { code: e.code, name: e.name, message: e.message, stack: e.stack };
    } finally {
        active = false;
        intervention = null;
    }
    const log = events.slice(start),
        after = cc.director.getTotalFrames();
    const row = {
        label,
        graph,
        receipt,
        error,
        busyError,
        before,
        after,
        events: log,
        owner: owner(),
        consumed: ppl.renderGraph.nv() === 0,
    };
    rows.push(row);
    window.cameraDiagnostics = rows;
    return row;
}
async function pixels(label) {
    const target = ppl._executor._context.deviceTextures.get('u02-cold-color').texture;
    const bpr = width * 4,
        b = native.createBuffer({ size: bpr * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const encoder = native.createCommandEncoder();
        encoder.copyTextureToBuffer(
            { texture: target.gpuTexture.gpuTexture },
            { buffer: b, bytesPerRow: bpr, rowsPerImage: height },
            { width, height, depthOrArrayLayers: 1 },
        );
        native.queue.submit([encoder.finish()]);
        await b.mapAsync(GPUMapMode.READ);
        const bytes = new Uint8Array(b.getMappedRange()).slice();
        const rgba = new Uint8ClampedArray(bytes),
            counts = { leftRed: 0, rightGreen: 0, other: 0 };
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const o = (y * width + x) * 4;
                if (rgba[o] > 60 && rgba[o] > 2 * rgba[o + 1] && x < width / 2) counts.leftRed++;
                else if (rgba[o + 1] > 60 && rgba[o + 1] > 2 * rgba[o] && x >= width / 2) counts.rightGreen++;
                else if (rgba[o] || rgba[o + 1] || rgba[o + 2]) counts.other++;
            }
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        const ctx = c.getContext('2d');
        ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
        images[label] = c.toDataURL('image/png').split(',')[1];
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
            .map((x) => x.toString(16).padStart(2, '0'))
            .join('');
        return { hash, counts };
    } finally {
        b.destroy();
    }
}
try {
    for (let i = 0; i < 2; i++) {
        const asset = await new cc.GLTFLoader().parseAsync(authoredGltf(!!i));
        assets.push(asset);
        const inst = asset.instantiate();
        instances.push(inst);
        scene.addChild(inst.root);
        inst.root.walk((n) => (n.layer = cc.Layers.Enum.DEFAULT));
        inst.root.setPosition(i ? 0.48 : -0.48, 0, 0);
    }
    // app.run() schedules a real loop but pause synchronously in the same turn;
    // no Director.tick/StepClock/discovery draw is executed before preparation.
    const frameBefore = cc.director.getTotalFrames();
    app.run(scene);
    cc.game.pause();
    if (cc.director.getTotalFrames() !== frameBefore) throw Error('unexpected pre-preparation game frame');
    if (mode === 'unsupported') {
        await tryGraph('unsupported', { extra: true });
    }
    if (mode === 'cancel') {
        const ac = new AbortController();
        await tryGraph('cancel', { signal: ac.signal, action: () => ac.abort(), busy: true });
    }
    if (mode === 'stale') {
        await tryGraph('stale', { action: () => cameraNode.setPosition(0.2, 0, 3), busy: true });
        cameraNode.setPosition(0, 0, 3);
    }
    const cold = await tryGraph(mode === 'cold' ? 'cold' : 'retry', { busy: true });
    if (!cold.receipt) throw Error('actual graph rejected: ' + JSON.stringify(cold.error));
    cold.pixel = await pixels(cold.label);
    if (mode === 'cold') {
        const ac = new AbortController();
        const cancelled = await tryGraph('warm-cancel', { signal: ac.signal, microAbort: () => ac.abort() });
        cancelled.pixel = await pixels('warm-cancel');
        const recovered = await tryGraph('warm-recover');
        if (!recovered.receipt) throw Error('warm recovery ' + JSON.stringify(recovered.error));
        recovered.pixel = await pixels('warm-recover');
    }
    await native.queue.onSubmittedWorkDone();
    window.cameraReceipt = {
        mode,
        frameBefore,
        rows,
        captures: images,
        validationErrors,
        clockPaused: cc.game.isPaused(),
        preGraphDrawCount,
        modelPrograms: instances.map((inst) =>
            inst.root
                .getComponentInChildren(cc.MeshRenderer)
                .model.subModels.map((s) => s.passes.map((p) => p.program)),
        ),
    };
} catch (e) {
    window.cameraError = e.stack || String(e);
} finally {
    try {
        active = false;
        native.createRenderPipelineAsync = originalAsync;
        native.createRenderPipeline = originalSync;
        native.queue.submit = originalSubmit;
        for (const [k, v] of Object.entries(methods)) proto[k] = v;
        instances.forEach((x) => x.dispose());
        assets.forEach((x) => x.destroy());
        await app.close();
        native.removeEventListener('uncapturederror', onError);
        if (window.cameraReceipt) window.cameraReceipt.closed = true;
    } catch (e) {
        window.cameraError ??= e.stack || String(e);
    }
    window.cameraDone = true;
}
