import * as cc from 'cocosair';
const W = 160,
    H = 160,
    RED = 1 << 1,
    BELOW = 1 << 2,
    PLANE = 1 << 3;
const effects = await (
    await fetch(new URL('../../../vendor/builtin-source/generated/custom-effects.json', import.meta.url))
).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings(
    'rendering',
    'effectSettingsPath',
    new URL('../../../vendor/builtin-source/generated/custom-layout.bin', import.meta.url).href,
);
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of effects) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu', pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
const gpu = cc.director.root.device.nativeDevice,
    scene = new cc.Scene('Original planar mirror coordinate oracle'),
    targets = [],
    materials = [],
    meshes = [],
    rows = [],
    captures = {};
function camera(name, visibility, priority) {
    const n = new cc.Node(name);
    scene.addChild(n);
    const c = n.addComponent(cc.Camera);
    c.projection = cc.Camera.ProjectionType.PERSPECTIVE;
    c.fov = 90;
    c.near = 0.1;
    c.far = 20;
    c.visibility = visibility;
    c.priority = priority;
    c.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    c.clearColor = new cc.Color(0, 0, 0, 255);
    const rt = new cc.RenderTexture();
    rt.initialize({ width: W, height: H });
    targets.push(rt);
    c.targetTexture = rt;
    return { n, c, rt };
}
const mirror = camera('Actual mirror RT', RED, -2),
    direct = camera('Actual direct RT', RED | BELOW, -1),
    water = camera('Actual water composite RT', PLANE, 0);
