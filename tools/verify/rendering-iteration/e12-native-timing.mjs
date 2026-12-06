import * as m from '/build/cocosair.module.js';

const SAMPLE_COUNT = 600;
const MAX_PENDING_QUERIES = 64;

export function attach(app, pose, toggle) {
    const { director, Director } = m;
    let phase = 0;
    let frame = 0;
    let updateBeginMs;
    let traceFrames = false;
    const before = () => {
        updateBeginMs = performance.now();
        if (traceFrames) performance.mark(`e12:update:${frame + 1}`);
        pose?.(phase++);
    };
    const drawn = () => frame++;
    director.on(Director.EVENT_BEFORE_UPDATE, before);
    director.on(Director.EVENT_AFTER_DRAW, drawn);
    window.e12 = {
        size: () => [app.canvas.width, app.canvas.height, devicePixelRatio],
        toggle,
        async warmup() {
            const end = frame + 60;
            while (frame < end) await new Promise((resolve) => requestAnimationFrame(resolve));
        },
        measure(trace = false) {
            traceFrames = trace;
            const gl = app.canvas.getContext('webgl2');
            const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
            const frames = [];
            const pending = [];
            let current;
            let lastDrawEndMs;
            let disjoint = 0;

            const clearPending = (status) => {
                for (const { query, row } of pending.splice(0)) {
                    row.gpuStatus = status;
                    gl.deleteQuery(query);
                }
            };
            const poll = () => {
                if (!timer) return;
                if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
                    clearPending('disjoint');
                    disjoint++;
                    return;
                }
                for (const { query, row } of pending) {
                    if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
                    row.gpuElapsedMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
                    row.gpuStatus = 'ready';
                    row.gpuResolvedAtFrameId = frame;
                    gl.deleteQuery(query);
                }
                while (pending[0]?.row.gpuStatus === 'ready') pending.shift();
            };
            const begin = () => {
                const drawBeginMs = performance.now();
                poll();
                const query = timer && pending.length < MAX_PENDING_QUERIES ? gl.createQuery() : null;
                if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
                current = {
                    query,
                    row: {
                        frameId: frame + 1,
                        poseIndex: pose ? phase - 1 : null,
                        updateBeginMs,
                        drawBeginMs,
                        gpuElapsedMs: null,
                        gpuStatus: query ? 'pending' : timer ? 'unavailable' : 'unsupported',
                    },
                };
                if (traceFrames) performance.mark(`e12:draw-begin:${current.row.frameId}`);
            };
            return new Promise((resolve) => {
                const end = () => {
                    const drawEndMs = performance.now();
                    const { query, row } = current;
                    if (traceFrames) performance.mark(`e12:draw-end:${row.frameId}`);
                    row.drawEndMs = drawEndMs;
                    row.cpuSubmitMs = drawEndMs - row.drawBeginMs;
                    row.intervalMs = lastDrawEndMs === undefined ? null : drawEndMs - lastDrawEndMs;
                    row.idleBeforeUpdateMs = lastDrawEndMs === undefined ? null : row.updateBeginMs - lastDrawEndMs;
                    if (query) {
                        gl.endQuery(timer.TIME_ELAPSED_EXT);
                        pending.push({ query, row });
                    }
                    if (row.intervalMs !== null) frames.push(row);
                    lastDrawEndMs = drawEndMs;
                    if (frames.length < SAMPLE_COUNT) return;
                    director.off(Director.EVENT_BEFORE_DRAW, begin);
                    director.off(Director.EVENT_AFTER_DRAW, end);
                    traceFrames = false;
                    requestAnimationFrame(() => {
                        poll();
                        const unread = pending.length;
                        clearPending('unread');
                        resolve({
                            frames,
                            intervals: frames.map((f) => f.intervalMs),
                            cpu: frames.map((f) => f.cpuSubmitMs),
                            gpu: frames.filter((f) => f.gpuStatus === 'ready').map((f) => f.gpuElapsedMs),
                            unread,
                            disjoint,
                            querySupported: !!timer,
                            glError: gl.getError(),
                        });
                    });
                };
                director.on(Director.EVENT_BEFORE_DRAW, begin);
                director.on(Director.EVENT_AFTER_DRAW, end);
            });
        },
        memory() {
            const { bufferSize, textureSize } = director.root.device.memoryStatus;
            return { bufferSize, textureSize };
        },
        async close() {
            director.off(Director.EVENT_BEFORE_UPDATE, before);
            director.off(Director.EVENT_AFTER_DRAW, drawn);
            return app.close();
        },
    };
}
