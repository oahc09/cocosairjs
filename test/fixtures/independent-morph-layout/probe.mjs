import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    g = cc.gfx;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('Shared glTF geometry, independent morph weights');
const cameraNode = new cc.Node('camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(10, 20, 30, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 128, height: 128 });
camera.targetTexture = target;
function authoredGLTF() {
    const arrays = [
        new Float32Array([-0.18, -0.18, 0, 0.18, -0.18, 0, 0, 0.18, 0]),
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        new Float32Array([0.25, 0, 0, 0.25, 0, 0, 0.25, 0, 0]),
        new Float32Array([0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0]),
        new Float32Array([0, 0.2, 0, 0, 0.2, 0, 0, 0.2, 0]),
        new Uint16Array([0, 1, 2]),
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
        componentType: i === 5 ? 5123 : 5126,
        count: 3,
        type: i === 5 ? 'SCALAR' : 'VEC3',
    }));
    accessors[0].min = [-0.18, -0.18, 0];
    accessors[0].max = [0.18, 0.18, 0];
    accessors[2].min = [0.25, 0, 0];
    accessors[2].max = [0.25, 0, 0];
    accessors[3].min = [0, 0.25, 0];
    accessors[3].max = [0, 0.25, 0];
    return JSON.stringify({
        asset: { version: '2.0', generator: 'CocosAirJS authored morph test' },
        extensionsUsed: ['KHR_materials_unlit'],
        buffers: [
            {
                byteLength: bytes.length,
                uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes)),
            },
        ],
        bufferViews: views,
        accessors,
        materials: [
            { extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } },
        ],
        meshes: [
            {
                weights: [0, 0],
                primitives: [
                    {
                        attributes: { POSITION: 0, NORMAL: 1 },
                        indices: 5,
                        material: 0,
                        targets: [{ POSITION: 2 }, { POSITION: 3, NORMAL: 4 }],
                    },
                ],
            },
        ],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    });
}
const asset = await new cc.GLTFLoader().parseAsync(authoredGLTF());
const a = asset.instantiate(),
    b = asset.instantiate();
scene.addChild(a.root);
scene.addChild(b.root);
a.root.setPosition(-0.55, 0, 0);
b.root.setPosition(0.45, 0, 0);
const ra = a.root.getComponentInChildren(cc.MeshRenderer),
    rb = b.root.getComponentInChildren(cc.MeshRenderer);
ra.getMaterialInstance(0).setProperty('albedo', new cc.Vec4(1, 0, 0, 1));
rb.getMaterialInstance(0).setProperty('albedo', new cc.Vec4(0, 1, 0, 1));
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
const rows = [];
async function pixels() {
    if (dev.gl) return target.readPixels();
    const gpu = dev.nativeDevice,
        read = gpu.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: target.getGFXTexture().gpuTexture.gpuTexture },
            { buffer: read, bytesPerRow: 512, rowsPerImage: 128 },
            { width: 128, height: 128, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([e.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        return new Uint8Array(read.getMappedRange()).slice();
    } finally {
        read.destroy();
    }
}
async function measure() {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    const px = await pixels(),
        out = [];
    if (!window.firstMorphFrame) window.firstMorphFrame = Array.from(px);
    for (const color of [0, 1]) {
        let n = 0,
            x = 0,
            y = 0;
        for (let i = 0; i < px.length; i += 4)
            if (px[i + color] > 90 && px[i + color] > px[i + 1 - color] * 2 && px[i + color] > px[i + 2] * 2) {
                n++;
                x += (i / 4) % 128;
                y += Math.floor(i / 4 / 128);
            }
        out.push({ n, x: n ? x / n : null, y: n ? y / n : null });
    }
    return out;
}
const near = (a, b, t = 2) => Math.abs(a - b) <= t;
try {
    dev.nativeDevice?.pushErrorScope('validation');
    ra.setWeights([0, 0], 0);
    rb.setWeights([1, 0], 0);
    const base = await measure();
    rows.push({
        name: 'shared mesh, different per-instance glTF target weights',
        base,
        weights: [ra.getWeight(0, 0), rb.getWeight(0, 0)],
        status:
            ra.mesh === rb.mesh && base.every((c) => c.n > 100) && near(base[0].x, 28) && near(base[1].x, 108)
                ? 'PASS'
                : 'FAIL',
    });
    ra.setWeights([1, 0], 0);
    const moved = await measure();
    rows.push({
        name: 'only first instance x position changes',
        moved,
        status:
            near(moved[0].x - base[0].x, 16) && near(moved[1].x, base[1].x, 0.01) && near(moved[1].y, base[1].y, 0.01)
                ? 'PASS'
                : 'FAIL',
    });
    rb.setWeights([0, 1], 0);
    const second = await measure(),
        dy = dev.gl ? 16 : -16;
    rows.push({
        name: 'second target independently moves other consumer y and resets x',
        second,
        status:
            near(second[0].x, moved[0].x, 0.01) &&
            near(second[0].y, moved[0].y, 0.01) &&
            near(second[1].x - moved[1].x, -16) &&
            near(second[1].y - moved[1].y, dy)
                ? 'PASS'
                : 'FAIL',
    });
    a.dispose();
    const retained = await measure();
    rows.push({
        name: 'disposing one consumer preserves other morph and backing geometry',
        retained,
        status:
            retained[0].n === 0 &&
            retained[1].n > 100 &&
            retained[1].n === second[1].n &&
            near(retained[1].x, second[1].x, 0.01) &&
            near(retained[1].y, second[1].y, 0.01) &&
            rb.mesh.isValid
                ? 'PASS'
                : 'FAIL',
    });
    const validation = await dev.nativeDevice?.popErrorScope();
    if (validation) throw Error(validation.message);
    if (dev.gl?.getError()) throw Error('WebGL native error');
    window.ktxReceipt = { backend, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend, rows, failed: true };
} finally {
    clock.end();
    b.dispose();
    asset.destroy();
    target.destroy();
    await app.close();
}
