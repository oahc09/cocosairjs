import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('Live DynamicMesh layout');
const cameraNode = new cc.Node('camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.near = 0.1;
camera.far = 10;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(10, 20, 30, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 64, height: 64 });
camera.targetTexture = target;
const options = { maxSubMeshes: 1, maxSubMeshVertices: 3, maxSubMeshIndices: 3 };
function geometry(x, extra = true) {
    return {
        positions: new Float32Array([x - 0.25, -0.6, 0, x + 0.25, -0.6, 0, x, 0.6, 0]),
        ...(extra
            ? { normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]) }
            : {}),
        indices16: new Uint16Array([0, 1, 2]),
        minPos: new cc.Vec3(x - 0.25, -0.6, 0),
        maxPos: new cc.Vec3(x + 0.25, 0.6, 0),
    };
}
const mat = new cc.Material();
mat.initialize({ effectName: 'builtin-unlit' });
mat.setProperty('mainColor', new cc.Color(245, 80, 40, 255));
const mesh = cc.utils.MeshUtils.createDynamicMesh(0, geometry(-0.55), undefined, options);
const node = new cc.Node('triangle');
scene.addChild(node);
const renderer = node.addComponent(cc.MeshRenderer);
renderer.mesh = mesh;
renderer.setMaterial(mat, 0);
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
const rows = [];
async function image() {
    let data, error;
    if (dev.gl) {
        data = target.readPixels();
        error = dev.gl.getError();
    } else {
        const gpu = dev.nativeDevice,
            read = gpu.createBuffer({ size: 64 * 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        try {
            const enc = gpu.createCommandEncoder();
            enc.copyTextureToBuffer(
                { texture: target.getGFXTexture().gpuTexture.gpuTexture },
                { buffer: read, bytesPerRow: 256, rowsPerImage: 64 },
                { width: 64, height: 64, depthOrArrayLayers: 1 },
            );
            gpu.queue.submit([enc.finish()]);
            await read.mapAsync(GPUMapMode.READ);
            data = new Uint8Array(read.getMappedRange()).slice();
        } finally {
            read.destroy();
        }
    }
    let count = 0,
        sum = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 90 && data[i] > data[i + 1] * 1.3) {
            count++;
            sum += (i / 4) % 64;
        }
    }
    return { count, center: count ? sum / count : null, error };
}
function active() {
    const sub = renderer.model.subModels[0];
    return { submesh: sub.subMesh, ia: sub.inputAssembler };
}
async function check(name, fn, wantedCenter, attrs, rebuild) {
    const before = active();
    let status, detail, measure, after;
    try {
        dev.nativeDevice?.pushErrorScope('validation');
        fn();
        after = active();
        await clock.step(1 / 60);
        await clock.step(1 / 60);
        measure = await image();
        const names = after.ia.attributes.map((v) => v.name);
        const same = after.submesh === mesh.renderingSubMeshes[0];
        const iaChanged = after.ia !== before.ia;
        const correct =
            measure.count > 100 &&
            Math.abs(measure.center - wantedCenter) < 3 &&
            same &&
            names.length === attrs &&
            !measure.error &&
            !!rebuild === iaChanged;
        const row = {
            name,
            status: correct ? 'PASS' : 'FAIL',
            ...measure,
            attributes: names,
            meshIdentity: same,
            iaChanged,
        };
        const validation = await dev.nativeDevice?.popErrorScope();
        if (validation) {
            row.status = 'FAIL';
            row.detail = validation.message;
        }
        rows.push(row);
    } catch (e) {
        try {
            await dev.nativeDevice?.popErrorScope();
        } catch {}
        rows.push({ name, status: 'FAIL', detail: String(e.message || e) });
    }
}
try {
    await check('initial normal plus UV mesh', () => {}, 14, 3, false);
    await check(
        'same layout updates positions without replacing IA',
        () => {
            mesh.updateSubMesh(0, {
                positions: geometry(-0.2).positions,
                minPos: new cc.Vec3(-0.45, -0.6, 0),
                maxPos: new cc.Vec3(0.05, 0.6, 0),
            });
        },
        25,
        3,
        false,
    );
    await check(
        'remove normal and UV on live shared mesh',
        () => {
            cc.utils.MeshUtils.createDynamicMesh(0, geometry(0.55, false), mesh, options);
        },
        49,
        1,
        true,
    );
    await check(
        'restore normal and UV without changing Mesh identity',
        () => {
            cc.utils.MeshUtils.createDynamicMesh(0, geometry(-0.55, true), mesh, options);
        },
        14,
        3,
        true,
    );
    window.ktxReceipt = { backend, rows };
} catch (e) {
    window.ktxError = e.stack || String(e);
    window.ktxReceipt = { backend, rows, failed: true };
} finally {
    try {
        clock.end();
    } catch {}
    target.destroy();
    mat.destroy();
    mesh.destroy();
    await app.close();
}
