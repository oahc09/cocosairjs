import { makeTranslator } from './translator.mjs';
const variants = [
    { stage: 'vertex', source: '#version 450\nlayout(location=0) in vec3 pos;void main(){gl_Position=vec4(pos,1.0);}' },
    {
        stage: 'fragment',
        source: '#version 450\nlayout(location=0) out vec4 frag;void main(){frag=vec4(0.1,0.2,0.3,1.0);}',
    },
];
const expectedWgsl = [
    '632e8a22f42de77fcef97e06c16e7af232ab344063285a0d251f7dad1c845d81',
    '8bde71c198a32a24edfdea21e9696849d002352433ede74c6dcbb9db6b5e4053',
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (ok, message) => {
    if (!ok) throw Error(message);
};
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
const pending = new Map();
let id = 0,
    stopped = false,
    lateMessages = 0;
let readyResolve, readyReject, readyTimer;
const ready = new Promise((res, rej) => {
    readyResolve = res;
    readyReject = rej;
    readyTimer = setTimeout(() => rej(Error('Worker init timeout')), 60000);
});
function finishReady(error) {
    clearTimeout(readyTimer);
    if (error) readyReject(error);
    else readyResolve();
}
function settle(key, error, value) {
    const job = pending.get(key);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(key);
    if (error) job.reject(error);
    else job.resolve(value);
}
worker.addEventListener('message', ({ data }) => {
    if (stopped) {
        lateMessages++;
        return;
    }
    if (data.ready || data.fatal) {
        finishReady(data.fatal ? Error(data.fatal) : undefined);
        return;
    }
    if (data.started) {
        pending.get(data.id)?.started();
        return;
    }
    settle(data.id, data.error ? Error(data.error) : undefined, data.hashes);
});
worker.addEventListener('error', (event) => {
    const error = Error(event.message || 'Worker error');
    finishReady(error);
    for (const key of pending.keys()) settle(key, error);
});
function request(input, holdReplyMs = 0) {
    if (stopped) throw Error('Worker terminated');
    const key = ++id;
    let started;
    const startedPromise = new Promise((resolve) => {
        started = resolve;
    });
    const result = new Promise((resolve, reject) => {
        const timer = setTimeout(() => settle(key, Error('Worker request timeout')), 60000);
        pending.set(key, { resolve, reject, timer, started });
    });
    worker.postMessage({ id: key, variants: input, holdReplyMs });
    return { started: startedPromise, result };
}
function terminate() {
    stopped = true;
    worker.terminate();
    for (const key of pending.keys()) settle(key, new DOMException('Worker terminated', 'AbortError'));
}
async function run() {
    try {
        await ready;
        const translate = await makeTranslator();
        const direct = [];
        for (const variant of variants) direct.push(await translate(variant));
        assert(
            equal(
                direct.map((v) => v.wgsl),
                expectedWgsl,
            ),
            'Pinned WGSL hashes changed',
        );
        let ticks = 0,
            timer;
        const start = performance.now();
        let off;
        try {
            timer = setInterval(() => {
                ticks++;
            }, 0);
            off = await request(variants).result;
        } finally {
            clearInterval(timer);
        }
        const workerElapsedMs = performance.now() - start;
        assert(equal(direct, off), 'Main/Module Worker SPIR-V or WGSL mismatch');
        let badError;
        try {
            await request([{ stage: 'fragment', source: '#version 450\nthis is invalid GLSL' }]).result;
        } catch (error) {
            badError = String(error);
        }
        assert(badError && !badError.includes('timeout'), 'Invalid shader did not reject normally');
        const recovered = await request([variants[1]]).result;
        assert(equal(recovered, [direct[1]]), 'Worker did not recover after bad GLSL');
        const cancel = request([variants[0]], 500);
        const cancellation = cancel.result.then(
            () => 'completed',
            (error) => error.name,
        );
        await Promise.race([
            cancel.started,
            cancellation.then((state) => {
                throw Error('No started message before cancellation: ' + state);
            }),
        ]);
        terminate();
        assert((await cancellation) === 'AbortError', 'Pending request was not cancelled');
        assert(pending.size === 0, 'Request leak');
        await sleep(700);
        assert(lateMessages === 0, 'Unexpected reply after terminate');
        return {
            status: 'PASS',
            direct,
            worker: off,
            badError,
            recovered,
            cancellation: 'AbortError',
            lateMessages,
            ticks,
            workerElapsedMs,
            note: 'Static same-origin module Worker; terminate pending request with deliberate reply hold. Not proof of interrupting a specific WASM instruction, engine integration, or GPU performance.',
        };
    } finally {
        if (!stopped) terminate();
    }
}
try {
    globalThis.probeResult = await run();
} catch (error) {
    globalThis.probeResult = { status: 'FAIL', error: String(error), stack: error.stack };
}
document.querySelector('#result').textContent = JSON.stringify(globalThis.probeResult, null, 2);
