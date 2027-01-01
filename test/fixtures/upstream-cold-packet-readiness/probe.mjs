// Real authored material + real GFX draw packets, no discovery/pre-draw frame.
// Uses explicit camera/local uniforms and an offscreen native target instead of
// claiming the entire Custom scene graph can be enumerated before execute.
import * as cc from '/build/cocosair.module.js';
const g = cc.gfx,
    size = 64;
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
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu', pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
const device = cc.director.root.device,
    native = device.nativeDevice,
    manager = cc.PipelineStateManager;
if (typeof manager?.prepareRenderPipelineStateAsync !== 'function')
    throw Error('Candidate manager packet API unavailable');
const owned = [],
    own = (item) => {
        owned.push(item);
        return item;
    },
    checks = [],
    images = {},
    traces = [],
    validationErrors = [];
const ids = new WeakMap();
let nextId = 0,
    phase = 'setup';
const identity = (value) => {
    if (!value) return null;
    if (!ids.has(value)) ids.set(value, ++nextId);
    return ids.get(value);
};
const check = (value, label) => {
    checks.push({ label, pass: !!value });
    if (!value) throw Error(label);
};
const onError = (e) => validationErrors.push({ phase, message: String(e.error?.message || e.error) });
native.addEventListener('uncapturederror', onError);
const nativeCreate = native.createRenderPipeline.bind(native),
    nativeAsync = native.createRenderPipelineAsync.bind(native);
const rpProto = GPURenderPassEncoder.prototype,
    oldBind = rpProto.setPipeline,
    oldDraw = rpProto.draw,
    oldDrawIndexed = rpProto.drawIndexed;
const oldSubmit = native.queue.submit.bind(native.queue);
const describe = (d) => ({
    name: d.vertex?.module?.label,
    targets: Array.from(d.fragment?.targets || [], (t) => t && { format: t.format, blend: t.blend }),
    samples: d.multisample?.count,
    cull: d.primitive?.cullMode,
    depth: d.depthStencil?.depthWriteEnabled,
});
const isFixture = (name) => name?.includes('u02-cold-packet-material');
native.createRenderPipeline = function (d) {
    const v = nativeCreate(d);
    traces.push({ phase, method: 'sync', ...describe(d), pipeline: identity(v) });
    return v;
};
native.createRenderPipelineAsync = async function (d) {
    const row = { phase, method: 'async', ...describe(d) };
    traces.push(row);
    try {
        const v = await nativeAsync(d);
        row.status = 'resolved';
        row.pipeline = identity(v);
        return v;
    } catch (error) {
        row.status = 'rejected';
        row.error = String(error);
        throw error;
    }
};
rpProto.setPipeline = function (v) {
    const result = oldBind.call(this, v);
    traces.push({ phase, method: 'native-set', pipeline: identity(v) });
    return result;
};
rpProto.draw = function (...args) {
    const result = oldDraw.apply(this, args);
    traces.push({ phase, method: 'draw' });
    return result;
};
rpProto.drawIndexed = function (...args) {
    const result = oldDrawIndexed.apply(this, args);
    traces.push({ phase, method: 'drawIndexed' });
    return result;
};
native.queue.submit = function (...args) {
    const result = oldSubmit(...args);
    traces.push({ phase, method: 'submit' });
    return result;
};

const seed = await (await fetch('/fixture/minimal-effect.json')).json();
seed.name = 'u02-cold-packet-material';
const shader = seed.shaders[0],
    program = seed.name + '|clip-camera-material';
shader.name = program;
shader.hash = 0x3e121ef2;
// The imported minimal JSON is the Legacy effect shape. Add the actual Custom
// per-frequency descriptors (matching the authored native WGSL resources).
const descriptor = (rate) => ({
    rate,
    blocks: [],
    samplerTextures: [],
    samplers: [],
    textures: [],
    buffers: [],
    images: [],
    subpassInputs: [],
});
shader.descriptors = [0, 1, 2, 3].map(descriptor);
shader.descriptors[0].blocks.push({
    name: 'CCLocal',
    stageFlags: g.ShaderStageFlagBit.VERTEX,
    defines: [],
    members: [{ name: 'cc_matWorld', type: g.Type.MAT4, count: 1 }],
});
shader.descriptors[1].blocks.push(...shader.blocks);
const realCameraBlock = effects
    .flatMap((e) => e.shaders)
    .flatMap((s) => s.descriptors?.[3]?.blocks || [])
    .find((b) => b.name === 'CCCamera');
