// Observe the exact PSO/IA/binding tuple arriving at normal WebGPU bindStates.
// This is a discovery-frame/replay proof, NOT a claim of cold-scene first-frame gating.
export function installPsoProbe(device) {
    const native = device.nativeDevice;
    const validationErrors = [];
    const onValidationError = (event) =>
        validationErrors.push({
            stage,
            name: event.error?.constructor?.name,
            message: String(event.error?.message || event.error),
        });
    native.addEventListener('uncapturederror', onValidationError);
    const restorers = [],
        requests = [],
        draws = [],
        uses = [],
        controls = [];
    const ids = new WeakMap();
    let nextId = 0,
        stage = 'setup',
        packets = new Map(),
        nextFault,
        onNativeStart;
    const id = (value) => {
        if (!value) return null;
        if (typeof value !== 'object' && typeof value !== 'function') return String(value);
        if (!ids.has(value)) ids.set(value, ++nextId);
        return ids.get(value);
    };
    const nameOf = (descriptor) => descriptor?.vertex?.module?.label || '';
    const selected = (name) =>
        name.includes('air-gltf-standard|air-gltf-template|') &&
        (name.includes('shadow-caster') || name.includes('standard-vs|standard-fs')) &&
        !name.includes('CC_FORWARD_ADD1');
    const wrap = (object, method, fn) => {
        const original = object[method];
        if (typeof original !== 'function') throw Error('Native method unavailable: ' + method);
        object[method] = function (...args) {
            return fn.call(this, original, args);
        };
        restorers.push(() => (object[method] = original));
    };
    const nativeCalls = [];
    const describe = (descriptor) => ({
        name: nameOf(descriptor),
        layout: id(descriptor.layout),
        vertexModule: id(descriptor.vertex?.module),
        fragmentModule: id(descriptor.fragment?.module),
        vertexEntry: descriptor.vertex?.entryPoint,
        fragmentEntry: descriptor.fragment?.entryPoint,
        buffers: Array.from(
            descriptor.vertex?.buffers || [],
            (b) =>
                b && {
                    arrayStride: b.arrayStride,
                    stepMode: b.stepMode,
                    attributes: Array.from(b.attributes),
                },
        ),
        samples: descriptor.multisample?.count,
        targets: Array.from(
            descriptor.fragment?.targets || [],
            (t) => t && { format: t.format, blend: t.blend, writeMask: t.writeMask },
        ),
        depth: descriptor.depthStencil?.format,
        cull: descriptor.primitive?.cullMode,
    });
    wrap(native, 'createRenderPipeline', function (original, args) {
        const record = { stage, method: 'sync', ...describe(args[0]) };
        requests.push(record);
        const result = original.apply(this, args);
        record.pipeline = id(result);
        return result;
    });
    wrap(native, 'createRenderPipelineAsync', function (original, args) {
        const record = { stage, method: 'async', ...describe(args[0]) };
        requests.push(record);
        let desc = args[0];
        if (nextFault) {
            nextFault = false;
            desc = { ...desc, fragment: { ...desc.fragment, entryPoint: 'AIR_U02_intentionally_missing_entry' } };
            record.injectedEntryPoint = desc.fragment.entryPoint;
        }
        const promise = original.call(this, desc);
        nativeCalls.push(
            promise.then(
                (result) => {
                    record.terminal = 'resolved';
                    record.pipeline = id(result);
                },
                (error) => {
                    record.terminal = 'rejected';
                    record.error = { name: error.name, reason: error.reason, message: String(error.message || error) };
                },
            ),
        );
        const start = onNativeStart;
        onNativeStart = undefined;
        start?.();
        return promise;
    });
    const renderEncoder = globalThis.GPURenderPassEncoder?.prototype;
    if (!renderEncoder) throw Error('Actual GPURenderPassEncoder unavailable');
    wrap(renderEncoder, 'setPipeline', function (original, args) {
        const result = original.apply(this, args);
        uses.push({ stage, pipeline: id(args[0]) });
        return result;
    });
    wrap(device, 'createPipelineState', function (original, args) {
        const pso = original.apply(this, args),
            name = pso.shader?.name || '';
        if (!selected(name)) return pso;
        if (typeof pso.prepareAsync !== 'function') throw Error('Candidate PSO lacks prepareAsync');
        const sources = new Array(3);
        const seen = new Set();
        wrap(pso, 'prepareDescriptorSet', function (originalSet, argsSet) {
            const [i, source] = argsSet;
            sources[i] = source;
            seen.add(i);
            return originalSet.apply(this, argsSet);
        });
        wrap(pso, 'prepare', function (originalPrepare, argsPrepare) {
            const ia = argsPrepare[0];
            const result = originalPrepare.apply(this, argsPrepare);
            const pipeline = pso.gpuPipelineState.nativePipeline;
            if (stage.startsWith('discover:')) {
                if (seen.size !== 3) throw Error('Actual bindStates did not project all three sets');
                packets.set(pso, {
                    pso,
                    name,
                    ia,
                    sources: sources.slice(),
                    sampleCount: ia.samples,
                    initialPipeline: pipeline,
                });
            }
            draws.push({
                stage,
                name,
                pso: id(pso),
                pipeline: id(pipeline),
                samples: ia?.samples,
                seenSets: seen.size,
            });
            return result;
        });
        return pso;
    });
    const check = (condition, message) => {
        if (!condition) throw Error(message);
    };
    const terminal = (promise) =>
        promise.then(
            (value) => ({ status: 'resolved', value }),
            (error) => ({
                status: 'rejected',
                name: error.name,
                code: error.code,
                message: String(error.message || error),
            }),
        );
    const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    return {
        requests,
        draws,
        uses,
        controls,
        validationErrors,
        discovery(label) {
            stage = 'discover:' + label;
            packets = new Map();
        },
        async prepareReplay(label, before, step, read, capture) {
            const p = [...packets.values()];
            const shadow = p.find((x) => x.name.includes('shadow-caster'));
            const color = p.find((x) => x.name.includes('standard-vs|standard-fs'));
            check(shadow && color, 'Missing actual shadow/color draw packets: ' + p.map((x) => x.name));
            const report = { label, packets: [], controls: [], sameFrameBytes: false };
            controls.push(report);
            for (const packet of [shadow, color]) {
                const { pso, ia, sources, name, initialPipeline, sampleCount } = packet;
                check(ia.samples === sampleCount, 'Actual IA sample count changed before preparation');
                const desc = pso.gpuPipelineState.pipelineState;
                // Keep actual shader and target descriptor from the real normal packet.
                report.packets.push({
                    pso: id(pso),
                    name,
                    initial: id(initialPipeline),
                    descriptor: describe(desc),
                    sourceIds: sources.map(id),
                });
                if (packet === color) {
                    // Deliberate invalid entrypoint reaches the real native async driver;
                    // never replace native failure with a simulated rejected promise.
                    stage = 'native-invalid:' + label;
                    nextFault = true;
                    const failed = await terminal(pso.prepareAsync(ia, sources));
                    check(
                        failed.status === 'rejected' && failed.message,
                        'Native invalid entrypoint unexpectedly prepared',
                    );
                    check(
                        pso.gpuPipelineState.nativePipeline === initialPipeline,
                        'Failed prep replaced prior valid PSO',
                    );
                    const invalid = requests.find((r) => r.stage === stage && r.injectedEntryPoint);
                    check(invalid?.terminal === 'rejected', 'Real native rejection was not observed');
                    report.controls.push({ kind: 'native-invalid-retry', failure: failed, published: false });
                    stage = 'all-cancel:' + label;
                    const every = new AbortController();
                    onNativeStart = () => every.abort();
                    const abandoned = await terminal(pso.prepareAsync(ia, sources, every.signal));
                    check(
                        abandoned.status === 'rejected' && abandoned.name === 'AbortError',
                        'All-cancel owner did not abort',
                    );
                    check(
                        pso.gpuPipelineState.nativePipeline === initialPipeline,
                        'Cancelled prep published before retry',
                    );
                    report.controls.push({ kind: 'all-cancel', abandoned, validSlotRetained: true });
                }
                stage = 'shared-valid:' + label + ':' + (packet === shadow ? 'shadow' : 'color');
                const controller = new AbortController();
                const callsBefore = requests.length;
                onNativeStart = () => controller.abort();
                const a = terminal(pso.prepareAsync(ia, sources, controller.signal));
                const b = terminal(pso.prepareAsync(ia, sources));
                const [cancelled, survived] = await Promise.all([a, b]);
                check(
                    cancelled.status === 'rejected' && cancelled.name === 'AbortError',
                    'Cancelled subscriber did not reject',
                );
                check(
                    survived.status === 'resolved',
                    'Surviving native subscriber failed: ' + JSON.stringify(survived),
                );
                check(
                    survived.value === pso.gpuPipelineState.nativePipeline,
                    'Native pipeline not published in real draw cache',
                );
                const created = requests.slice(callsBefore).filter((r) => r.method === 'async');
                check(created.length === 1, 'Same exact key did not dedupe actual driver creation');
                check(
                    created[0].terminal === 'resolved' && created[0].pipeline === id(survived.value),
                    'Native pipeline result identity mismatch',
                );
                packet.prepared = id(survived.value);
                report.controls.push({
                    kind: 'shared-valid',
                    name,
                    cancelled,
                    nativeRequests: created.length,
                    pipeline: packet.prepared,
                });
                // The same effective key must be an actual backend ready hit.
                const cached = await pso.prepareAsync(ia, sources);
                check(
                    cached === survived.value &&
                        requests.slice(callsBefore).filter((r) => r.method === 'async').length === 1,
                    'Warm readiness did not reuse driver result',
                );
            }
            await Promise.all(nativeCalls);
            check(
                shadow.pso.gpuPipelineState.nativePipeline &&
                    id(shadow.pso.gpuPipelineState.nativePipeline) === shadow.prepared,
                'Shadow slot stale',
            );
            check(
                color.pso.gpuPipelineState.nativePipeline &&
                    id(color.pso.gpuPipelineState.nativePipeline) === color.prepared,
                'Late cancelled/native rejected job overwrote new owner',
            );
            stage = 'replay:' + label;
            await step();
            const after = await read();
            capture(after);
            report.sameFrameBytes = sameBytes(before, after);
            check(report.sameFrameBytes, 'Prepared same-recipe native pixels changed');
            const subsequent = draws.filter((d) => d.stage === stage);
            report.use = [shadow, color].map((packet) => ({
                name: packet.name,
                pso: id(packet.pso),
                prepared: packet.prepared,
                normalDraw: subsequent.some((d) => d.pso === id(packet.pso) && d.pipeline === packet.prepared),
                nativeSetPipeline: uses.some((u) => u.stage === stage && u.pipeline === packet.prepared),
                synchronousCreations: requests.filter(
                    (r) => r.stage === stage && r.method === 'sync' && r.name.startsWith(packet.name),
                ).length,
            }));
            for (const row of report.use)
                check(
                    row.normalDraw && row.nativeSetPipeline && row.synchronousCreations === 0,
                    'Actual normal draw did not reuse prepared native pipeline: ' + JSON.stringify(row),
                );
            stage = 'after:' + label;
        },
        mark(label) {
            stage = label;
        },
        async close() {
            await Promise.all(nativeCalls);
            native.removeEventListener('uncapturederror', onValidationError);
            for (const undo of restorers.reverse()) undo();
        },
    };
}
