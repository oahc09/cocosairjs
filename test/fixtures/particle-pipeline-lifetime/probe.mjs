import { createAirApp, createAirGpuParticleField, director } from '/build/cocosair.module.js';
const app = await createAirApp({ canvas: document.querySelector('canvas'), renderer: 'webgpu' });
const gpu = director.root.device.nativeDevice;
const counters = { compute: 0, render: 0, buffers: 0 };
const original = {
    compute: gpu.createComputePipelineAsync.bind(gpu),
    render: gpu.createRenderPipelineAsync.bind(gpu),
    buffer: gpu.createBuffer.bind(gpu),
};
let openGate;
let gate = new Promise((r) => {
    openGate = r;
});
let failOnce = false;
gpu.createComputePipelineAsync = async (...args) => {
    counters.compute++;
    await gate;
    return original.compute(...args);
};
gpu.createRenderPipelineAsync = async (...args) => {
    counters.render++;
    if (failOnce) {
        failOnce = false;
        throw new Error('owned retry control');
    }
    await gate;
    return original.render(...args);
};
gpu.createBuffer = (...args) => {
    counters.buffers++;
    return original.buffer(...args);
};
const counts = () => ({ ...counters });
const frame = () => new Promise((r) => requestAnimationFrame(r));
const terminal = (p) => {
    let state = 'pending',
        value,
        error,
        notifications = 0;
    const eventual = p.then(
        (v) => {
            state = 'ready';
            value = v;
            notifications++;
            return v;
        },
        (e) => {
            state = e.name === 'AbortError' ? 'cancelled' : 'failed';
            error = String(e.message || e);
            notifications++;
        },
    );
    return {
        eventual,
        get state() {
            return state;
        },
        get value() {
            return value;
        },
        get error() {
            return error;
        },
        get notifications() {
            return notifications;
        },
    };
};
const rows = [];
const leaked = [];
const create = (opt = {}) => createAirGpuParticleField({ count: 4, format: 'rgba8unorm', ...opt });
try {
    const cancel = new AbortController(),
        a = terminal(create({ signal: cancel.signal })),
        b = terminal(create());
    await frame();
    const started = counts();
    cancel.abort();
    await frame();
    const beforeRelease = {
        a: a.state,
        b: b.state,
        notifications: [a.notifications, b.notifications],
        counts: counts(),
    };
    openGate();
    await Promise.all([a.eventual, b.eventual]);
    const shared = { a: a.state, b: b.state, notifications: [a.notifications, b.notifications], counts: counts() };
    if (a.value) leaked.push(a.value);
    if (b.value) leaked.push(b.value);
    rows.push({
        name: 'same-key independent subscribers',
        started,
        beforeRelease,
        shared,
        status:
            started.compute === 3 &&
            started.render === 2 &&
            beforeRelease.a === 'cancelled' &&
            beforeRelease.b === 'pending' &&
            beforeRelease.counts.buffers === 0 &&
            shared.a === 'cancelled' &&
            shared.b === 'ready' &&
            shared.notifications.every((v) => v === 1)
                ? 'PASS'
                : 'FAIL',
    });
    const prior = counts();
    const c = terminal(create());
    await c.eventual;
    if (c.value) leaked.push(c.value);
    rows.push({
        name: 'ready cache actual same-key',
        before: prior,
        after: counts(),
        status:
            c.state === 'ready' && prior.compute === counters.compute && prior.render === counters.render
                ? 'PASS'
                : 'FAIL',
    });
    const beforeDifferent = counts();
    const d = terminal(create({ format: 'rgba8unorm-srgb' }));
    await d.eventual;
    if (d.value) leaked.push(d.value);
    rows.push({
        name: 'different render target keeps compute semantic key',
        before: beforeDifferent,
        after: counts(),
        status:
            d.state === 'ready' &&
            counters.compute === beforeDifferent.compute &&
            counters.render - beforeDifferent.render === 2
                ? 'PASS'
                : 'FAIL',
    });
    const beforeRetry = counts();
    failOnce = true;
    const e = terminal(create({ format: 'rgba16float' }));
    await e.eventual;
    const f = terminal(create({ format: 'rgba16float' }));
    await f.eventual;
    if (f.value) leaked.push(f.value);
    rows.push({
        name: 'failed render pipeline task evicts and retry works',
        before: beforeRetry,
        after: counts(),
        failure: e.error,
        states: [e.state, f.state],
        status:
            e.state === 'failed' &&
            f.state === 'ready' &&
            e.error.includes('owned retry control') &&
            counters.compute === beforeRetry.compute &&
            counters.render - beforeRetry.render === 4
                ? 'PASS'
                : 'FAIL',
    });
    // A real ready field must be usable, not merely a native compilation completion.
    const t = gpu.createTexture({
            size: [64, 64],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        }),
        read = gpu.createBuffer({ size: 64 * 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        b.value.stepAndDraw({ dt: 1 / 60 }, { texture: t, links: false, gain: 2, pointSize: 6 });
        const enc = gpu.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: t },
            { buffer: read, bytesPerRow: 256, rowsPerImage: 64 },
            { width: 64, height: 64, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const bytes = new Uint8Array(read.getMappedRange());
        let bright = 0;
        for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 2] > 30) bright++;
        rows.push({ name: 'actual ready field renders', bright, status: bright > 0 ? 'PASS' : 'FAIL' });
    } finally {
        read.destroy();
        t.destroy();
    }
    // Device loss is a terminal event while another target is still blocked on native compilation.
    for (const p of leaked) p.dispose();
    leaked.length = 0;
    gate = new Promise((r) => {
        openGate = r;
    });
    const beforeLost = counts(),
        g = terminal(create({ format: 'bgra8unorm-srgb' }));
    await frame();
    gpu.destroy();
    await gpu.lost;
    await frame();
    const whileBlocked = { state: g.state, notifications: g.notifications, counts: counts() };
    openGate();
    await g.eventual;
    rows.push({
        name: 'device lost while native compilation withheld',
        whileBlocked,
        after: { state: g.state, notifications: g.notifications, counts: counts() },
        status:
            whileBlocked.state === 'failed' &&
            whileBlocked.notifications === 1 &&
            g.state === 'failed' &&
            g.notifications === 1 &&
            beforeLost.buffers === counters.buffers
                ? 'PASS'
                : 'FAIL',
    });
    window.ktxReceipt = { backend: 'webgpu', rows };
} catch (error) {
    window.ktxError = error.stack || String(error);
    window.ktxReceipt = { backend: 'webgpu', rows, failed: true };
} finally {
    openGate();
    for (const p of leaked) p.dispose();
    await app.close();
}
