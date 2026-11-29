import * as m from '/build/cocosair.module.js';

const args = new URL(location.href).searchParams;
const mode = args.get('mode');
const transparent = args.get('transparent') === '1';
const dofProbe = args.get('dof') === '1';
const sameDepth = args.get('sameDepth') === '1';
const immutable = args.get('immutable') === '1';
const motionCycle = args.get('motionCycle') === '1';
const unaligned = args.get('unaligned') === '1';
if (!['plain-off', 'plain-taa', 'fence-off', 'fence-taa', 'fence-zero', 'fence-current', 'fence-union'].includes(mode))
    throw new Error('Invalid motion track');
const response = await fetch('/vendor/builtin-source/generated/custom-effects.json');
if (!response.ok) throw new Error('Missing custom effects');
const effects = await response.json();
if (args.get('customDOF') === '1') {
    const stock = effects.find(({ name }) => name === 'pipeline/post-process/dof').shaders[0];
    stock.hash ^= 0x40000000;
}
if (args.get('stock') === '1') {
    // Keep the exact stock fragment but identify it as a test replacement, not AIR's built-in variant.
    const stock = effects.find(({ name }) => name === 'pipeline/post-process/taa').shaders[0];
    stock.hash ^= 0x40000000;
}
m.settings.overrideSettings('rendering', 'customPipeline', true);
m.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/builtin-source/generated/custom-layout.bin');
m.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const data of effects) Object.assign(new m.EffectAsset(), data).onLoaded();
};
m.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await m.createAirApp({ canvas: '#GameCanvas', renderer: 'webgl2', pixelRatioCap: 1 });
} finally {
    m.game.onPreProjectInitDelegate.remove(register);
}
if (!m.director.root.usesCustomPipeline) throw new Error('Native Custom pipeline did not initialize');
const builder = m.rendering.getCustomPipeline('Custom');
const scene = new m.Scene('Native two-frame motion');
const width = 160;
const height = 96;
const node = new m.Node('Fixed orthographic camera');
scene.addChild(node);
node.setPosition(0, 0, 5);
node.lookAt(m.Vec3.ZERO);
const camera = node.addComponent(m.Camera);
camera.projection = dofProbe ? m.Camera.ProjectionType.PERSPECTIVE : m.Camera.ProjectionType.ORTHO;
camera.orthoHeight = height / 2;
camera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new m.Color(0, 0, 0, 255);
const target = new m.RenderTexture();
target.reset({ width, height });
camera.targetTexture = target;
camera.usePostProcess = true;
const pp = node.addComponent(m.postProcess.PostProcess);
pp.global = false;
camera.postProcess = pp;
const taa = node.addComponent(m.postProcess.TAA);
taa.enabled = !mode.endsWith('-off');
taa.sampleScale = Number(args.get('jitter') ?? 0);
taa.isolateTransparentHistory = args.get('isolate') === '1';
taa.feedback = mode === 'fence-zero' ? 0 : 0.9;
const mesh = m.utils.createMesh(m.primitives.box());
function rect(name, x, y, z, w, h, tone, alpha = 255, priority = 0) {
    const node = new m.Node(name);
    scene.addChild(node);
    node.setPosition(x, y, z);
    node.setScale(w, h, 0.05);
    const model = node.addComponent(m.MeshRenderer);
    model.mesh = mesh;
    const mat = new m.Material();
    mat.initialize({
        effectName: 'builtin-unlit',
        technique: alpha === 255 ? 0 : 1,
        ...(immutable && {
            states: {
                priority,
                ...(priority > 0 && {
                    depthStencilState: { depthTest: true, depthWrite: false, depthFunc: m.gfx.ComparisonFunc.EQUAL },
                }),
            },
        }),
    });
    mat.setProperty('mainColor', new m.Color(tone, tone, tone, alpha));
    model.setMaterial(mat, 0);
    return node;
}
const dof = dofProbe ? node.addComponent(m.postProcess.DOF) : null;
if (dof) {
    dof.enabled = args.get('noDOF') !== '1';
    dof.focusDistance = 4.975;
    dof.focusRange = 1.75;
    dof.bokehRadius = 3;
}
let referenceCamera;
if (args.get('referenceCamera') === '1') {
    const other = new m.Node('Independent legacy DOF camera');
    scene.addChild(other);
    other.setPosition(0, 0, 5);
    other.lookAt(m.Vec3.ZERO);
    referenceCamera = other.addComponent(m.Camera);
    referenceCamera.projection = immutable ? m.Camera.ProjectionType.ORTHO : m.Camera.ProjectionType.PERSPECTIVE;
    if (immutable) referenceCamera.orthoHeight = 32;
    referenceCamera.priority = 1;
    referenceCamera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
    const otherTarget = new m.RenderTexture();
    otherTarget.reset({ width: 96, height: 64 });
    referenceCamera.targetTexture = otherTarget;
    referenceCamera.usePostProcess = true;
    const otherPost = other.addComponent(m.postProcess.PostProcess);
    otherPost.global = false;
    referenceCamera.postProcess = otherPost;
    if (!immutable) {
        const otherDOF = other.addComponent(m.postProcess.DOF);
        otherDOF.focusDistance = 9.975;
        otherDOF.focusRange = 1.75;
        otherDOF.bokehRadius = 3;
    }
    const otherTAA = other.addComponent(m.postProcess.TAA);
    otherTAA.sampleScale = 1;
}
if (dofProbe) {
    rect('Far background', 0, 0, -5, 24, 20, 0);
    rect('Focus silhouette', -1.4, 0, 0, 1.5, 3.2, 236).setRotationFromEuler(0, 0, 16);
} else if (immutable) rect('Immutable opaque depth plane', 0, 0, 0, width, height, 0);
else if (sameDepth) {
    rect('Upper opaque background', 0, 29, 0, width, 38, 0);
    rect('Lower opaque background', 0, -29, 0, width, 38, 0);
} else if (!transparent) rect('Black opaque reference', 0, 0, -1, width, height, 0);
else {
    // Adjacent, non-overlapping tiles in the same opaque depth plane.
    rect('Left black tile', -42.5, 0, -1, 75, height, 0);
    rect('Right black tile', 38, 0, -1, 84, height, 0);
    rect('Same-depth bright stripe', -4.5, 0, -1, 1, height, 236);
}
// Partition the scan row around the mover and fence; all faces are exactly coplanar, with no z-fighting.
const coplanar = sameDepth
    ? Array.from({ length: 3 }, (_, i) => rect('Coplanar background tile ' + i, 0, 0, 0, 1, 20, 0))
    : [];
