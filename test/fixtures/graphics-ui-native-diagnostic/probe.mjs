import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    g = cc.gfx;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('plain UI diagnostics'),
    layer = cc.Layers.Enum.UI_2D;
const root = new cc.Node('root');
root.layer = layer;
root.addComponent(cc.RenderRoot2D);
scene.addChild(root);
const camNode = new cc.Node('camera');
scene.addChild(camNode);
camNode.setPosition(0, 0, 1000);
const cam = camNode.addComponent(cc.Camera);
cam.projection = cc.Camera.ProjectionType.ORTHO;
cam.orthoHeight = 64;
cam.near = 1;
cam.far = 2000;
cam.visibility = layer;
cam.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
cam.clearColor = new cc.Color(10, 20, 30, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 128, height: 128 });
cam.targetTexture = target;
function child(name, x) {
    const n = new cc.Node(name);
    n.layer = layer;
    n.addComponent(cc.UITransform).setContentSize(48, 48);
    n.setPosition(x, 0, 0);
    root.addChild(n);
    return n;
}
const n = child('graphics', -32),
    shape = n.addComponent(cc.Graphics);
shape.fillColor = new cc.Color(240, 32, 32, 255);
shape.fillRect(-24, -24, 48, 48);
shape.lineWidth = 6;
shape.strokeColor = new cc.Color(32, 32, 240, 255);
shape.moveTo(-24, 32);
shape.lineTo(24, 32);
shape.stroke();

const s = child('sprite', 32),
    sprite = s.addComponent(cc.Sprite);
sprite.sizeMode = cc.Sprite.SizeMode.CUSTOM;
const texCanvas = document.createElement('canvas');
texCanvas.width = 8;
texCanvas.height = 8;
const ctx = texCanvas.getContext('2d');
ctx.fillStyle = '#fff';
ctx.fillRect(0, 0, 8, 8);
const image = new cc.ImageAsset(texCanvas),
    texture = new cc.Texture2D();
texture.image = image;
const frame = new cc.SpriteFrame();
frame.texture = texture;
frame.packable = false;
sprite.spriteFrame = frame;
sprite.color = new cc.Color(32, 240, 32, 255);
let bound,
    draws = [];
const cmd = cc.director.root.pipeline.commandBuffers[0],
    bind = cmd.bindPipelineState,
    draw = cmd.draw;
