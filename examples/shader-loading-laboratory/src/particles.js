import * as cc from '/build/cocosair.module.js';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';
const $ = (id) => document.getElementById(id),
    canvas = $('stage'),
    preview = $('preview'),
    log = $('status');
canvas.style.position = 'absolute';
canvas.style.opacity = '0';
canvas.style.pointerEvents = 'none';
preview.style.display = 'block';
$('variants-label').hidden = true;
$('description').textContent =
    'Native asynchronous WebGPU compute/render pipeline promises, independent subscribers, real cache keys, retry, and a deterministic first particle draw. Native RT bytes are displayed below.';
$('mode').innerHTML =
    '<option value="cold">Cold / shared key + changed target + retry</option><option value="slow">Hold pipelines / cancel one subscriber</option><option value="timeout">Finite timeout</option><option value="fault">Native invalid pipeline and retry</option>';
const app = await cc.createAirApp({ canvas, renderer: 'webgpu', pixelRatioCap: 1 });
const gpu = cc.director.root.device.nativeDevice;
if (!gpu || cc.director.root.device.gfxAPI !== cc.gfx.API.WEBGPU) throw Error('Native WebGPU unavailable');
const counter = { compute: 0, render: 0, buffers: 0, actualCompute: 0, actualRender: 0 },
    native = {
        compute: gpu.createComputePipelineAsync.bind(gpu),
        render: gpu.createRenderPipelineAsync.bind(gpu),
        buffer: gpu.createBuffer.bind(gpu),
    };
const saved = {
    compute: gpu.createComputePipelineAsync,
    render: gpu.createRenderPipelineAsync,
    buffer: gpu.createBuffer,
};
const fields = [],
    resources = [],
    stages = [],
    bank = new cc.AssetBank();
let activeA, activeB, init, particleAsset;
const particleURL = new URL('../assets/particles.json', import.meta.url).href;
const formats = new Map();
let transientDestroyed = 0;
let result,
    closed = false,
    busy = false,
    gate = Promise.resolve(),
    releaseGate,
    controller,
    survivor,
    failOnce = false,
    nativeFailure = null,
    started = 0;
const counts = () => ({ ...counter });
gpu.createComputePipelineAsync = async (...xs) => {
    counter.compute++;
    await gate;
    counter.actualCompute++;
    return native.compute(...xs);
};
gpu.createRenderPipelineAsync = async (...xs) => {
    counter.render++;
    await gate;
    counter.actualRender++;
    if (failOnce) {
        failOnce = false;
        const [desc] = xs;
        try {
            return await native.render({ ...desc, fragment: { ...desc.fragment, entryPoint: 'EX01_missing_entry' } });
        } catch (e) {
            nativeFailure = String(e.message || e);
            throw e;
        }
    }
    return native.render(...xs);
};
gpu.createBuffer = (...xs) => {
    counter.buffers++;
    return native.buffer(...xs);
};
const stage = (name, detail = {}) => {
    stages.push({ name, elapsedMs: performance.now() - started, ...detail });
    log.textContent = stages.map((s) => s.name + ' · ' + Math.round(s.elapsedMs) + 'ms').join('\n');
};
const terminal = (p) => {
    let state = 'pending',
        value,
        error,
        notifications = 0;
    const completion = p.then(
        (v) => {
            state = 'ready';
            value = v;
            fields.push(v);
            notifications++;
        },
        (e) => {
            state = e.name === 'AbortError' ? 'cancelled' : 'failed';
            error = String(e.message || e);
            notifications++;
        },
    );
    return {
        completion,
        get value() {
            return value;
        },
        snapshot: () => ({ state, error, notifications }),
    };
};
const frame = () => new Promise((r) => requestAnimationFrame(r));
const create = (options = {}) =>
    cc.createAirGpuParticleField({ count: 48, initialState: init, format: 'rgba8unorm', ...options }).then((field) => {
        formats.set(field, options.format || 'rgba8unorm');
        return field;
    });
