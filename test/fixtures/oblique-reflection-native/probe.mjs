import * as cc from '/build/cocosair.module.js';

const W = 160,
    H = 160,
    L = 1 << 3,
    Y = 1,
    backend = new URL(location.href).searchParams.get('renderer') || 'webgpu';
const definitions = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of definitions) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: backend, pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
const gpu = cc.director.root.device.nativeDevice,
    scene = new cc.Scene('Actual oblique mirror near-plane oracle'),
    cameraNode = new cc.Node('capture');
scene.addChild(cameraNode);
const camera = cameraNode.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.PERSPECTIVE,
    fov: 90,
    near: 0.1,
    far: 25,
    visibility: L,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(0, 0, 0, 255),
});
const target = new cc.RenderTexture();
target.initialize({ width: W, height: H });
camera.targetTexture = target;
const meshes = [],
    materials = [];
function rect(name, x0, x1, y0, y1, color) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.layer = L;
    const material = new cc.Material();
    material.initialize({ effectName: 'builtin-unlit' });
    material.setProperty('mainColor', new cc.Color(...color, 255));
    materials.push(material);
    const m = cc.utils.createMesh(
        { positions: [x0, y0, 0, x1, y0, 0, x0, y1, 0, x1, y1, 0], indices: [0, 1, 2, 2, 1, 3] },
        undefined,
        { calculateBounds: true },
    );
    meshes.push(m);
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = m;
    r.setSharedMaterial(material, 0);
    return n;
}
const above = rect('Unchanged red above plane', -2.9, -1.5, 2, 3.5, [242, 10, 12]),
    below = rect('Blue below plane', 1.1, 2.5, -0.7, 0.6, [10, 16, 240]),
    cross = rect('Green crossing plane', -0.55, 0.55, -0.3, 2.3, [10, 241, 12]),
    clipped = rect('Independent exact CPU-clipped geometry', -0.55, 0.55, Y, 2.3, [10, 241, 12]);
clipped.active = false;
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
const errors = [];
gpu?.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
async function read() {
    if (!gpu) return target.readPixels();
    const bpr = Math.ceil((W * 4) / 256) * 256,
        b = gpu.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const enc = gpu.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: target.getGFXTexture().getTextureHandle() },
            { buffer: b, bytesPerRow: bpr, rowsPerImage: H },
            { width: W, height: H, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([enc.finish()]);
        await b.mapAsync(GPUMapMode.READ);
        const bytes = new Uint8Array(b.getMappedRange()),
            out = new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) out.set(bytes.subarray(y * bpr, y * bpr + W * 4), y * W * 4);
        return out;
    } finally {
        b.destroy();
    }
}
function counts(a) {
    const c = [0, 0, 0];
    for (let i = 0; i < a.length; i += 4)
        for (let k = 0; k < 3; k++)
            if (a[i + k] > 90 && a[i + k] > a[i + ((k + 1) % 3)] * 2 && a[i + k] > a[i + ((k + 2) % 3)] * 2) c[k]++;
    return c;
}
function diff(a, b) {
    let changed = 0,
        mae = 0;
    for (let i = 0; i < a.length; i += 4) {
        let d = 0;
        for (let c = 0; c < 3; c++) d += Math.abs(a[i + c] - b[i + c]);
        if (d > 0) changed++;
        mae += d;
    }
    return { changed, mae: mae / (W * H * 3) };
}
function png(p) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d'),
        im = ctx.createImageData(W, H);
    im.data.set(p);
    ctx.putImageData(im, 0, 0);
    return c.toDataURL().split(',')[1];
}
const rows = [],
    captures = {};
try {
    for (const view of [
        { eye: [0, -2, 6], look: [0, -2, 0] },
        { eye: [0.4, -2, 6], look: [-0.1, 0.6, 0] },
    ]) {
        cameraNode.setPosition(...view.eye);
        cameraNode.lookAt(new cc.Vec3(...view.look));
        const cam = camera.camera,
            ordinary = () => {
                cam._isProjDirty = true;
                cam.update(true);
            };
        below.active = true;
        cross.active = true;
        clipped.active = false;
        ordinary();
        await clock.step();
        await clock.step();
        const plain = await read();
        // The independent oracle clips geometry in world space before rasterization.
        below.active = false;
        cross.active = false;
        clipped.active = true;
        ordinary();
        await clock.step();
        await clock.step();
        const reference = await read(),
            baseProj = cam.matProj.clone();
        below.active = true;
        cross.active = true;
        clipped.active = false;
        ordinary();
        const plane = new cc.Vec4(0, 1, 0, -Y).transformMat4(cam.matView.clone().invert().transpose());
        cam.calculateObliqueMat(plane);
        const first = cam.matProj.clone();
        // The same plane repeated must not compound the previous projection.
        cam.calculateObliqueMat(plane);
        const second = cam.matProj.clone();
        await clock.step();
        await clock.step();
        const actual = await read();
        const mkeys = Array.from({ length: 16 }, (_, i) => 'm' + String(i).padStart(2, '0'));
        const xy = mkeys.filter((_, i) => i % 4 !== 2).every((k) => baseProj[k] === second[k]);
        const repeat = mkeys.every((k) => first[k] === second[k]),
            stable = mkeys.every((k) => cam.matProj[k] === second[k]);
        const p = counts(plain),
            r = counts(reference),
            a = counts(actual),
            d = diff(actual, reference);
        rows.push({
            view,
            clipSpaceMinZ: cam.getClipSpaceMinz(),
            plain: p,
            reference: r,
            actual: a,
            diff: d,
            xy,
            repeat,
            stable,
            ok:
                p[0] > 100 &&
                p[1] > 100 &&
                p[2] > 100 &&
                r[2] === 0 &&
                a[2] === 0 &&
                a[0] === r[0] &&
                Math.abs(a[1] - r[1]) <= 18 &&
                d.changed <= 18 &&
                xy &&
                repeat &&
                stable,
        });
        for (const [name, image] of Object.entries({ plain, reference, actual }))
            captures[name + '-' + rows.length] = png(image);
    }
    window.receipt = { backend, rows, captures, errors, ok: rows.every((r) => r.ok) && !errors.length };
} catch (e) {
    window.failure = e.stack || String(e);
} finally {
    try {
        clock.end();
        for (const m of meshes) m.destroy();
        for (const m of materials) m.destroy();
        target.destroy();
        await app.close();
    } catch (e) {
        window.failure ??= String(e);
    }
    window.done = true;
}
