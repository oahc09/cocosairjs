import * as m from '/build/cocosair.module.js';
import { positions, delta, makeGLB, analyticVertices } from '/joint-texture-geometry.mjs';
const kind = new URL(location.href).searchParams.get('kind') || 'texture',
    W = 96,
    H = 96;
const effects = await (await fetch('/vendor/custom-effects.json')).json();
m.settings.overrideSettings('rendering', 'customPipeline', true);
m.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
m.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const data of effects) Object.assign(new m.EffectAsset(), data).onLoaded();
};
m.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await m.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu', pixelRatioCap: 1 });
} finally {
    m.game.onPreProjectInitDelegate.remove(register);
}
const root = m.director.root,
    dev = root.device.nativeDevice;
if (!dev || !root.usesCustomPipeline) throw Error('native Custom/WebGPU unavailable');
const scene = new m.Scene('Deforming motion actual fixture'),
    node = new m.Node('Temporal camera');
scene.addChild(node);
node.setPosition(0, 0, 5);
node.lookAt(m.Vec3.ZERO);
const c = node.addComponent(m.Camera);
Object.assign(c, {
    projection: m.Camera.ProjectionType.ORTHO,
    orthoHeight: 1,
    near: 0.1,
    far: 20,
    visibility: m.Layers.Enum.DEFAULT,
    clearFlags: m.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new m.Color(0, 0, 0, 255),
});
const main = new m.RenderTexture();
main.reset({ width: W, height: H });
c.targetTexture = main;
c.usePostProcess = true;
const pp = node.addComponent(m.postProcess.PostProcess);
pp.global = true;
pp.shadingScale = 1;
c.postProcess = pp;
const taa = node.addComponent(m.postProcess.TAA);
taa.temporalUpscale = true;
taa.reconstructionFilter = 'lanczos2';
taa.sampleScale = 0;
taa.feedback = 0.9;
taa.autoRigidMotion = true;
const builder = m.rendering.getCustomPipeline('Custom'),
    oldRender = builder.renderCamera;
let draws = [],
    automaticTexture;
builder.renderCamera = function (cam, pipeline) {
    if (cam !== c.camera) return oldRender.call(this, cam, pipeline);
    const add = pipeline.addRenderPass,
        restore = [];
    pipeline.addRenderPass = function (w, h, layout, ...r) {
        const p = add.call(this, w, h, layout, ...r),
            aq = p.addQueue;
        p.addQueue = function (...args) {
            const q = aq.call(this, ...args),
                quad = q.addCameraQuad;
            restore.push(() => (q.addCameraQuad = quad));
            q.addCameraQuad = function (cam, mat, ...rest) {
                if (p.name?.startsWith('CameraTAAUResolve')) {
                    const v = mat.getProperty('airTemporalOptions'),
                        f = mat.getProperty('taaParams1');
                    if (v.z === 2) automaticTexture = mat.getProperty('airObjectMotionTex');
                    draws.push({
                        pass: p.name,
                        mode: v.z,
                        feedback: f.z,
                        motionBound: !!mat.getProperty('airObjectMotionTex'),
                    });
                }
                return quad.call(this, cam, mat, ...rest);
            };
            return q;
        };
        restore.push(() => (p.addQueue = aq));
        return p;
    };
    try {
        return oldRender.call(this, cam, pipeline);
    } finally {
        for (const undo of restore.reverse()) undo();
        pipeline.addRenderPass = add;
    }
};
app.run(scene);
const clock = m.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const capacity = m.pipeline.UBOSkinning.JOINT_UNIFORM_CAPACITY;
if (!Number.isInteger(capacity) || capacity < 1 || capacity > 256)
    throw Error('Unexpected actual engine UBO capacity: ' + capacity);
const gltfCount = Math.min(capacity + 1, 256);
const asset = await new m.GLTFLoader().parseAsync(makeGLB(gltfCount)),
    instance = asset.instantiate();
