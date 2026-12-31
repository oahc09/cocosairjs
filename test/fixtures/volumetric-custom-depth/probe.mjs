import * as cc from '/build/cocosair.module.js';
const args = new URL(location.href).searchParams,
    mode = args.get('mode') || 'legacy',
    W = 96,
    H = 96;
let register;
if (mode !== 'legacy') {
    const effects = await (await fetch('/vendor/custom-effects.json')).json();
    cc.settings.overrideSettings('rendering', 'customPipeline', true);
    cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
    cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
    register = () => {
        for (const d of effects) Object.assign(new cc.EffectAsset(), d).onLoaded();
    };
    cc.game.onPreProjectInitDelegate.add(register);
}
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu', pixelRatioCap: 1 });
} finally {
    if (register) cc.game.onPreProjectInitDelegate.remove(register);
}
if (!!cc.director.root.usesCustomPipeline !== (mode !== 'legacy')) throw Error('actual requested pipeline unavailable');
const scene = new cc.Scene('Volume bridge: authored aligned opaque surface');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const n = new cc.Node('camera');
scene.addChild(n);
n.setPosition(0, 0, 3);
n.lookAt(cc.Vec3.ZERO);
const camera = n.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.near = 0.1;
camera.far = 10;
camera.visibility = cc.Layers.Enum.DEFAULT;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(10, 20, 30, 255);
const rt = new cc.RenderTexture();
rt.initialize({ width: W, height: H });
camera.targetTexture = rt;
if (mode === 'forward' || mode.startsWith('taau')) {
    camera.usePostProcess = true;
    const pp = n.addComponent(cc.postProcess.PostProcess);
    pp.global = false;
    pp.shadingScale = mode.startsWith('taau') ? 0.5 : 1;
    camera.postProcess = pp;
    if (mode.startsWith('taau')) {
        const taa = n.addComponent(cc.postProcess.TAA);
        taa.temporalUpscale = true;
        taa.sampleScale = mode === 'taau-jitter' ? 1 : 0;
    }
}
const quad = new cc.Node('opaque owned quad');
scene.addChild(quad);
quad.layer = cc.Layers.Enum.DEFAULT;
const renderer = quad.addComponent(cc.MeshRenderer);
const mesh = cc.utils.createMesh({
    positions: [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
});
renderer.mesh = mesh;
const mat = new cc.Material();
mat.initialize({ effectName: 'builtin-unlit' });
mat.setProperty('mainColor', new cc.Color(20, 240, 30, 255));
renderer.setMaterial(mat, 0);
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const gpu = cc.director.root.device.nativeDevice;
async function sample(source) {
    const module = gpu.createShaderModule({
        code: `@group(0) @binding(0) var c: texture_2d<f32>; @group(0) @binding(1) var d: texture_depth_2d; @group(0) @binding(2) var<storage, read_write> out: array<vec4f, 4>; @compute @workgroup_size(1) fn main(){let cs=textureDimensions(c);let ds=textureDimensions(d);out[0]=textureLoad(c,vec2i(cs/2u),0);out[1]=textureLoad(c,vec2i(0),0);out[2]=vec4f(textureLoad(d,vec2i(ds/2u),0),textureLoad(d,vec2i(0),0),f32(ds.x),f32(ds.y));out[3]=vec4f(f32(cs.x),f32(cs.y),0,0);}`,
    });
    const pipeline = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } }),
        buf = gpu.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
        read = gpu.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const group = gpu.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: source.sceneColor.createView() },
                { binding: 1, resource: source.sceneDepth.createView({ aspect: 'depth-only' }) },
                { binding: 2, resource: { buffer: buf } },
            ],
        });
        const e = gpu.createCommandEncoder(),
            pass = e.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(1);
        pass.end();
        e.copyBufferToBuffer(buf, 0, read, 0, 64);
        gpu.queue.submit([e.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        return Array.from(new Float32Array(read.getMappedRange()));
    } finally {
        buf.destroy();
        read.destroy();
    }
}
async function png(texture) {
    const width = texture.width,
        height = texture.height,
        size = width * height * 16;
    const module = gpu.createShaderModule({
        code: `@group(0) @binding(0) var img:texture_2d<f32>; @group(0) @binding(1) var<storage,read_write> out:array<vec4f>; @compute @workgroup_size(8,8) fn read(@builtin(global_invocation_id) id:vec3u){let dims=textureDimensions(img);if(any(id.xy>=dims)){return;}out[id.y*dims.x+id.x]=textureLoad(img,vec2i(id.xy),0);}`,
    });
    const pipe = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'read' } }),
        buf = gpu.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
        read = gpu.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const group = gpu.createBindGroup({
            layout: pipe.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: texture.createView() },
                { binding: 1, resource: { buffer: buf } },
            ],
        });
        const e = gpu.createCommandEncoder(),
            pass = e.beginComputePass();
        pass.setPipeline(pipe);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        pass.end();
        e.copyBufferToBuffer(buf, 0, read, 0, size);
        gpu.queue.submit([e.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const data = new Float32Array(read.getMappedRange()),
            canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d'),
            img = ctx.createImageData(width, height);
        const srgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
        for (let i = 0; i < data.length; i += 4) {
            for (let c = 0; c < 3; c++) img.data[i + c] = 255 * Math.max(0, Math.min(1, srgb(data[i + c])));
            img.data[i + 3] = 255 * Math.max(0, Math.min(1, data[i + 3]));
        }
        ctx.putImageData(img, 0, 0);
        return canvas.toDataURL('image/png').split(',')[1];
    } finally {
        buf.destroy();
        read.destroy();
    }
}
const captures = {};
let field, output;
try {
    gpu.pushErrorScope('validation');
    const rejected = () => {
        try {
            cc.getAirVolumetricOpaqueAttachments(camera);
            return false;
        } catch (e) {
            return e.code === 'AIR_E_VOLUME_CAMERA';
        }
    };
    const beforeFrame = mode === 'legacy' ? null : rejected();
    await clock.step();
    let observed = null,
        bridgeError = null,
        composite = null,
        lifecycle = null,
        offsets = null;
    try {
        const source = cc.getAirVolumetricOpaqueAttachments(camera);
        const offsetOracle = (capture) => {
            const matrix = camera.camera.matViewProj;
            const projected = [(matrix.m12 / matrix.m15) * 0.5, (-matrix.m13 / matrix.m15) * 0.5];
            const actual = capture.sceneDepthRasterUVOffset ?? [0, 0];
            return {
                projected,
                actual,
                error: Math.max(Math.abs(actual[0] - projected[0]), Math.abs(actual[1] - projected[1])),
            };
        };
        offsets = [offsetOracle(source)];
        observed = await sample(source);
        output = gpu.createTexture({
            size: [W, H],
            format: 'rgba16float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        field = await cc.createAirVolumetricParticleField(app, {
            count: 1,
            width: W,
            height: H,
            resolutionScale: 0.5,
            sliceSize: 8,
            slices: 4,
            outputFormat: 'rgba16float',
            seed: 1,
        });
        const draw = {
            ...source,
            output,
            bounds: { min: [-1, -1, -0.5], max: [1, 1, 0.5] },
            density: 0,
            emission: 0,
            uniformDensity: Math.log(2) / 0.5,
            uniformEmission: 0,
            albedo: [0, 0, 0],
            lightColor: [0, 0, 0],
            ambient: 0,
            shadowSteps: 0,
            raySteps: 31,
        };
        field.draw(draw);
        const out = await sample({ ...source, sceneColor: output });
        captures[mode + '-opaque'] = await png(source.sceneColor);
        captures[mode + '-volume'] = await png(output);
        const invalid = (d) => {
            try {
                field.draw(d);
                return false;
            } catch (e) {
                return e.code === 'AIR_E_VOLUME_TARGET';
            }
        };
        const ordinarySizeRejected = mode.startsWith('taau')
            ? invalid({ ...draw, sceneDepthRasterUVOffset: undefined })
            : true;
        composite = {
            output: out,
            centerTransmission: out[1] / observed[1],
            expected: 0.5,
            ordinarySizeRejected,
            invalidOffsetRejected: invalid({ ...draw, sceneDepthRasterUVOffset: [NaN, 0] }),
        };
        if (mode === 'taau-jitter') {
            await clock.step();
            const second = cc.getAirVolumetricOpaqueAttachments(camera);
            offsets.push(offsetOracle(second));
            field.draw({ ...draw, ...second });
            const a = await sample(second),
                b = await sample({ ...second, sceneColor: output });
            composite.secondTransmission = b[1] / a[1];
        }
        if (mode !== 'legacy') {
            // Two views sharing one window are intentionally not given a false exclusive-depth receipt.
            const other = new cc.Node('peer');
            scene.addChild(other);
            other.setPosition(0, 0, 4);
            other.lookAt(cc.Vec3.ZERO);
            const peer = other.addComponent(cc.Camera);
            peer.projection = cc.Camera.ProjectionType.ORTHO;
            peer.orthoHeight = 1;
            peer.near = 0.1;
            peer.far = 10;
            peer.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
            peer.visibility = cc.Layers.Enum.DEFAULT;
            peer.targetTexture = rt;
            peer.priority = camera.priority + 1;
            await clock.step();
            const sharedRejected = rejected();
            peer.enabled = false;
            await clock.step();
            const recovered = await sample(cc.getAirVolumetricOpaqueAttachments(camera));
            camera.enabled = false;
            const disabledRejected = rejected();
            camera.enabled = true;
            await clock.step();
            const afterEnable = await sample(cc.getAirVolumetricOpaqueAttachments(camera));
            lifecycle = {
                beforeFrame,
                sharedRejected,
                disabledRejected,
                recoveredDepth: recovered[8],
                afterEnableDepth: afterEnable[8],
            };
        }
    } catch (e) {
        bridgeError = { code: e.code, message: String(e.message) };
    }
    const validation = await gpu.popErrorScope();
    const expected = (3 - 0.1) / (10 - 0.1);
    const layout = mode.startsWith('taau') ? 48 : 96;
    const ok =
        !bridgeError &&
        observed &&
        Math.abs(observed[8] - expected) < 0.001 &&
        observed[9] > 0.999 &&
        observed[1] > 0.5 &&
        observed[10] === layout &&
        observed[11] === layout &&
        composite &&
        Math.abs(composite.centerTransmission - 0.5) < 0.004 &&
        composite.ordinarySizeRejected &&
        composite.invalidOffsetRejected &&
        offsets.every((row) => row.error < 1e-6) &&
        (mode !== 'taau-jitter' ||
            (offsets.length === 2 &&
                offsets.every(
                    (row) => Math.abs(row.actual[0]) > 0 && Math.abs(composite.secondTransmission - 0.5) < 0.004,
                ) &&
                offsets[0].actual[0] * offsets[1].actual[0] < 0)) &&
        (mode === 'legacy' ||
            (lifecycle &&
                lifecycle.beforeFrame &&
                lifecycle.sharedRejected &&
                lifecycle.disabledRejected &&
                Math.abs(lifecycle.recoveredDepth - expected) < 0.001 &&
                Math.abs(lifecycle.afterEnableDepth - expected) < 0.001));
    window.volumeReceipt = {
        mode,
        expected,
        observed,
        bridgeError,
        composite,
        lifecycle,
        offsets,
        captures,
        validation: validation?.message ?? null,
        status: ok ? 'PASS' : 'FAIL',
    };
} catch (e) {
    window.volumeError = e.stack || String(e);
} finally {
    try {
        field?.dispose();
        output?.destroy();
        clock.end();
        rt.destroy();
        mesh.destroy();
        mat.destroy();
        await app.close();
    } catch (e) {
        window.volumeError ??= e.stack || String(e);
    }
    window.volumeDone = true;
}
