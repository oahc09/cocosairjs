import * as cc from '/build/cocosair.module.js';
import { field } from './metaballs.mjs';
const backend = new URL(location.href).searchParams.get('backend');
const canvas = document.querySelector('canvas'),
    app = await cc.createAirApp({ canvas, renderer: backend, pixelRatioCap: 1 });
const scene = new cc.Scene('EX07 dynamic metaballs and bounded liquid surface');
const cameraNode = new cc.Node('camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0.3, 4);
cameraNode.lookAt(new cc.Vec3(0, -0.1, 0));
const camera = cameraNode.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.ORTHO,
    orthoHeight: 1.25,
    near: 0.1,
    far: 20,
    visibility: cc.Layers.Enum.DEFAULT,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(12, 18, 28, 255),
});
const lightNode = new cc.Node('key');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(-35, -30, 0);
lightNode.addComponent(cc.DirectionalLight).illuminance = 65000;
const meshNode = new cc.Node('native dynamic surface');
scene.addChild(meshNode);
const renderer = meshNode.addComponent(cc.MeshRenderer);
const mat = new cc.Material();
mat.initialize({ effectName: 'builtin-standard', states: { rasterizerState: { cullMode: cc.gfx.CullMode.NONE } } });
mat.setProperty('mainColor', new cc.Color(48, 180, 212, 255));
mat.setProperty('roughness', 0.28);
mat.setProperty('metallic', 0.1);
renderer.setSharedMaterial(mat, 0);
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
const dev = cc.director.root.device;
let handle = null,
    uploadCalls = [];
const hooked = new WeakSet();
function instrumentation(mesh) {
    if (!mesh) return;
    const sub = mesh.renderingSubMeshes[0];
    for (const [i, b] of [...sub.vertexBuffers, sub.indexBuffer].entries()) {
        if (hooked.has(b)) continue;
        hooked.add(b);
        const original = b.update;
        b.update = function (data, size, offset = 0) {
            uploadCalls.push({ stream: i, bytes: size ?? data.byteLength, offset });
            return original.call(this, data, size, offset);
        };
    }
}
async function complete() {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    if (backend === 'webgpu') await dev.nativeDevice.queue.onSubmittedWorkDone();
    else dev.gl.finish();
}
window.surface = {
    async init(n, mode) {
        handle?.dispose();
        handle = new cc.AirMarchingMesh(renderer, { resolution: n, mode });
        await complete();
        return { resolution: handle.resolution, bufferBytes: dev.memoryStatus.bufferSize };
    },
    resize(n, mode = 'indexed') {
        handle.resize({ resolution: n, mode });
    },
    async render(phase, kind = 'metaballs') {
        const old = renderer.mesh;
        dev.nativeDevice?.pushErrorScope('validation');
        uploadCalls = [];
        instrumentation(old);
        const start = performance.now();
        const result = handle.update(field(handle.resolution, phase, kind), 0),
            updateMs = performance.now() - start;
        instrumentation(renderer.mesh);
        await complete();
        const s = renderer.mesh.renderingSubMeshes[0],
            error = (await dev.nativeDevice?.popErrorScope())?.message ?? null;
        return {
            updateMs,
            frameMs: performance.now() - start,
            rebuilt: result.rebuilt,
            stride: result.indexStride,
            nativeStride: s.indexBuffer.stride,
            drawIndices: s.drawInfo.indexCount,
            drawVertices: s.drawInfo.vertexCount,
            vertices: result.geometry.vertices,
            triangles: result.geometry.triangles,
            upload: result.upload,
            actualCalls: uploadCalls,
            allocation: result.allocationBytes,
            bufferBytes: dev.memoryStatus.bufferSize,
            oldRetired: result.rebuilt && old ? old !== renderer.mesh : null,
            validation: error,
            glError: dev.gl?.getError() ?? 0,
        };
    },
    async benchmark(n, mode, count = 8) {
        handle?.dispose();
        handle = new cc.AirMarchingMesh(renderer, { resolution: n, mode });
        const fields = [field(n, 0), field(n, 0.12), field(n, 0.24)];
        const frame = async () => {
            await clock.step(1 / 60);
            if (backend === 'webgpu') await dev.nativeDevice.queue.onSubmittedWorkDone();
            else dev.gl.finish();
        };
        for (let i = 0; i < 4; i++) {
            handle.update(fields[i % 3], 0);
            await frame();
        }
        const samples = [];
        for (let i = 0; i < count; i++) {
            const start = performance.now(),
                result = handle.update(fields[(i + 1) % 3], 0),
                update = performance.now() - start;
            await frame();
            samples.push({ updateMs: update, completedFrameMs: performance.now() - start, upload: result.upload });
        }
        return {
            scope: 'same precomputed fields, one native frame and completion; CPU wall time includes frame scheduling/software driver, not physical GPU time',
            n,
            mode,
            samples,
        };
    },
    async close() {
        const before = dev.memoryStatus.bufferSize;
        handle?.dispose();
        await complete();
        const after = dev.memoryStatus.bufferSize,
            unbound = renderer.mesh === null;
        clock.end();
        await app.close();
        return { before, after, unbound };
    },
};
await complete();
window.surfaceReady = { backend, renderer: dev.renderer ?? null, dimensions: [canvas.width, canvas.height] };