async function show(field) {
    const width = 192,
        height = 128,
        tex = gpu.createTexture({
            size: [width, height],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
    const read = gpu.createBuffer({
        size: width * height * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    resources.push(tex, read);
    try {
        field.draw({ texture: tex, links: false, gain: 2, pointSize: 7 });
        const enc = gpu.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: tex },
            { buffer: read, bytesPerRow: width * 4, rowsPerImage: height },
            { width, height },
        );
        gpu.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const raw = new Uint8Array(read.getMappedRange()).slice();
        read.unmap();
        preview.width = width;
        preview.height = height;
        const ctx = preview.getContext('2d');
        const image = ctx.createImageData(width, height);
        image.data.set(raw);
        ctx.putImageData(image, 0, 0);
        let bright = 0;
        for (let i = 0; i < raw.length; i += 4) if (raw[i + 2] > 30) bright++;
        const samples = [];
        for (let y = 4; y < height; y += 7)
            for (let x = 4; x < width; x += 7) {
                const i = (y * width + x) * 4,
                    rgba = Array.from(raw.subarray(i, i + 4));
                if (rgba[3] === 255 && (rgba[2] > 180 || rgba[2] < 16)) samples.push({ x, y, rgba });
            }
        return {
            width,
            height,
            bright,
            samples,
            hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), (v) =>
                v.toString(16).padStart(2, '0'),
            ).join(''),
            stepCount: field.info.stepCount,
        };
    } finally {
        read.destroy();
        tex.destroy();
        transientDestroyed += 2;
        for (const resource of [tex, read]) {
            const i = resources.indexOf(resource);
            if (i >= 0) resources.splice(i, 1);
        }
    }
}
async function run() {
    if (busy || closed) return;
    busy = true;
    started = performance.now();
    $('start').disabled = true;
    $('mode').disabled = true;
    $('close').disabled = true;
    const mode = $('mode').value;
    controller = new AbortController();
    survivor = new AbortController();
    gate = new Promise((r) => (releaseGate = r));
    let timer;
    try {
        stage('authored particle asset requested');
        particleAsset = await bank.load(particleURL, { ext: 'json' });
        init = new Float32Array(particleAsset.json.initial);
        if (init.length !== 192 || !init.every(Number.isFinite)) throw Error('Invalid particle asset');
        stage('authored particle asset settled', { byteLength: init.byteLength, bank: bank.size });
        stage('pipeline requested');
        if (mode === 'fault') failOnce = true;
        const a = terminal(create({ signal: controller.signal })),
            b = terminal(create({ signal: survivor.signal }));
        activeA = a;
        activeB = b;
        await frame();
        const startedCounts = counts();
        stage('shared native tasks admitted', { counts: startedCounts });
        if (mode === 'slow' || mode === 'timeout') {
            $('cancel').disabled = false;
            $('release').disabled = false;
        }
        if (mode === 'cold' || mode === 'fault') releaseGate();
        const race = await Promise.race([
            Promise.all([a.completion, b.completion]),
            new Promise((r) => (timer = setTimeout(() => r('deadline'), mode === 'timeout' ? 300 : 20000))),
        ]);
        clearTimeout(timer);
        if (race === 'deadline') {
            controller.abort();
            survivor.abort();
            await Promise.all([a.completion, b.completion]);
            const after = counts();
            releaseGate();
            result = {
                mode,
                status: 'TIMED_OUT',
                startedCounts,
                after,
                a: a.snapshot(),
                b: b.snapshot(),
                frames: 0,
                stages,
            };
            stage('TIMED_OUT · no field buffers allocated');
            return;
        }
        stage('shared subscribers settled', { a: a.snapshot(), b: b.snapshot(), counts: counts() });
        const shared = counts(),
            beforeRetry = counts();
        let visible = b.value || a.value;
        if (mode === 'fault') {
            const retry = terminal(create());
            await retry.completion;
            visible = retry.value;
            result = {
                mode,
                status: 'RETRY',
                startedCounts,
                shared,
                a: a.snapshot(),
                b: b.snapshot(),
                nativeFailure,
                retry: retry.snapshot(),
                retryCounts: counts(),
                stages,
            };
        } else {
            const cached = terminal(create());
            const cacheBefore = counts();
            await cached.completion;
            const cacheAfter = counts();
            const changed = terminal(create({ format: 'rgba8unorm-srgb' }));
            await changed.completion;
            const changedAfter = counts();
            failOnce = true;
            const failed = terminal(create({ format: 'rgba16float' }));
            await failed.completion;
            const retry = terminal(create({ format: 'rgba16float' }));
            await retry.completion;
            result = {
                mode,
                status: 'RETRY',
                startedCounts,
                shared,
                a: a.snapshot(),
                b: b.snapshot(),
                cached: cached.snapshot(),
                cacheBefore,
                cacheAfter,
                changed: changed.snapshot(),
                changedAfter,
                failed: failed.snapshot(),
                nativeFailure,
                retry: retry.snapshot(),
                retryCounts: counts(),
                stages,
            };
        }
        if (!visible) throw Error('No ready native field');
        result.first = await show(visible);
        result.status = result.first.bright > 0 ? 'SUBMITTED' : 'FAILED';
        if (result.status === 'SUBMITTED') $('lifecycle').disabled = false;
        stage(result.status + ' · ' + result.first.bright + ' bright native particle pixels · zero simulation ticks');
    } catch (e) {
        result = { mode, status: 'FAILED', error: String(e), nativeFailure, stages };
        stage('FAILED · ' + e);
    } finally {
        clearTimeout(timer);
        releaseGate?.();
        $('cancel').disabled = $('release').disabled = true;
        $('close').disabled = false;
        busy = false;
    }
}
let heldFormats = [];
function heldFields() {
    if (closed || result?.status !== 'SUBMITTED' || !particleAsset) return [];
    const source = particleAsset;
    return [
        {
            name: 'authored particle coordinates',
            ref: source,
            released: () => bank.refCount(particleURL, 'json') === 0 && source.refCount === 0,
        },
        ...fields.map((ref, i) => ({
            name: 'native field ' + i + ' ' + formats.get(ref),
            ref,
            released: () => ref.info.disposed,
        })),
    ];
}
installAssetLifecycle({
    label: 'shader-loading-laboratory-webgpu',
    hold: heldFields,
    release: () => {
        heldFormats = fields.map((f) => formats.get(f));
        for (const f of fields) f.dispose();
        fields.length = 0;
        bank.releaseAll();
    },
    reacquire: async () => {
        particleAsset = await bank.load(particleURL, { ext: 'json' });
        init = new Float32Array(particleAsset.json.initial);
        const live = await Promise.all(heldFormats.map((format) => create({ format })));
        fields.push(...live);
        window.lab.lifecycleFrame = await show(fields[0]);
        return heldFields();
    },
});
const actualLifecycle = window.__lifecycle;
let lifecycleRun;
window.__lifecycle = () => {
    if (lifecycleRun) return lifecycleRun;
    if (!heldFields().length || busy) throw Error('A successful particle submission is required first');
    // The initial explicit native draw did not run the engine's game clock.
    // Install a real native scene/camera for the normal director update/draw
    // settlement contract; the particles continue rendering via their real
    // native render-target API. No manual tick or private disposal queue.
    const scene = new cc.Scene('Particle pipeline laboratory');
    const node = new cc.Node('Lifecycle camera');
    scene.addChild(node);
    node.setPosition(0, 0, 5);
    const camera = node.addComponent(cc.Camera);
    camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new cc.Color(5, 8, 15, 255);
    app.run(scene);
    lifecycleRun = actualLifecycle();
    return lifecycleRun;
};
$('lifecycle').onclick = async () => {
    $('lifecycle').disabled = true;
    try {
        const r = await window.__lifecycle();
        $('lifecycle').textContent =
            r.released && r.reloaded && !r.errors.length ? 'Rebuilt ' + r.held + ' resources' : 'Lifecycle failed';
    } catch (e) {
        log.textContent = String(e);
    }
};
$('start').onclick = () => void run();
$('cancel').onclick = () => controller?.abort();
$('release').onclick = () => releaseGate?.();
$('reset').onclick = () => location.reload();
async function close() {
    if (closed) return;
    if (lifecycleRun) await lifecycleRun;
    closed = true;
    controller?.abort();
    survivor?.abort();
    releaseGate?.();
    for (const f of fields) f.dispose();
    for (const r of resources) {
        r.destroy();
        transientDestroyed++;
    }
    gpu.createComputePipelineAsync = saved.compute;
    gpu.createRenderPipelineAsync = saved.render;
    gpu.createBuffer = saved.buffer;
    bank.releaseAll();
    const final = await app.close();
    window.lab.closed = {
        final,
        bank: { size: bank.size, inFlight: bank.inFlightCount },
        fields: fields.map((f) => f.info.disposed),
        destroyedTargets: transientDestroyed,
        counts: counts(),
    };
    log.textContent = 'Retired ' + fields.length + ' native particle fields';
    $('close').disabled = true;
}
$('close').onclick = () => void close();
window.addEventListener(
    'pagehide',
    () => {
        if (!closed && !busy) void close();
    },
    { once: true },
);
window.lab = {
    backend: 'webgpu',
    snapshot: () => result,
    state: () => ({ busy, stages, counts: counts(), a: activeA?.snapshot(), b: activeB?.snapshot() }),
    closed: null,
};
log.textContent = 'Native WebGPU ready. Start the asynchronous recipe.';

if (!new URL(location.href).searchParams.has('manual')) {
    await run();
}