cmd.bindPipelineState = function (p) {
    bound = p;
    return bind.apply(this, arguments);
};
cmd.draw = function (ia) {
    const res = draw.apply(this, arguments);
    const state = bound?.gpuPipelineState,
        desc = state?.pipelineState;
    draws.push({
        shader: bound?.shader?.name,
        count: ia?.indexCount,
        vertices: ia?.vertexCount,
        attributes: ia?.attributes?.map((a) => ({ name: a.name, format: a.format, stream: a.stream })),
        gfxattrs: bound?.shader?.attributes?.map((a) => ({ name: a.name, location: a.location, format: a.format })),
        nativeAttrs: desc?.vertex?.buffers?.map((b) => ({ stride: b.arrayStride, attrs: b.attributes })),
        nativeRaster: desc?.primitive,
        nativeDepth: desc?.depthStencil,
        psoValid: !!state?.nativePipeline,
    });
    return res;
};
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
try {
    dev.nativeDevice?.pushErrorScope('validation');
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    draws = [];
    await clock.step(1 / 60);
    let px;
    if (dev.gl) px = target.readPixels();
    else {
        const gpu = dev.nativeDevice,
            b = gpu.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        try {
            const e = gpu.createCommandEncoder();
            e.copyTextureToBuffer(
                { texture: target.getGFXTexture().gpuTexture.gpuTexture },
                { buffer: b, bytesPerRow: 512, rowsPerImage: 128 },
                { width: 128, height: 128, depthOrArrayLayers: 1 },
            );
            gpu.queue.submit([e.finish()]);
            await b.mapAsync(GPUMapMode.READ);
            px = new Uint8Array(b.getMappedRange()).slice();
        } finally {
            b.destroy();
        }
    }
    let red = 0,
        green = 0,
        blue = 0;
    for (let i = 0; i < px.length; i += 4) {
        red += px[i] > 100 && px[i] > px[i + 1] * 2;
        green += px[i + 1] > 100 && px[i + 1] > px[i] * 2 && px[i + 1] > px[i + 2] * 2;
        blue += px[i + 2] > 100 && px[i + 2] > px[i] * 2 && px[i + 2] > px[i + 1] * 2;
    }
    const validation = (await dev.nativeDevice?.popErrorScope())?.message || null;
    const batches = scene.renderScene.batches.map((b) => ({
        visFlags: b.visFlags,
        indexCount: b.inputAssembler?.indexCount,
        shaders: b.shaders.map((s) => s.name),
    }));
    const originalReceipt = {
        backend,
        rows: [{ status: 'PASS', red, green, blue, validation, draws, batches, clear: Array.from(px.slice(0, 4)) }],
    };
    if (backend === 'webgpu' && !new URL(location.href).searchParams.has('formal')) {
        const source = cc.EffectAsset.get('builtin-graphics'),
            effect = new cc.EffectAsset();
        effect.name = 'air-diagnostic-graphics-nondegenerate-derivative-only';
        effect.techniques = JSON.parse(JSON.stringify(source.techniques));
        effect.shaders = JSON.parse(JSON.stringify(source.shaders));
        effect.combinations = [];
        for (const shader of effect.shaders) {
            const old = shader.name;
            if (!shader.glsl4.frag.includes('float aa = fwidth(v_dist);')) throw Error('no original derivative');
            shader.glsl4.frag = shader.glsl4.frag.replace(
                'float aa = fwidth(v_dist);',
                'float aa = max(fwidth(v_dist), 1e-6);',
            );
            shader.name = old + '|diagnostic-derivative';
            shader.hash ^= 0x40000000;
            for (const t of effect.techniques)
                for (const pass of t.passes) if (pass.program === old) pass.program = shader.name;
        }
        effect.onLoaded();
        const mat = new cc.Material();
        mat.initialize({ effectName: effect.name });
        shape.customMaterial = mat;
        for (let i = 0; i < 3; i++) await clock.step(1 / 60);
        const gpu = dev.nativeDevice,
            b = gpu.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        let data;
        try {
            const e = gpu.createCommandEncoder();
            e.copyTextureToBuffer(
                { texture: target.getGFXTexture().gpuTexture.gpuTexture },
                { buffer: b, bytesPerRow: 512, rowsPerImage: 128 },
                { width: 128, height: 128, depthOrArrayLayers: 1 },
            );
            gpu.queue.submit([e.finish()]);
            await b.mapAsync(GPUMapMode.READ);
            data = new Uint8Array(b.getMappedRange()).slice();
        } finally {
            b.destroy();
        }
        let repairedRed = 0,
            retainedGreen = 0,
            retainedBlue = 0,
            strokeChanged = 0;
        for (let i = 0; i < data.length; i += 4) {
            repairedRed += data[i] > 100 && data[i] > data[i + 1] * 2;
            retainedGreen += data[i + 1] > 100 && data[i + 1] > data[i] * 2 && data[i + 1] > data[i + 2] * 2;
            retainedBlue += data[i + 2] > 100 && data[i + 2] > data[i] * 2 && data[i + 2] > data[i + 1] * 2;
            // Any blue stroke contribution (including antialiased edges) must be unchanged.
            if (px[i + 2] > px[i] + 3 || data[i + 2] > data[i] + 3) {
                const yy = Math.floor(i / 4 / 128);
                // Exclude unchanged navy clear outside the stroke band: native top-down y≈32.
                if (yy >= 26 && yy < 39) for (let j = 0; j < 4; j++) strokeChanged += px[i + j] !== data[i + j];
            }
        }
        originalReceipt.rows[0].ablation = { repairedRed, retainedGreen, retainedBlue, strokeChanged };
    }
    window.ktxReceipt = originalReceipt;
} catch (e) {
    window.ktxError = e.stack || String(e);
} finally {
    cmd.bindPipelineState = bind;
    cmd.draw = draw;
    clock.end();
    await app.close();
}
