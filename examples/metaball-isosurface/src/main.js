import * as cc from 'cocosair';
import { makeField } from './field.js';
const $ = (id) => document.getElementById(id),
    canvas = $('GameCanvas');
const requested = new URLSearchParams(location.search).get('renderer') || 'webgl2';
if (!['webgl2', 'webgpu'].includes(requested)) throw Error('Choose renderer=webgl2 or webgpu.');
if (requested === 'webgpu' && !navigator.gpu) throw Error('Native WebGPU is unavailable. Select WebGL2 below.');
const app = await cc.createAirApp({
    canvas,
    renderer: requested,
    pixelRatioCap: 1,
    screenMode: 'container',
    container: '#stage',
});
window.__airApp = app;
const scene = new cc.Scene('Pelagic Forms');
const node = (name) => {
    const n = new cc.Node(name);
    scene.addChild(n);
    return n;
};
const eye = node('Surface camera');
eye.setPosition(0, 0.88, 3.8);
eye.lookAt(new cc.Vec3(0, -0.09, 0));
const camera = eye.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.ORTHO,
    orthoHeight: 0.92,
    near: 0.1,
    far: 20,
    visibility: cc.Layers.Enum.DEFAULT,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(13, 24, 36, 255),
});
const sun = node('Warm key');
sun.setRotationFromEuler(-38, -36, 0);
sun.addComponent(cc.DirectionalLight).illuminance = 68000;
const clay = new cc.Material();
clay.initialize({ effectName: 'builtin-standard', states: { rasterizerState: { cullMode: cc.gfx.CullMode.NONE } } });
clay.setProperty('mainColor', new cc.Color(47, 190, 179, 255));
clay.setProperty('roughness', 0.25);
clay.setProperty('metallic', 0.12);
const body = node('Ten-source native indexed surface'),
    renderer = body.addComponent(cc.MeshRenderer);
renderer.setSharedMaterial(clay, 0);
const pedestal = node('Graphite plinth'),
    pedestalMesh = cc.utils.createMesh(cc.primitives.cylinder(0.97, 1, 0.09, { radialSegments: 64 }));
pedestal.setPosition(0, -0.6, 0);
const floor = pedestal.addComponent(cc.MeshRenderer);
floor.mesh = pedestalMesh;
const stone = new cc.Material();
stone.initialize({ effectName: 'builtin-standard' });
stone.setProperty('mainColor', new cc.Color(86, 112, 126, 255));
stone.setProperty('roughness', 0.82);
floor.setSharedMaterial(stone, 0);
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
const dev = cc.director.root.device;
if ((requested === 'webgpu') !== !!dev.nativeDevice)
    throw Error('Requested backend did not initialize; no fallback is being reported as native.');
const handle = new cc.AirMarchingMesh(renderer, { resolution: 28, mode: 'indexed' });
let phase = 0,
    seed = 7,
    drag = [0, 0],
    closed = false,
    playing = false,
    timer,
    revision = 0,
    last,
    tail = Promise.resolve();
async function render() {
    if (closed) return;
    const kind = $('field').value,
        n = Number($('grid').value),
        scale = Number($('scale').value),
        iso = Number($('threshold').value);
    if (handle.resolution !== n) handle.resize({ resolution: n, mode: 'indexed' });
    body.setScale(scale, scale, scale);
    const res = handle.update(makeField(n, phase, seed, kind, drag), iso);
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    if (dev.nativeDevice) await dev.nativeDevice.queue.onSubmittedWorkDone();
    else dev.gl.finish();
    const sub = renderer.mesh.renderingSubMeshes[0];
    last = {
        revision: ++revision,
        backend: requested,
        seed,
        phase,
        kind,
        resolution: n,
        scale,
        iso,
        drag: [...drag],
        vertices: res.geometry.vertices,
        triangles: res.geometry.triangles,
        indices: sub.drawInfo.indexCount,
        stride: sub.indexBuffer.stride,
        uploads: res.upload,
        allocation: res.allocationBytes,
    };
    $('status').textContent =
        requested +
        ' · ' +
        n +
        '³ · ' +
        last.triangles.toLocaleString() +
        ' triangles · ' +
        last.indices.toLocaleString() +
        ' native indices · ' +
        res.upload.bytes.toLocaleString() +
        ' bytes submitted · seed ' +
        seed;
    return last;
}
function schedule() {
    return (tail = tail.then(render).catch((e) => {
        $('status').textContent = 'Unavailable: ' + e.message;
        throw e;
    }));
}
function stop() {
    playing = false;
    clearTimeout(timer);
    $('play').textContent = 'Play';
    $('play').setAttribute('aria-pressed', 'false');
}
async function spin() {
    if (!playing || closed) return;
    phase += 0.09;
    await schedule();
    if (playing && !closed) timer = setTimeout(spin, 50);
}
$('play').onclick = () => {
    if (playing) return stop();
    playing = true;
    $('play').textContent = 'Pause';
    $('play').setAttribute('aria-pressed', 'true');
    spin();
};
$('step').onclick = () => {
    stop();
    phase += 0.28;
    return schedule();
};
$('reset').onclick = () => {
    stop();
    phase = 0;
    seed = 7;
    drag = [0, 0];
    $('field').value = 'metaballs';
    $('grid').value = '28';
    $('scale').value = '1';
    $('threshold').value = '0';
    return schedule();
};
$('seed').onclick = () => {
    seed = (seed * 17 + 11) % 997;
    return schedule();
};
for (const id of ['field', 'grid', 'threshold', 'scale']) $(id).addEventListener('input', schedule);
let start = null,
    pendingDrag = 0;
canvas.addEventListener('pointerdown', (e) => {
    start = [e.clientX, e.clientY, ...drag];
    canvas.setPointerCapture(e.pointerId);
});
function move(e) {
    const r = canvas.getBoundingClientRect();
    drag = [
        Math.max(-0.65, Math.min(0.65, start[2] + ((e.clientX - start[0]) * 2) / r.height)),
        Math.max(-0.6, Math.min(0.6, start[3] - ((e.clientY - start[1]) * 2) / r.height)),
    ];
}
canvas.addEventListener('pointermove', (e) => {
    if (!start) return;
    move(e);
    if (!pendingDrag)
        pendingDrag = requestAnimationFrame(() => {
            pendingDrag = 0;
            schedule();
        });
});
canvas.addEventListener('pointerup', (e) => {
    if (!start) return;
    move(e);
    start = null;
    cancelAnimationFrame(pendingDrag);
    pendingDrag = 0;
    schedule();
});
canvas.addEventListener('pointercancel', () => {
    start = null;
});
await schedule();
let resizeTimer;
const observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (!closed) schedule();
    }, 80);
});
observer.observe($('stage'));
async function dispose() {
    if (closed) return;
    closed = true;
    stop();
    observer.disconnect();
    clearTimeout(resizeTimer);
    cancelAnimationFrame(pendingDrag);
    await tail;
    handle.dispose();
    const unbound = renderer.mesh === null;
    floor.mesh = null;
    pedestalMesh.destroy();
    clay.destroy();
    stone.destroy();
    clock.end();
    await app.close();
    return unbound;
}
window.__surfaceLab = { state: () => last, settled: () => tail, dispose };
window.addEventListener('pagehide', () => void dispose(), { once: true });
