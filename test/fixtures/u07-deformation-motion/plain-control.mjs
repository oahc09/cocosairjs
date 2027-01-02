import * as m from '/build/cocosair.module.js';
import { positions, delta, makeGLB, analyticVertices } from '/geometry.mjs';
const kind = new URL(location.href).searchParams.get('kind') || 'morph',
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
c.usePostProcess = false;
const shaderCodes = new WeakMap();
const shaderOriginal = dev.createShaderModule.bind(dev),
    pipelineOriginal = dev.createRenderPipeline.bind(dev);
const observed = [];
dev.createShaderModule = (descriptor) => {
    const shader = shaderOriginal(descriptor);
    shaderCodes.set(shader, descriptor.code);
    return shader;
};
dev.createRenderPipeline = (descriptor) => {
    const vertex = descriptor.vertex;
    const code = shaderCodes.get(vertex.module) || '';
    const entry = code.match(/@vertex\s+fn\s+[\s\S]*?\)\s*->/);
    const locations = Array.from(code.matchAll(/@location\s*\(\s*18\s*\)[^\n]{0,140}/g), (x) => x[0]);
    observed.push({
        label: descriptor.label ?? null,
        entryPoint: vertex.entryPoint,
        entryDeclaration: entry?.[0].slice(0, 2000) ?? null,
        location18Declarations: locations,
        buffers:
            vertex.buffers?.map((b) => ({
                stride: b.arrayStride,
                stepMode: b.stepMode,
                attributes: Array.from(b.attributes),
            })) ?? [],
    });
    return pipelineOriginal(descriptor);
};
app.run(scene);
const clock = m.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const asset = await new m.GLTFLoader().parseAsync(makeGLB(kind)),
    instance = asset.instantiate();
scene.addChild(instance.root);
const render = instance.root.getComponentsInChildren(m.MeshRenderer)[0];
const joint = kind === 'skin' ? instance.root.getChildByName('Base joint__1')?.getChildByName('Moving joint__2') : null;
if (kind === 'skin' && !joint) throw Error('Actual skin joint not found');
if (!render) throw Error('Actual glTF renderer missing');
function pose(w) {
    if (kind === 'morph') render.setWeight(w, 0, 0);
    else joint.setPosition(0.45 * w, 0.25 * w, 0);
}
async function read(rt, isHalf = false) {
    const bytesPP = isHalf ? 8 : 4,
        bpr = Math.ceil((W * bytesPP) / 256) * 256,
        buffer = dev.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const enc = dev.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: rt.getGFXTexture().gpuTexture.gpuTexture },
            { buffer, bytesPerRow: bpr, rowsPerImage: H },
            [W, H, 1],
        );
        dev.queue.submit([enc.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const raw = new Uint8Array(buffer.getMappedRange()),
            out = isHalf ? new Float32Array(W * H * 4) : new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) {
            const row = raw.subarray(y * bpr, y * bpr + W * bytesPP);
            out.set(row, y * W * 4);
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

try {
    dev.pushErrorScope('validation');
    for (const w of [0, 1]) {
        pose(w);
        await clock.step();
        await dev.queue.onSubmittedWorkDone();
        const raw = await read(main),
            mask = evidence(raw);
        masks.push(mask);
        shots['frame-' + w] = png(raw);
        rows.push({
            w,
            rendererModel: render.model.constructor.name,
            modelPatches: render.model.getMacroPatches(0),
            hasMorph: !!render.mesh.struct.morph,
            joint: joint ? [joint.worldPosition.x, joint.worldPosition.y, joint.worldPosition.z] : null,
            world: Array.from(m.Mat4.toArray([], render.node.worldMatrix)),
            shaderInputs: render.model.subModels.map((sub) =>
                sub.shaders.map((shader) => ({
                    name: shader.name,
                    attributes: shader.attributes.map((a) => ({
                        name: a.name,
                        location: a.location,
                        format: a.format,
                    })),
                })),
            ),
            rawSha256: await hash(raw),
            maskCount: mask.reduce((a, b) => a + b, 0),
        });
    }
    const e = await dev.popErrorScope();
    window.deformationResult = {
        kind,
        rows,
        masks,
        shots,
        validation: e?.message ?? null,
        observed,
        limit: dev.limits.maxVertexAttributes,
        temporalEnabled: false,
    };
} catch (e) {
    window.deformationError = String(e.stack || e);
    window.deformationResult = {
        kind,
        rows,
        masks,
        shots,
        observed,
        limit: dev.limits.maxVertexAttributes,
        temporalEnabled: false,
    };
} finally {
    dev.createShaderModule = shaderOriginal;
    dev.createRenderPipeline = pipelineOriginal;
    instance.dispose();
    asset.destroy();
    clock.end();
    await app.close();
}
window.deformationReady = true;