function tileMotionRow(x) {
    if (!sameDepth) return;
    const intervals = [
        [x - 2, x + 2],
        [-5, -4],
    ].sort((a, b) => a[0] - b[0]);
    let start = -width / 2;
    for (const [i, [left, right]] of [...intervals, [width / 2, width / 2]].entries()) {
        const tile = coplanar[i];
        tile.active = left > start;
        if (tile.active) {
            tile.setPosition((start + left) / 2, 0, 0);
            tile.setScale(left - start, 20, 0.05);
        }
        start = right;
    }
}
// EQUAL draws after the immutable plane; visible color is a GPU depth-equality witness.
const moverDepth = Number(args.get('moverDepth') ?? 0);
const mover = rect('Moving bright piece', -7, 0, moverDepth, 4, 20, 236, transparent ? 128 : 255, 2);
if (args.get('rigid') === '1' && !taa.trackRigidMotion(mover.getComponent(m.MeshRenderer)))
    throw Error('The rigid mesh registration failed');
if (immutable) rect('Removal control stripe', 3.5, 0, 0, 1, 20, 236, 255, 1);
if (!transparent && mode.startsWith('fence'))
    rect('Stationary fence', -4.5, 0, 0, 1, sameDepth || immutable ? 20 : 24, 236, 255, 1);
if (dofProbe) mover.setScale(0.26, 0.95, 0.05);
mover.active = args.get('opaqueOnly') !== '1';
const masked = ['fence-current', 'fence-union'].includes(mode);
let maskTexture;
if (masked) {
    const mask = node.addComponent(m.js.getClassByName('TAAMask'));
    maskTexture = new m.Texture2D();
    maskTexture.reset({ width, height, format: m.Texture2D.PixelFormat.RGBA8888 });
    maskTexture.setFilters(m.Texture2D.Filter.NEAREST, m.Texture2D.Filter.NEAREST);
    // Fixture-owned exact-pixel mask, not the production mask camera path.
    mask.start = () => {};
    Object.defineProperty(mask, 'mask', { get: () => maskTexture });
}
function setMask(frame) {
    if (!masked) return;
    const bytes = new Uint8Array(width * height * 4);
    const mark = (lo, hi) => {
        for (let y = 38; y < 58; y++) for (let x = lo; x < hi; x++) bytes[(y * width + x) * 4] = 255;
    };
    if (!immutable || frame < 2) mark(71 + 8 * frame, 75 + 8 * frame);
    if (mode === 'fence-union' && frame === 1) mark(71, 75);
    if (immutable && mode === 'fence-union' && frame === 2) mark(79, 83);
    maskTexture.uploadData(bytes);
}
const uploads = new WeakMap();
const setProperty = m.Material.prototype.setProperty;
m.Material.prototype.setProperty = function (name, value, ...rest) {
    if (name === 'taaParams1') uploads.set(this, [value.x, value.y, value.z, ...(immutable ? [value.w] : [])]);
    if (unaligned && name === 'mainTexTexelSize' && rest[0] === 0)
        return setProperty.call(this, name, new m.Vec4(), ...rest);
    return setProperty.call(this, name, value, ...rest);
};