function object(name, geometry, mat, layer, p, scale = [1, 1, 1]) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(...p);
    n.setScale(...scale);
    n.layer = layer;
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = cc.utils.createMesh(geometry, undefined, { calculateBounds: true });
    r.setSharedMaterial(mat, 0);
    meshes.push(r.mesh);
    return n;
}
function mkUnlit(color) {
    const m = new cc.Material();
    m.initialize({ effectName: 'builtin-unlit' });
    m.setProperty('mainColor', new cc.Color(...color, 255));
    materials.push(m);
    return m;
}
object('Red above-water finite marker', cc.primitives.box(), mkUnlit([240, 8, 12]), RED, [-1, 3, 0], [0.3, 0.3, 0.3]);
object(
    'Magenta below-water excluded control',
    cc.primitives.box(),
    mkUnlit([230, 0, 230]),
    BELOW,
    [1, 0, 0],
    [0.3, 0.3, 0.3],
);
const effect = Object.assign(
    new cc.EffectAsset(),
    await (await fetch(new URL('../water.effect.json', import.meta.url))).json(),
);
effect.onLoaded();
const mat = new cc.Material();
mat.initialize({ effectAsset: effect });
materials.push(mat);
mat.setProperty('wave', new cc.Vec4(0, 0, 0, 0));
mat.setProperty('impact', new cc.Vec4(0, 0, 0, 0));
mat.setProperty('optics', new cc.Vec4(0, 0, 0, 1));
mat.setProperty('reflectionMap', mirror.rt);
object(
    'Actual original water shader plane',
    { positions: [-8, 0, -8, -8, 0, 8, 8, 0, -8, 8, 0, 8], indices: [0, 1, 2, 2, 1, 3] },
    mat,
    PLANE,
    [0, 1, 0],
);
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
async function read(rt) {
    const t = rt.getGFXTexture().getTextureHandle(),
        size = W * H * 16,
        module = gpu.createShaderModule({
            code: '@group(0) @binding(0) var t:texture_2d<f32>; @group(0) @binding(1) var<storage,read_write> out:array<vec4f>; @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){let d=textureDimensions(t);if(any(id.xy>=d)){return;}out[id.y*d.x+id.x]=textureLoad(t,vec2i(id.xy),0);}',
        });
    const pipe = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } }),
        b = gpu.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
        r = gpu.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const g = gpu.createBindGroup({
            layout: pipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: t.createView() },
                { binding: 1, resource: { buffer: b } },
            ],
        });
        const e = gpu.createCommandEncoder(),
            p = e.beginComputePass();
        p.setPipeline(pipe);
        p.setBindGroup(0, g);
        p.dispatchWorkgroups(20, 20);
        p.end();
        e.copyBufferToBuffer(b, 0, r, 0, size);
        gpu.queue.submit([e.finish()]);
        await r.mapAsync(GPUMapMode.READ);
        return new Float32Array(r.getMappedRange()).slice();
    } finally {
        r.destroy();
        b.destroy();
    }
}
function centroid(data, baseline = null) {
    let nx = 0,
        x = 0,
        y = 0,
        magenta = 0,
        max = 0;
    for (let i = 0; i < W * H; i++) {
        const k = i * 4,
            r = data[k],
            g = data[k + 1],
            b = data[k + 2],
            w = baseline ? r - baseline[k] : r;
        if (r > 0.3 && b > 0.3 && g < 0.15) magenta++;
        if (baseline ? w > 0.009 : r > 0.3 && r > g * 2 && r > b * 2) {
            nx++;
            x += (i % W) + 0.5;
            y += Math.floor(i / W) + 0.5;
            max = Math.max(max, w);
        }
    }
    return { pixels: nx, center: nx ? [x / nx, y / nx] : null, magenta, max };
}
function png(data) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d'),
        im = ctx.createImageData(W, H);
    for (let i = 0; i < data.length; i++) im.data[i] = Math.max(0, Math.min(255, Math.round(data[i] * 255)));
    ctx.putImageData(im, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
}
try {
    gpu.pushErrorScope('validation');
    for (const x of [2, 3]) {
        direct.n.setPosition(x, 4, 6);
        direct.n.lookAt(new cc.Vec3(x, 4, 0));
        water.n.setPosition(x, 4, 6);
        water.n.lookAt(new cc.Vec3(x, 4, 0));
        mirror.n.setPosition(x, -2, 6);
        mirror.n.lookAt(new cc.Vec3(x, -2, 0));
        mirror.c.camera.update(true);
        direct.c.camera.update(true);
        mat.setProperty('reflectionVP', mirror.c.camera.matViewProj);
        mat.setProperty('refractionVP', direct.c.camera.matViewProj);
        mat.setProperty('eye', new cc.Vec4(x, 4, 6, 1));
        mat.setProperty('channels', new cc.Vec4(1, 0, 0, 0));
        await clock.step();
        await clock.step();
        const d = await read(direct.rt),
            m = await read(mirror.rt),
            on = await read(water.rt);
        mat.setProperty('channels', new cc.Vec4(0, 0, 0, 0));
        await clock.step();
        const off = await read(water.rt);
        const expectedX = 80 + (80 * (-1 - x)) / 6,
            expectedDirectY = 80 + 80 / 6,
            expectedMirrorY = 80 - (80 * 5) / 6,
            expectedVirtualY = 80 + (80 * 5) / 6;
        const directResult = centroid(d),
            mirrorResult = centroid(m),
            waterResult = centroid(on, off);
        const near = (row, a, b) => row.center && Math.abs(row.center[0] - a) < 2 && Math.abs(row.center[1] - b) < 2;
        rows.push({
            eyeX: x,
            expected: {
                direct: [expectedX, expectedDirectY],
                mirrorRT: [expectedX, expectedMirrorY],
                virtualMirrorOnWater: [expectedX, expectedVirtualY],
            },
            direct: directResult,
            mirror: mirrorResult,
            water: waterResult,
            ok: !!(
                near(directResult, expectedX, expectedDirectY) &&
                near(mirrorResult, expectedX, expectedMirrorY) &&
                near(waterResult, expectedX, expectedVirtualY) &&
                directResult.magenta > 0 &&
                mirrorResult.magenta === 0
            ),
        });
        captures['direct-' + x] = png(d);
        captures['mirror-' + x] = png(m);
        captures['water-' + x] = png(on);
        captures['water-no-reflection-' + x] = png(off);
    }
    const error = await gpu.popErrorScope();
    const ok = rows.every((r) => r.ok) && !error;
    window.oracleReceipt = {
        rows,
        captures,
        validation: error?.message ?? null,
        scope: 'native RT stays upright relative to mirror camera; projected final virtual mirror flips vertical coordinates, below control excluded by layer; no arbitrary oblique clipping claim',
        ok,
    };
} catch (e) {
    window.oracleError = e.stack || String(e);
} finally {
    try {
        clock.end();
        for (const m of materials) m.destroy();
        for (const m of meshes) m.destroy();
        for (const t of targets) t.destroy();
        effect.destroy();
        await app.close();
    } catch (e) {
        window.oracleError ??= String(e);
    }
    window.oracleDone = true;
}