scene.addChild(instance.root);
const render = instance.root.getComponentsInChildren(m.MeshRenderer)[0];
if (!render) throw Error('Actual glTF renderer missing');
const movingIndex = gltfCount - 1;
const joint = render.skinningRoot.getChildByPath(render.skeleton.joints[movingIndex]);
if (!joint) throw Error('Actual weighted high-index joint not found');
let extension;
const rigInfo = {
    capacity,
    gltfCount,
    movingIndex,
    construction: capacity === 256 ? 'legal glTF256 + public Code First unweighted 257th joint' : 'legal glTF cap+1',
    nativeMaxUniformBinding: dev.limits.maxUniformBufferBindingSize,
    nativeMaxVertexAttributes: dev.limits.maxVertexAttributes,
    engineMaxUniformVectors: root.device.capabilities.maxVertexUniformVectors,
};
function pose(w) {
    joint.setPosition(0.45 * w, 0.25 * w, 0);
    joint.setRotationFromEuler(0, 0, 15 * w);
}
function extendRig() {
    const skeleton = render.skeleton;
    const extra = new m.Node('Unweighted_capacity_witness');
    render.skinningRoot.addChild(extra);
    extension = new m.Skeleton();
    extension.name = 'CodeFirst public extra unweighted joint';
    extension.joints = [...skeleton.joints, extra.name];
    extension.bindposes = [...skeleton.bindposes.map((b) => b.clone()), new m.Mat4()];
    render.skeleton = extension;
    rigInfo.actualJointCount = render.skeleton.joints.length;
}
const paletteShader = dev.createShaderModule({
    code: `
@group(0) @binding(0) var palette: texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> data: array<vec4f,6>;
@group(0) @binding(2) var<uniform> slots: vec4u;
@compute @workgroup_size(6) fn samplePalette(@builtin(global_invocation_id) id: vec3u) {
 if(id.x<6u) { let j=select(slots.x,slots.y,id.x>=3u);data[id.x]=textureLoad(palette,vec2i(i32(j),i32(id.x%3u)),0); }
}`,
});
const paletteLayout = dev.createBindGroupLayout({
    entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
    ],
});
const palettePipeline = dev.createComputePipeline({
    layout: dev.createPipelineLayout({ bindGroupLayouts: [paletteLayout] }),
    compute: { module: paletteShader, entryPoint: 'samplePalette' },
});
async function paletteEvidence() {
    const model = render.model,
        sub = model.subModels[0];
    const enabled = model.getMacroPatches(0).some((p) => p.name === 'CC_USE_REAL_TIME_JOINT_TEXTURE' && p.value);
    if (!enabled) return null;
    const actual = sub.descriptorSet.getTexture(m.pipeline.UNIFORM_REALTIME_JOINT_TEXTURE_BINDING);
    const tex = actual?.gpuTexture?.gpuTexture;
    if (!tex || tex.format !== 'rgba32float') throw Error('No actual native float realtime texture: ' + tex?.format);
    const map = render.mesh.struct.jointMaps?.[render.mesh.struct.primitives[0].jointMapIndex];
    const baseSlot = map ? map.indexOf(0) : 0,
        movingSlot = map ? map.indexOf(movingIndex) : movingIndex;
    if (baseSlot < 0 || movingSlot < 0 || movingSlot >= tex.width) throw Error('Invalid actual palette slot');
    const data = dev.createBuffer({ size: 96, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = dev.createBuffer({ size: 96, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const slots = dev.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    try {
        dev.queue.writeBuffer(slots, 0, new Uint32Array([baseSlot, movingSlot, 0, 0]));
        const bind = dev.createBindGroup({
            layout: paletteLayout,
            entries: [
                { binding: 0, resource: tex.createView() },
                { binding: 1, resource: { buffer: data } },
                { binding: 2, resource: { buffer: slots } },
            ],
        });
        const enc = dev.createCommandEncoder(),
            cp = enc.beginComputePass();
        cp.setPipeline(palettePipeline);
        cp.setBindGroup(0, bind);
        cp.dispatchWorkgroups(1);
        cp.end();
        enc.copyBufferToBuffer(data, 0, read, 0, 96);
        dev.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        return {
            format: tex.format,
            width: tex.width,
            height: tex.height,
            usage: tex.usage,
            baseSlot,
            movingSlot,
            rows: Array.from(new Float32Array(read.getMappedRange())),
        };
    } finally {
        data.destroy();
        read.destroy();
        slots.destroy();
    }
}
const ca = new m.gfx.ColorAttachment();
ca.format = m.gfx.Format.RGBA16F;
const da = new m.gfx.DepthStencilAttachment();
da.format = m.gfx.Format.DEPTH_STENCIL;
const motion = new m.RenderTexture();
motion.initialize({ width: W, height: H, passInfo: new m.gfx.RenderPassInfo([ca], da) });
const shader = dev.createShaderModule({
    code: `
struct Out{@builtin(position) position:vec4f,@location(0) previous:vec4f,@location(1) depth:f32};
@vertex fn vertex(@location(0) curr:vec4f,@location(1) prev:vec4f,@location(2) depth:f32)->Out{
 var a:Out;a.position=curr;a.previous=prev;a.depth=depth;return a;
}
@fragment fn frag(in:Out)->@location(0)vec4f{
 let prior=in.previous.xy/in.previous.w*vec2f(.5,-.5)+vec2f(.5);
 let now=in.position.xy/vec2f(96,96);
 return vec4f(prior-now,in.depth,1.);
}`,
});
const pipeline = dev.createRenderPipeline({
    layout: 'auto',
    vertex: {
        module: shader,
        entryPoint: 'vertex',
        buffers: [
            {
                arrayStride: 36,
                attributes: [
                    { shaderLocation: 0, format: 'float32x4', offset: 0 },
                    { shaderLocation: 1, format: 'float32x4', offset: 16 },
                    { shaderLocation: 2, format: 'float32', offset: 32 },
                ],
            },
        ],
    },
    fragment: { module: shader, entryPoint: 'frag', targets: [{ format: 'rgba16float' }] },
    primitive: { topology: 'triangle-list' },
});
const vb = dev.createBuffer({ size: 108, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
function clip(world, mat) {
    const v = new m.Vec4(world[0], world[1], world[2], 1);
    m.Vec4.transformMat4(v, v, mat);
    return [v.x, v.y, v.z, v.w];
}
function transformVertices(w, mat) {
    const data = analyticVertices(w);
    return [0, 1, 2].map((i) => clip(data.slice(i * 3, i * 3 + 3), mat));
}
function authored(previousWeight, currentWeight, priorVP, nowVP, priorView) {
    const a = transformVertices(currentWeight, nowVP),
        b = transformVertices(previousWeight, priorVP),
        xyz = analyticVertices(previousWeight),
        d = [0, 1, 2].map((i) => Math.abs(clip(xyz.slice(i * 3, i * 3 + 3), priorView)[2]));
    const data = new Float32Array(a.flatMap((v, i) => [...v, ...b[i], d[i]]));
    dev.queue.writeBuffer(vb, 0, data);
    const encoder = dev.createCommandEncoder(),
        pass = encoder.beginRenderPass({
            colorAttachments: [
                {
                    view: motion.getGFXTexture().gpuTexture.gpuTexture.createView(),
                    loadOp: 'clear',
                    storeOp: 'store',
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                },
            ],
        });
    pass.setPipeline(pipeline);
    pass.setVertexBuffer(0, vb);
    pass.draw(3);
    pass.end();
    dev.queue.submit([encoder.finish()]);
    return { currentClip: a, previousClip: b, previousDepth: d };
}
function half(h) {
    const s = h & 32768 ? -1 : 1,
        e = (h >> 10) & 31,
        v = h & 1023;
    return s * (e === 0 ? v * 2 ** -24 : e === 31 ? (v ? NaN : Infinity) : (1 + v / 1024) * 2 ** (e - 15));
}
async function read(rt, isHalf = false) {
    const bytesPP = isHalf ? 8 : 4,
        bpr = Math.ceil((W * bytesPP) / 256) * 256,
        buffer = dev.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const enc = dev.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: (rt.getGFXTexture?.() ?? rt).gpuTexture.gpuTexture },
            { buffer, bytesPerRow: bpr, rowsPerImage: H },
            [W, H, 1],
        );
        dev.queue.submit([enc.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const raw = new Uint8Array(buffer.getMappedRange()),
            out = isHalf ? new Float32Array(W * H * 4) : new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) {
            const row = raw.subarray(y * bpr, y * bpr + W * bytesPP);
            out.set(
                isHalf ? Array.from(new Uint16Array(row.buffer, row.byteOffset, row.byteLength / 2), half) : row,
                y * W * 4,
            );
        }
        return Array.from(out);
    } finally {
        buffer.destroy();
    }
}
const hash = async (bytes) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))), (b) =>
        b.toString(16).padStart(2, '0'),
    ).join('');