if (!realCameraBlock) throw Error('Actual builtin camera descriptor metadata not found');
shader.descriptors[3].blocks.push(realCameraBlock);

// Actual shader actively reads real, authored camera and local uniform resources
// and the regular Material tint property. Matrices are intentionally identity.
shader.wgsl = {
    vert: `struct Camera { view:mat4x4f, viewInv:mat4x4f, proj:mat4x4f, projInv:mat4x4f, viewProj:mat4x4f, };
struct Local { world:mat4x4f, };
@group(0) @binding(1) var<uniform> u_camera:Camera;
@group(2) @binding(0) var<uniform> u_local:Local;
@vertex fn main(@location(0) position:vec3f)->@builtin(position) vec4f {
    return u_camera.viewProj * u_local.world * vec4f(position,1);
}`,
    frag: `struct Constants { tint:vec4f, };
@group(1) @binding(0) var<uniform> u_constants:Constants;
@fragment fn main()->@location(0) vec4f {return u_constants.tint;}`,
};
const opaque = seed.techniques[0].passes[0];
opaque.program = program;
opaque.depthStencilState = { depthTest: true, depthWrite: true, depthFunc: g.ComparisonFunc.LESS };
opaque.rasterizerState = { cullMode: g.CullMode.NONE };
const blended = JSON.parse(JSON.stringify(opaque));
blended.depthStencilState.depthWrite = false;
blended.blendState = {
    targets: [
        {
            blend: true,
            blendSrc: g.BlendFactor.SRC_ALPHA,
            blendDst: g.BlendFactor.ONE_MINUS_SRC_ALPHA,
            blendSrcAlpha: g.BlendFactor.ONE,
            blendDstAlpha: g.BlendFactor.ONE_MINUS_SRC_ALPHA,
        },
    ],
};
seed.techniques[0].passes = [opaque, blended];
let effect;
try {
    effect = Object.assign(new cc.EffectAsset(), seed);
    effect.onLoaded();
    const material = own(new cc.Material());
    material.initialize({ effectAsset: effect });
    check(material.passes.length === 2, 'actual material contains opaque and BLEND passes');
    const [base, blend] = material.passes;
    const other = own(new cc.Material());
    other.initialize({ effectAsset: effect });
    material.setProperty('tint', new cc.Vec4(1, 0, 0, 1), 0);
    material.setProperty('tint', new cc.Vec4(0, 0, 1, 0.5), 1);
    other.setProperty('tint', new cc.Vec4(0, 1, 0, 1), 0);
    const behind = other.passes[0];
    for (const p of [base, blend, behind]) p.update();
    const global = own(device.createDescriptorSet(new g.DescriptorSetInfo(base.pipelineLayout.setLayouts[0])));
    const local = own(device.createDescriptorSet(new g.DescriptorSetInfo(base.pipelineLayout.setLayouts[2])));
    const uniform = () =>
        own(
            device.createBuffer(
                new g.BufferInfo(
                    g.BufferUsageBit.UNIFORM | g.BufferUsageBit.TRANSFER_DST,
                    g.MemoryUsageBit.DEVICE,
                    1024,
                    16,
                ),
            ),
        );
    const cameraBuffer = uniform(),
        localBuffer = uniform();
    const cameraValues = new Float32Array(256),
        localValues = new Float32Array(256);
    for (let offset = 0; offset <= 64; offset += 16) for (let i = 0; i < 4; i++) cameraValues[offset + 5 * i] = 1;
    for (let offset = 0; offset <= 16; offset += 16) for (let i = 0; i < 4; i++) localValues[offset + 5 * i] = 1;
    cameraBuffer.update(cameraValues);
    localBuffer.update(localValues);
    local.bindBuffer(0, localBuffer);
    local.update();
    const ia = (z, reverse = false) => {
        const positions = [-0.75, -0.75, z, 0.75, -0.75, z, 0, 0.75, z];
        const vertices = new Float32Array(
            reverse ? [...positions.slice(0, 3), ...positions.slice(6, 9), ...positions.slice(3, 6)] : positions,
        );
        const buffer = own(
            device.createBuffer(
                new g.BufferInfo(
                    g.BufferUsageBit.VERTEX | g.BufferUsageBit.TRANSFER_DST,
                    g.MemoryUsageBit.DEVICE,
                    vertices.byteLength,
                    12,
                ),
            ),
        );
        buffer.update(vertices);
        const input = own(
            device.createInputAssembler(
                new g.InputAssemblerInfo([new g.Attribute('a_position', g.Format.RGB32F)], [buffer]),
            ),
        );
        input.vertexCount = 3;
        return input;
    };
    const inputs = [ia(0.4), ia(0.2, true), ia(0.8)],
        passes = [base, blend, behind],
        shaders = passes.map((p) => p.getShaderVariant());
    check(shaders.every(Boolean), 'actual material program variants');
    const recipe = async (label, format, samples) => {
        const target = cc.createAirMRTTarget({
            name: 'u02-cold-' + label,
            width: size,
            height: size,
            samples,
            sampleFallback: 'error',
            colorAttachments: [{ format, clearValue: [0, 0, 0, 1] }],
            depthFormat: g.Format.DEPTH_STENCIL,
        });
        try {
            check(target.info.samples === samples, 'actual requested native samples ' + label);
            const start = traces.length;
            const args = (i) => [device, passes[i], shaders[i], target.framebuffer, inputs[i], global, local];
            if (label === 'rgba8') {
                phase = 'missing-real-camera';
                let failure;
                try {
                    await manager.prepareRenderPipelineStateAsync(...args(0));
                } catch (e) {
                    failure = String(e);
                }
                check(
                    failure?.includes('AIR_E_PIPELINE_PREPARE_BINDINGS'),
                    'real unbound active camera resource rejected',
                );
                global.bindBuffer(1, cameraBuffer);
                global.update();
            }
            phase = 'prepare-' + label;
            const ready = await Promise.all([0, 1, 2].map((i) => manager.prepareRenderPipelineStateAsync(...args(i))));
            const actual = ready.map((pso) => identity(pso.gpuPipelineState.nativePipeline));
            const before = traces.slice(start);
            check(
                before.filter((t) => t.method === 'async' && isFixture(t.name) && t.status === 'resolved').length === 2,
                'two distinct actual cold async material PSOs ' + label,
            );
            check(
                !before.some(
                    (t) =>
                        t.method === 'draw' || t.method === 'drawIndexed' || (t.method === 'sync' && isFixture(t.name)),
                ),
                'no native discovery material draw/sync compile before ready ' + label,
            );
            check(
                ready[0] === ready[2] && ready[0] !== ready[1],
                'same concrete pass cache across sources; blend distinct ' + label,
            );
            const command = own(device.createCommandBuffer(new g.CommandBufferInfo(device.queue)));
            phase = 'first-draw-' + label;
            const index = traces.length;
            native.pushErrorScope('validation');
            command.begin();
            target.beginPass(command);
            for (let i = 0; i < 3; i++) {
                const pso = manager.getOrCreatePipelineState(
                    device,
                    passes[i],
                    shaders[i],
                    target.renderPass,
                    inputs[i],
                );
                check(pso === ready[i], 'first normal GFX cache lookup identical ' + label + ' ' + i);
                command.bindPipelineState(pso);
                command.bindDescriptorSet(0, global, [0]);
                command.bindDescriptorSet(1, passes[i].descriptorSet);
                command.bindDescriptorSet(2, local, [0]);
                command.bindInputAssembler(inputs[i]);
                command.draw(inputs[i]);
            }
            target.endPass(command);
            command.end();
            device.queue.submit([command]);
            const error = await native.popErrorScope();
            check(!error, 'actual first draw validation ' + label + ' ' + (error?.message || ''));
            await native.queue.onSubmittedWorkDone();
            const rendered = traces.slice(index);
            check(
                !rendered.some((t) => t.method === 'sync' && isFixture(t.name)),
                'zero selected native sync material creation on first draw ' + label,
            );
            const nativeBinds = rendered.filter((t) => t.method === 'native-set').map((t) => t.pipeline);
            check(
                actual.every((v) => nativeBinds.includes(v)),
                'first normal native setPipeline uses prepared pipeline ' + label,
            );
            check(
                rendered.filter((t) => t.method === 'draw' || t.method === 'drawIndexed').length === 3,
                'three actual native draw calls ' + label,
            );
            const pixels =
                format === g.Format.RGBA16F ? new Uint16Array(size * size * 4) : new Uint8Array(size * size * 4);
            const region = new g.BufferTextureCopy();
            region.texExtent.width = region.texExtent.height = size;
            phase = 'native-readback-' + label;
            await device.copyTextureToBuffersAsync(target.textures[0], [pixels], [region]);
            const half = (x) => {
                const e = (x >> 10) & 31,
                    m = x & 1023;
                return (x & 0x8000 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15));
            };
            const rgba = (index) =>
                [...pixels.slice(index, index + 4)].map((v) => (format === g.Format.RGBA16F ? half(v) : v / 255));
            const center = rgba((size * (size >> 1) + (size >> 1)) * 4),
                outside = rgba(0);
            check(
                Math.abs(center[0] - 0.5) < 0.012 &&
                    center[1] < 0.012 &&
                    Math.abs(center[2] - 0.5) < 0.012 &&
                    Math.abs(center[3] - 1) < 0.012,
                'native blend/back-winding/depth oracle ' + label + ' ' + center,
            );
            check(
                outside.every((v, i) => Math.abs(v - (i === 3 ? 1 : 0)) < 0.012),
                'native clear outside ' + label,
            );
            const c = document.createElement('canvas');
            c.width = c.height = size;
            const ctx = c.getContext('2d'),
                img = ctx.createImageData(size, size);
            for (let i = 0; i < pixels.length; i++)
                img.data[i] = Math.round(
                    255 * Math.max(0, Math.min(1, format === g.Format.RGBA16F ? half(pixels[i]) : pixels[i] / 255)),
                );
            ctx.putImageData(img, 0, 0);
            images[label] = c.toDataURL('image/png').split(',')[1];
            return {
                label,
                format,
                samples,
                actual,
                nativeBinds,
                center,
                outside,
                async: before.filter((t) => t.method === 'async' && isFixture(t.name)),
            };
        } finally {
            target.dispose();
        }
    };
    const rows = [await recipe('rgba8', g.Format.RGBA8, 1), await recipe('rgba16f-msaa4', g.Format.RGBA16F, 4)];
    check(validationErrors.length === 0, 'no uncaptured native validation errors');
    window.coldReceipt = {
        rows,
        checks,
        traces,
        validationErrors,
        images,
        scope: 'actual first draw of explicit authored two-pass material, no automatic scene graph admission',
    };
} catch (error) {
    window.coldError = String(error.stack || error);
    window.coldReceipt = { checks, traces, validationErrors, images };
} finally {
    native.createRenderPipeline = nativeCreate;
    native.createRenderPipelineAsync = nativeAsync;
    native.queue.submit = oldSubmit;
    rpProto.setPipeline = oldBind;
    rpProto.draw = oldDraw;
    rpProto.drawIndexed = oldDrawIndexed;
    native.removeEventListener('uncapturederror', onError);
    try {
        await native.queue.onSubmittedWorkDone();
        for (const item of owned.reverse()) item.destroy();
        if (effect) {
            cc.EffectAsset.remove(effect);
            effect.destroy();
        }
        await app.close();
        if (window.coldReceipt) window.coldReceipt.closed = true;
    } catch (error) {
        window.coldError ??= String(error.stack || error);
    }
    window.coldDone = true;
}
