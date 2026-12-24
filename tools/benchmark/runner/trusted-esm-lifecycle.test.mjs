import test from 'node:test';
import assert from 'node:assert/strict';
import { startTrustedEsmModule } from './trusted-esm-lifecycle.mjs';

const canvas = () => ({
    getContext() {
        return null;
    },
});
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => {
        resolve = a;
        reject = b;
    });
    return { promise, resolve, reject };
};
test('real reviewed ESM namespace receives only its canvas and signal; no framework globals', async () => {
    const source =
        'export default function({canvas,signal}){canvas.sawSignal=signal;canvas.receivedThis=this;canvas.mounted=true;return ()=>{canvas.mounted=false;};}';
    const module = await import('data:text/javascript,' + encodeURIComponent(source));
    const target = canvas();
    const runner = startTrustedEsmModule({ canvas: target, entryModule: module });
    assert.deepEqual(await runner.ready, { status: 'ready' });
    assert.equal(target.sawSignal, runner.signal);
    assert.equal(target.receivedThis, undefined);
    assert.equal(target.mounted, true);
    await runner.stop();
    assert.equal(runner.signal.aborted, true);
    assert.equal(target.mounted, false);
});
test('stop before initialization starts is cancelled without invoking the module', async () => {
    let calls = 0;
    const runner = startTrustedEsmModule({
        canvas: canvas(),
        entryModule: {
            default: () => {
                calls++;
            },
        },
    });
    await runner.stop();
    assert.equal(calls, 0);
    assert.deepEqual(await runner.ready, { status: 'cancelled' });
});
test('stop during initialization waits for late async cleanup exactly once', async () => {
    const started = deferred(),
        initialized = deferred(),
        cleaned = deferred();
    let cleanupCalls = 0;
    const runner = startTrustedEsmModule({
        canvas: canvas(),
        entryModule: {
            default: ({ signal }) => {
                assert.equal(signal.aborted, false);
                started.resolve();
                return initialized.promise;
            },
        },
    });
    await started.promise;
    const first = runner.stop(),
        second = runner.stop();
    assert.equal(first, second);
    assert.equal(runner.signal.aborted, true);
    initialized.resolve(async () => {
        cleanupCalls++;
        await cleaned.promise;
    });
    assert.deepEqual(await runner.ready, { status: 'cancelled' });
    cleaned.resolve();
    await Promise.all([first, second]);
    assert.equal(cleanupCalls, 1);
});
test('reentrant Stop from abort listener shares identity and still cleans only once', async () => {
    let returned,
        called = 0;
    const runner = startTrustedEsmModule({
        canvas: canvas(),
        entryModule: {
            default: ({ signal }) => {
                signal.addEventListener(
                    'abort',
                    () => {
                        returned = runner.stop();
                    },
                    { once: true },
                );
                return () => {
                    called++;
                };
            },
        },
    });
    await runner.ready;
    const stopped = runner.stop();
    assert.equal(stopped, returned);
    await stopped;
    assert.equal(called, 1);
});
test('entry and cleanup contracts reject invalid outputs; cleanup failure is not hidden', async () => {
    assert.throws(() => startTrustedEsmModule({ canvas: canvas(), entryModule: {} }), /default function/);
    const invalid = startTrustedEsmModule({ canvas: canvas(), entryModule: { default: () => ({}) } });
    await assert.rejects(invalid.ready, /cleanup function/);
    await assert.rejects(invalid.stop(), /cleanup function/);
    const faulty = startTrustedEsmModule({
        canvas: canvas(),
        entryModule: {
            default: () => async () => {
                throw Error('cleanup failed');
            },
        },
    });
    await faulty.ready;
    const dispose = faulty.stop();
    assert.equal(dispose, faulty.stop());
    await assert.rejects(dispose, /cleanup failed/);
});
test('abort-aware async initialization rejects with exact abort reason, reports cancelled', async () => {
    const started = deferred();
    const runner = startTrustedEsmModule({
        canvas: canvas(),
        entryModule: {
            default: ({ signal }) => {
                started.resolve();
                return new Promise((_, reject) =>
                    signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
                );
            },
        },
    });
    await started.promise;
    await runner.stop();
    assert.deepEqual(await runner.ready, { status: 'cancelled' });
});
