import * as cc from '/build/cocosair.module.js';
const args = new URL(location.href).searchParams,
    backend = args.get('renderer'),
    reverse = args.get('reverse') === '1',
    W = 64,
    H = 64;
const effects = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of effects) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: backend, pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
const dev = cc.director.root.device,
    gpu = dev.nativeDevice,
    gl = dev.gl,
    scene = new cc.Scene('Mixed native camera attachment formats'),
    cameras = [],
    targets = [];
const errors = [];
gpu?.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
const color = new cc.Color(65, 186, 100, 255);
const mat = new cc.Material();
mat.initialize({ effectName: 'builtin-unlit' });
mat.setProperty('mainColor', color);
const mesh = cc.utils.createMesh(cc.primitives.box(), undefined, { calculateBounds: true }),
    node = new cc.Node('One shared ordinary material and geometry');
scene.addChild(node);
node.setScale(1.5, 1.5, 1.5);
const mr = node.addComponent(cc.MeshRenderer);
mr.mesh = mesh;
mr.setSharedMaterial(mat, 0);
function camera(format, priority) {
    const n = new cc.Node('Target ' + format);
    scene.addChild(n);
    n.setPosition(0, 0, 4);
    n.lookAt(cc.Vec3.ZERO);
    const c = n.addComponent(cc.Camera);
    Object.assign(c, {
        projection: cc.Camera.ProjectionType.ORTHO,
        orthoHeight: 1.1,
        near: 0.1,
        far: 10,
        priority,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(0, 0, 0, 255),
    });
    const attachment = new cc.gfx.ColorAttachment();
    attachment.format = format;
    const ds = new cc.gfx.DepthStencilAttachment();
    ds.format = cc.gfx.Format.DEPTH_STENCIL;
    const rt = new cc.RenderTexture();
    rt.initialize({ width: W, height: H, passInfo: new cc.gfx.RenderPassInfo([attachment], ds) });
    c.targetTexture = rt;
    targets.push(rt);
    cameras.push(c);
    return rt;
}
const lo = camera(cc.gfx.Format.RGBA8, reverse ? 1 : -1),
    hi = camera(cc.gfx.Format.RGBA16F, reverse ? -1 : 1);
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
function half(v) {
    const e = (v >> 10) & 31,
        f = v & 1023;
    return (
        (v & 0x8000 ? -1 : 1) *
        (e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15))
    );
}
async function read(rt, hdr) {
    const tex = rt.getGFXTexture();
    if (gl) {
        const fbo = gl.createFramebuffer(),
            prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        try {
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.getTextureHandle(), 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                throw Error('incomplete actual native RT');
            const rgba = hdr ? new Float32Array(4) : new Uint8Array(4);
            gl.readPixels(32, 32, 1, 1, gl.RGBA, hdr ? gl.FLOAT : gl.UNSIGNED_BYTE, rgba);
            if (gl.getError()) throw Error('native GL read failed');
            return Array.from(rgba, (v) => (hdr ? v : v / 255));
        } finally {
            gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
            gl.deleteFramebuffer(fbo);
        }
    }
    const buf = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: tex.getTextureHandle(), origin: { x: 32, y: 32, z: 0 } },
            { buffer: buf, bytesPerRow: 256 },
            [1, 1],
        );
        gpu.queue.submit([e.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        return hdr
            ? Array.from(new Uint16Array(buf.getMappedRange(), 0, 4), half)
            : Array.from(new Uint8Array(buf.getMappedRange(), 0, 4), (v) => v / 255);
    } finally {
        buf.destroy();
    }
}
try {
    await clock.step();
    await clock.step();
    await gpu?.queue.onSubmittedWorkDone();
    const l = await read(lo, false),
        h = await read(hi, true);
    const hashes = cameras.map((c) => ({
        format: c.camera.window.framebuffer.colorTextures[0].format,
        hash: c.camera.window.framebuffer.renderPass.hash,
    }));
    const same = hashes[0].hash !== 0 && hashes[1].hash !== 0 && hashes[0].hash !== hashes[1].hash;
    window.receipt = {
        backend,
        reverse,
        errors,
        hashes,
        lo: l,
        hi: h,
        ok: same && errors.length === 0 && l[1] > 0.1 && h[1] > 0.1 && l.every((v, i) => Math.abs(v - h[i]) <= 0.015),
    };
} catch (e) {
    window.failure = e.stack || String(e);
} finally {
    try {
        clock.end();
        for (const rt of targets) rt.destroy();
        mesh.destroy();
        mat.destroy();
        await app.close();
    } catch (e) {
        window.failure ??= String(e);
    }
    window.done = true;
}
