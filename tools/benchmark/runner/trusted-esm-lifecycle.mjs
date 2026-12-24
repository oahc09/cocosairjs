// Experimental lifecycle primitive for a pre-imported, reviewed local ESM module.
// Not a sandbox: caller must keep the existing module resolution and host isolation.
// The module owns canvas rendering; no engine globals, FPS or GPU capability claims.
export function startTrustedEsmModule({ canvas, entryModule }) {
    if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('A canvas is required');
    if (!entryModule || typeof entryModule.default !== 'function') {
        throw new TypeError('The ESM entry must export a default function');
    }
    const mount = entryModule.default;
    const controller = new AbortController();
    const { signal } = controller;
    const initialize = Promise.resolve().then(async () => {
        signal.throwIfAborted();
        const cleanup = await mount({ canvas, signal });
        if (cleanup !== undefined && typeof cleanup !== 'function') {
            throw new TypeError('The ESM entry must return a cleanup function or undefined');
        }
        return cleanup;
    });
    const ready = initialize.then(
        () => ({ status: signal.aborted ? 'cancelled' : 'ready' }),
        (error) => {
            if (signal.aborted && error === signal.reason) return { status: 'cancelled' };
            throw error;
        },
    );
    // The caller still receives a rejecting ready promise, but Stop may be requested
    // before a consumer awaits it. Avoid an unhandled rejection in that interval.
    ready.catch(() => {});
    let disposal;
    function stop() {
        if (!disposal) {
            // Publish the shared promise before dispatching abort (callbacks can re-enter Stop).
            disposal = initialize.then(
                async (cleanup) => {
                    await cleanup?.();
                },
                (error) => {
                    if (!(signal.aborted && error === signal.reason)) throw error;
                },
            );
            controller.abort();
        }
        return disposal;
    }
    return { ready, stop, signal };
}
