/** Optional browser diagnostics. Director intervals do not measure compositor presentation. */
import { director, Director, type AirApp } from 'cocosair';
import { DrawTimer } from '../../src/air/rendering/draw-timer';

export interface FrameProfileOptions {
    frames?: number;
    gpu?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
}

export interface FrameSample {
    frame: number;
    intervalMs: number | null;
    cpuMs: number;
    drawCpuMs: number;
    gpuMs: number | null;
    draws: number;
    triangles: number;
    instances: number;
    /** Device counters, not physical GPU memory usage. */
    textureBytes: number;
    bufferBytes: number;
}

function distribution(values: (number | null)[]) {
    const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
    const rank = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
    return { count: sorted.length, p50: rank(0.5), p95: rank(0.95), p99: rank(0.99) };
}

export interface FrameProfile {
    samples: FrameSample[];
    cpuMs: ReturnType<typeof distribution>;
    drawCpuMs: ReturnType<typeof distribution>;
    intervalMs: ReturnType<typeof distribution>;
    gpuMs: ReturnType<typeof distribution>;
    gpuStatus: 'disabled' | 'unavailable' | 'partial' | 'complete';
    gpuReasons: string[];
}

export async function profileFrames(
    app: AirApp,
    options: FrameProfileOptions,
    lifetime: AbortSignal,
): Promise<FrameProfile> {
    const { frames = 300, gpu = true, timeoutMs = 30000, signal } = options;
    if (!Number.isSafeInteger(frames) || frames < 1 || frames > 10000) throw RangeError('frames must be 1..10000');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw RangeError('Invalid timeoutMs');
    const scene = app.getScene();
    const device = director.root?.device;
    if (!scene || !device) throw Error('Profiling requires a running scene');
    if (signal?.aborted || lifetime.aborted) throw new DOMException('Profile cancelled', 'AbortError');
    const timer = gpu ? new DrawTimer((device as { gl?: WebGL2RenderingContext }).gl) : null;
    const samples: FrameSample[] = [];
    let start: number | null = null;
    let previous: number | null = null;
    let draw: number | null = null;
    let sample: FrameSample | null = null;
    await new Promise<void>((resolve, reject) => {
        let pollId: ReturnType<typeof setTimeout>;
        let drainStart = 0;
        function finish(error?: Error) {
            clearTimeout(deadline);
            clearTimeout(pollId);
            director.off(Director.EVENT_BEGIN_FRAME, begin);
            director.off(Director.EVENT_BEFORE_DRAW, beforeDraw);
            director.off(Director.EVENT_AFTER_DRAW, afterDraw);
            director.off(Director.EVENT_END_FRAME, end);
            signal?.removeEventListener('abort', cancel);
            lifetime.removeEventListener('abort', cancel);
            unsubscribe?.();
            timer?.dispose();
            if (error) reject(error);
            else resolve();
        }
        function cancel() {
            finish(new DOMException('Profile cancelled', 'AbortError'));
        }
        function begin() {
            if (samples.length === frames) return;
            if (start !== null || app.getScene() !== scene) return finish(Error('Frame interrupted or scene changed'));
            start = performance.now();
        }
        function beforeDraw() {
            if (start === null) return;
            timer?.begin();
            draw = performance.now();
        }
        function afterDraw() {
            if (start === null || draw === null) return;
            const drawCpuMs = performance.now() - draw;
            sample = {
                frame: director.getTotalFrames(),
                intervalMs: previous === null ? null : start - previous,
                cpuMs: 0,
                drawCpuMs,
                gpuMs: null,
                draws: device!.numDrawCalls,
                triangles: device!.numTris,
                instances: device!.numInstances,
                textureBytes: device!.memoryStatus.textureSize,
                bufferBytes: device!.memoryStatus.bufferSize,
            };
            const current = sample;
            timer?.end((ms) => {
                current.gpuMs = ms;
            });
        }
        function drain() {
            timer?.poll();
            if (!timer?.waiting) return finish();
            if (performance.now() - drainStart >= 1000) {
                timer.reasons.add('query-timeout');
                return finish();
            }
            pollId = setTimeout(drain, 8);
        }
        function end() {
            if (!sample || start === null) return;
            if (app.getScene() !== scene) return finish(Error('Scene changed during profile'));
            sample.cpuMs = performance.now() - start;
            samples.push(sample);
            previous = start;
            start = draw = sample = null;
            if (samples.length === frames) {
                drainStart = performance.now();
                drain();
            }
        }
        const deadline = setTimeout(() => finish(new DOMException('Profile timed out', 'TimeoutError')), timeoutMs);
        const unsubscribe = app.session?.onChange((state) => {
            if (!state.active) cancel();
        });
        signal?.addEventListener('abort', cancel, { once: true });
        lifetime.addEventListener('abort', cancel, { once: true });
        director.on(Director.EVENT_BEGIN_FRAME, begin);
        director.on(Director.EVENT_BEFORE_DRAW, beforeDraw);
        director.on(Director.EVENT_AFTER_DRAW, afterDraw);
        director.on(Director.EVENT_END_FRAME, end);
    });
    const gpuMs = distribution(samples.map((s) => s.gpuMs));
    return {
        samples,
        cpuMs: distribution(samples.map((s) => s.cpuMs)),
        drawCpuMs: distribution(samples.map((s) => s.drawCpuMs)),
        intervalMs: distribution(samples.map((s) => s.intervalMs)),
        gpuMs,
        gpuStatus: !gpu ? 'disabled' : !gpuMs.count ? 'unavailable' : gpuMs.count < frames ? 'partial' : 'complete',
        gpuReasons: timer ? Array.from(timer.reasons) : [],
    };
}
