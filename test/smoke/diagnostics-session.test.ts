import { TextDecoder, TextEncoder } from 'util';
Object.assign(globalThis, { TextDecoder, TextEncoder });
import { createAirApp, Director, director, Scene, type AirApp } from '../../src';
import { createAirDiagnosticsSession } from '../../tools/debug/diagnostics';

let app: AirApp;
let diagnostics: ReturnType<typeof createAirDiagnosticsSession>;

beforeAll(async () => {
    document.body.innerHTML = '<div id="GameDiv"><canvas id="GameCanvas"></canvas></div>';
    app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    app.run(new Scene('diagnostics'));
});
beforeEach(() => {
    diagnostics = createAirDiagnosticsSession({ app });
});
afterEach(() => {
    diagnostics.close();
    Reflect.deleteProperty(director.root!.device, 'gl');
    jest.restoreAllMocks();
});

function frame() {
    for (const event of [
        Director.EVENT_BEGIN_FRAME,
        Director.EVENT_BEFORE_DRAW,
        Director.EVENT_AFTER_DRAW,
        Director.EVENT_END_FRAME,
    ])
        director.emit(event);
}

test('reports only complete frames and distinguishes unsupported GPU timing from zero', async () => {
    const pending = diagnostics.profile({ frames: 2 });
    director.emit(Director.EVENT_AFTER_DRAW);
    frame();
    frame();
    const result = await pending;
    expect(result.cpuMs.count).toBe(2);
    expect(result.intervalMs.count).toBe(1);
    expect(result.gpuMs).toEqual({ count: 0, p50: null, p95: null, p99: null });
    expect(result.gpuStatus).toBe('unavailable');
    expect(JSON.parse(diagnostics.exportJSON())).toMatchObject({ scene: { name: 'diagnostics' }, profile: result });
    app.run(new Scene('next'));
    expect(JSON.parse(diagnostics.exportJSON()).profile).toBeNull();
});

test('attributes disjoint and successful queries to their own frames, cleaning every handle', async () => {
    let disjoint = false;
    let active: { ns: number } | null = null;
    const gl = {
        getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
        isContextLost: () => false,
        getParameter: () => disjoint,
        getQuery: () => active,
        createQuery: () => ({ ns: 2500000 }),
        beginQuery: (_: number, query: { ns: number }) => (active = query),
        endQuery: () => (active = null),
        QUERY_RESULT_AVAILABLE: 3,
        getQueryParameter: (query: { ns: number }, parameter: number) => (parameter === 3 ? true : query.ns),
        deleteQuery: jest.fn(),
    };
    Object.defineProperty(director.root!.device, 'gl', { value: gl, configurable: true });
    jest.spyOn(director, 'getTotalFrames').mockReturnValueOnce(11).mockReturnValueOnce(12).mockReturnValueOnce(13);
    const pending = diagnostics.profile({ frames: 3 });
    frame();
    disjoint = true;
    frame();
    disjoint = false;
    frame();
    const result = await pending;
    expect(result.gpuStatus).toBe('partial');
    expect(result.gpuReasons).toEqual(['timer-disjoint']);
    const budget = diagnostics.analyzeBudget({ targetFPS: 60, maxDraws: 0 });
    expect(budget.checks).toContainEqual(
        expect.objectContaining({ metric: 'gpuP95Ms', state: 'unavailable', value: null }),
    );
    expect(() => diagnostics.analyzeBudget({ targetFPS: 0 })).toThrow(RangeError);
    expect(result.samples.map((s) => [s.frame, s.gpuMs])).toEqual([
        [11, null],
        [12, null],
        [13, 2.5],
    ]);
    expect(gl.deleteQuery).toHaveBeenCalledTimes(2);
    expect(active).toBeNull();
});

test('aborting allows retry, closing rejects pending work and prevents reuse', async () => {
    const controller = new AbortController();
    const first = diagnostics.profile({ frames: 1, signal: controller.signal });
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = diagnostics.profile({ frames: 1, gpu: false });
    frame();
    await expect(second).resolves.toMatchObject({ gpuStatus: 'disabled' });
    const final = diagnostics.profile();
    const queues = diagnostics.captureQueues();
    director.emit(Director.EVENT_BEGIN_FRAME);
    diagnostics.close();
    diagnostics.close();
    await expect(final).rejects.toMatchObject({ name: 'AbortError' });
    await expect(queues).rejects.toMatchObject({ name: 'AbortError' });
    await expect(diagnostics.profile()).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
});