const stable = immutable
    ? rect('Stationary same-row history patch', 10, 0, 0, 8, 20, 236, 255, 1)
          .getComponent(m.MeshRenderer)
          .getMaterialInstance(0)
    : args.get('stable') === '1'
      ? rect('Stable depth animated color', 30, 24, sameDepth ? 0.5 : -0.5, 24, 12, 236)
            .getComponent(m.MeshRenderer)
            .getMaterialInstance(0)
      : null;
if (immutable) rect('Stationary same-row reference stripe', 14.5, 0, 0, 1, 20, 236, 255, 1);
else if (stable) rect('Same-depth bright reference', 42.5, 24, sameDepth ? 0.5 : -0.5, 1, 12, 236);
const cut = args.get('cut') === '1';
const resize = args.get('resize') === '1';

let active, nativePipeline;
const original = builder.renderCamera;
builder.renderCamera = function (targetCamera, pipeline) {
    const secondary = targetCamera === referenceCamera?.camera;
    if (targetCamera !== camera.camera && !secondary) return original.call(this, targetCamera, pipeline);
    nativePipeline = pipeline;
    const pipelineAdd = pipeline.addRenderPass;
    const ownAdd = Object.hasOwn(pipeline, 'addRenderPass');
    const undo = [];
    const install = (obj, key, make) => {
        const own = Object.hasOwn(obj, key);
        const old = obj[key];
        undo.push(() => {
            if (own) obj[key] = old;
            else delete obj[key];
        });
        obj[key] = make(old);
    };
    pipeline.addRenderPass = function (w, h, layout, ...args) {
        const job = pipelineAdd.call(this, w, h, layout, ...args);
        if (!active || (!layout.startsWith('DeferredTAA') && !(dofProbe && layout.startsWith('dof-')))) return job;
        const record = { layout, width: w, height: h, inputs: {}, ...(secondary && { secondary: true }) };
        active.push(record);
        install(
            job,
            'addTexture',
            (old) =>
                function (resource, binding, ...args) {
                    record.inputs[binding] = resource;
                    return old.call(this, resource, binding, ...args);
                },
        );
        install(
            job,
            'addRenderTarget',
            (old) =>
                function (resource, ...args) {
                    record.output = resource;
                    return old.call(this, resource, ...args);
                },
        );
        install(
            job,
            'addQueue',
            (old) =>
                function (...args) {
                    const queue = old.apply(this, args);
                    install(
                        queue,
                        'addCameraQuad',
                        (old) =>
                            function (owner, material, ...args) {
                                record.params = uploads.get(material);
                                if (layout === 'dof-coc') {
                                    const p = material.getProperty('cocParams', 0);
                                    const t = material.getProperty('mainTexTexelSize', 0);
                                    record.coc = [p.x, p.y, p.z, p.w];
                                    record.phase = [t.x, t.y];
                                }
                                record.composite = job.name.startsWith('CameraTAAComposite');
                                record.snapshot = job.name.startsWith('CameraTAASnapshot');
                                return old.call(this, owner, material, ...args);
                            },
                    );
                    return queue;
                },
        );
        return job;
    };
    try {
        return original.call(this, targetCamera, pipeline);
    } finally {
        while (undo.length) undo.pop()();
        if (ownAdd) pipeline.addRenderPass = pipelineAdd;
        else delete pipeline.addRenderPass;
    }
};
const clock = m.createStepClock({ stepTimeoutMs: 5000 });
app.run(scene);
clock.begin();
function captureRed(resource, width, height, float) {
    const texture = nativePipeline._executor._context.deviceTextures.get(resource)?.getGPUTexture();
    const gl = document.getElementById('GameCanvas').getContext('webgl2');
    if (!texture || texture.width !== width || texture.height !== height)
        throw Error('Missing intermediate: ' + resource);
    const fb = gl.createFramebuffer(),
        old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    try {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
        gl.framebufferTexture2D(
            gl.READ_FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            texture.gpuTexture.glTexture,
            0,
        );
        if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error('Invalid intermediate: ' + resource);
        const rgba = float ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, rgba);
        if (gl.getError() !== gl.NO_ERROR) throw Error('Intermediate read failed: ' + resource);
        return Array.from({ length: width * height }, (_, i) => (float ? Math.round(rgba[i * 4] * 255) : rgba[i * 4]));
    } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old);
        gl.deleteFramebuffer(fb);
    }
}
function getDOFSamples(width, height, rgba) {
    const cocDraw = active.find(({ layout, secondary }) => !secondary && layout === 'dof-coc');
    const composite = active.find(({ composite }) => composite);
    const coc = cocDraw ? captureRed(cocDraw.output, width, height, false) : null;
    const color = composite ? captureRed(composite.output, width, height, true) : null;
    const row = (px, y, from, count) => px?.slice(y * width + from, y * width + from + count);
    let mismatch = 0,
        foreground = 0,
        background = 0;
    if (coc && color) {
        for (let y = 17; y < height - 17; y++) {
            for (let x = 5; x < width / 2 - 5; x++) {
                const i = y * width + x,
                    c = color[i],
                    focus = coc[i] >= 121 && coc[i] <= 136;
                if (c > 200) {
                    foreground++;
                    if (!focus) mismatch++;
                }
                if (c < 25) {
                    background++;
                    if (coc[i] < 245) mismatch++;
                }
            }
        }
    }
    const reference = active.find(({ layout, secondary }) => secondary && layout === 'dof-coc');
    const referenceCoC = reference ? captureRed(reference.output, reference.width, reference.height, false) : null;
    const r = {
        mismatch,
        foreground,
        background,
        ...(referenceCoC && { referenceFarCoC: referenceCoC[32 * 96 + 80] }),
    };
    r.scan = [height / 2 - 16, height / 2, height / 2 + 16].map((y) => ({
        coc: row(coc, y, 12, width - 24),
        color: row(color, y, 12, width - 24),
        final: Array.from({ length: width - 24 }, (_, x) => rgba[(y * width + x + 12) * 4]),
    }));
    return r;
}
window.__probe = async () => {
    const records = [];
    try {
        const count = dofProbe ? 10 : motionCycle ? 9 : immutable ? 4 : resize ? 3 : 2;
        for (let i = 0; i < count; i++) {
            const resized = resize && (dofProbe ? i >= 9 : immutable ? i >= 2 : i === 2);
            const readWidth = resized ? 192 : width;
            const readHeight = resized ? 112 : height;
            if (resized && (!immutable || i === 2)) {
                target.resize(readWidth, readHeight);
                camera.orthoHeight = readHeight / 2;
            }
            if (dofProbe) mover.setPosition(i === 0 ? 0.35 : 1.4, 0, -0.7);
            else mover.setPosition(-7 + (motionCycle ? i % 2 : Math.min(i, 1)) * 8, 0, moverDepth);
            if (immutable && !motionCycle && i === 2) mover.active = false;
            if (immutable && i === 2 && args.get('untrack') === '1')
                taa.untrackRigidMotion(mover.getComponent(m.MeshRenderer));
            tileMotionRow(mover.position.x);
            setMask(i);
            if (stable && i === 1) stable.setProperty('mainColor', new m.Color(116, 116, 116, 255));
            if (cut && i === 1) taa.resetHistory();
            active = [];
            const frame = await clock.step();
            const rgba = target.readPixels();
            if (rgba?.length !== readWidth * readHeight * 4) throw new Error('Wrong motion readback size');
            const scan = Array.from({ length: 17 }, (_, n) => {
                const x = (readWidth - width) / 2 + 69 + n;
                const offset = ((readHeight / 2) * readWidth + x) * 4;
                return Array.from(rgba.subarray(offset, offset + 4));
            });
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', rgba));
            const rgbaSha256 = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
            const stableScan = Array.from(
                { length: 5 },
                (_, j) =>
                    rgba[
                        ((readHeight / 2 + (immutable ? 0 : 24)) * readWidth +
                            (readWidth - width) / 2 +
                            (immutable ? 90 : 119) +
                            j) *
                            4
                    ],
            );
            records.push({
                frame,
                draws: active,
                worldX: mover.position.x,
                ...(immutable && { moverActive: mover.active }),
                scan,
                rgbaSha256,
                stableScan,
                extent: [readWidth, readHeight],
                ...(dofProbe && { dof: getDOFSamples(readWidth, readHeight, rgba) }),
            });
        }
        const gl = document.getElementById('GameCanvas').getContext('webgl2');
        return {
            mode,
            records,
            scanFromX: 69,
            scanY: 48,
            extent: [width, height],
            webgl2: !!gl,
            seedUsesZeroFeedback: typeof taa.resetHistory === 'function',
            rgba16f: !!gl?.getExtension('EXT_color_buffer_float'),
        };
    } finally {
        active = undefined;
        builder.renderCamera = original;
        m.Material.prototype.setProperty = setProperty;
        clock.end();
    }
};