function png(raw) {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d'),
        im = ctx.createImageData(W, H);
    im.data.set(raw);
    ctx.putImageData(im, 0, 0);
    return cv.toDataURL('image/png');
}
function evidence(raw) {
    const mask = [];
    for (let i = 0; i < W * H; i++) mask.push(raw[i * 4 + 1] > 100 ? 1 : 0);
    return mask;
}
const rows = [],
    shots = {};
let masks = [];
async function step(label, w, geometry) {
    draws = [];
    automaticTexture = undefined;
    await clock.step();
    await dev.queue.onSubmittedWorkDone();
    const raw = await read(main),
        mask = evidence(raw);
    masks.push(mask);
    shots[label] = png(raw);
    const status = builder
        .getCameraPasses(c.camera)
        .find((p) => p.name === 'TAAPass')
        ?.getTemporalUpscaleStatus?.(c.camera);
    const n = render.node.worldMatrix;
    rows.push({
        label,
        w,
        rendererModel: render.model.constructor.name,
        modelPatches: render.model.getMacroPatches(0),
        hasMorph: !!render.mesh.struct.morph,
        skin: true,
        weight: null,
        joint: [joint.worldPosition.x, joint.worldPosition.y, joint.worldPosition.z],
        rotation: [joint.worldRotation.x, joint.worldRotation.y, joint.worldRotation.z, joint.worldRotation.w],
        palette: await paletteEvidence(),
        world: Array.from(m.Mat4.toArray([], n)),
        status,
        draws: JSON.parse(JSON.stringify(draws)),
        rawSha256: await hash(raw),
        maskCount: mask.reduce((a, b) => a + b, 0),
        ...(geometry ? { geometry, authored: await read(motion, true) } : {}),
        ...(automaticTexture ? { automatic: await read(automaticTexture, true) } : {}),
    });
    return rows.at(-1);
}
try {
    dev.pushErrorScope('validation');
    if (capacity === 256) {
        pose(1);
        await step('legal-gltf256-ubo-control', 1);
        extendRig();
        taa.resetHistory();
    } else rigInfo.actualJointCount = render.skeleton.joints.length;
    pose(0);
    await step('auto-rest', 0);
    const priorVP = c.camera.matViewProj.clone(),
        priorView = c.camera.matView.clone();
    pose(1);
    const actual = await step('auto-deformed', 1);
    actual.geometry = authored(0, 1, priorVP, c.camera.matViewProj, priorView);
    actual.authored = await read(motion, true);
    // A second deformation from a non-rest pose proves the actual previous
    // palette was captured; a fixed bind pose cannot produce this field.
    const reverseVP = c.camera.matViewProj.clone(),
        reverseView = c.camera.matView.clone();
    pose(0.25);
    const reverse = await step('auto-return', 0.25);
    reverse.geometry = authored(1, 0.25, reverseVP, c.camera.matViewProj, reverseView);
    reverse.authored = await read(motion, true);
    // The same visible deformed mesh is unsupported in auto mode. An independently
    // rasterized authored texture can be consumed; this is NOT an automatic fix.
    taa.motionVectorTexture = motion;
    taa.resetHistory();
    pose(0);
    authored(0, 0, priorVP, priorVP, priorView);
    await step('authored-rest', 0);
    const pv = c.camera.matViewProj.clone(),
        view = c.camera.matView.clone();
    pose(1);
    const geom = authored(0, 1, pv, pv, view);
    await step('authored-deformed', 1, geom);
    taa.motionVectorTexture = null;
    render.node.active = false;
    await step('hidden-control', 1);
    render.node.active = true;
    taa.resetHistory();
    await step('reset-first', 1);
    await step('reset-stable', 1);
    const e = await dev.popErrorScope();
    window.deformationResult = {
        kind,
        rigInfo,
        rows,
        masks,
        shots,
        validation: e?.message ?? null,
        positions,
        delta,
        dimensions: [W, H],
    };
} catch (e) {
    window.deformationError = String(e.stack || e);
    window.deformationResult = { kind, rows, masks, shots };
} finally {
    builder.renderCamera = oldRender;
    taa.motionVectorTexture = null;
    instance.dispose();
    extension?.destroy();
    asset.destroy();
    motion.destroy();
    vb.destroy();
    clock.end();
    await app.close();
}
window.deformationReady = true;
