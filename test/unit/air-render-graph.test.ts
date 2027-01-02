import * as targets from '../../src/air/rendering/render-target';
import { createAirRenderTargetPool } from '../../src/air/rendering/render-target-pool';
import { createAirRenderGraph } from '../../src/air/rendering/render-graph';

// CPU scheduling tests. Use a distinct framebuffer identity for each real allocation.
function fakeTargets() {
    return jest.spyOn(targets, 'createAirRenderTarget').mockImplementation((options) => {
        const info = { width: options.width, height: options.height, resolveRequired: options.samples === 4 };
        const fake = {
            info,
            renderTexture: {},
            resolve: jest.fn(),
            dispose: jest.fn(),
            resize(width: number, height: number) {
                if (width > 1024) throw Error('size limit');
                Object.assign(info, { width, height });
            },
        };
        return fake as unknown as targets.AirRenderTarget;
    });
}

afterEach(() => jest.restoreAllMocks());

test('target leases are exclusive, stale borrows expire, resize failures keep the cache usable', () => {
    const create = fakeTargets();
    const pool = createAirRenderTargetPool(1);
    const options = { width: 32, height: 16 };
    const first = pool.acquire(options);
    const framebuffer = first.target.renderTexture;
    const second = pool.acquire(options);
    expect(second.target.renderTexture).not.toBe(framebuffer);
    first.release();
    expect(() => pool.acquire({ ...options, width: 1025 })).toThrow('size limit');
    const resized = pool.acquire({ ...options, width: 64 });
    first.release();
    expect(() => first.target.info).toThrow('LEASE_RELEASED');
    expect(resized.target.renderTexture).toBe(framebuffer);
    expect(resized.target.info.width).toBe(64);
    resized.release();
    second.release();
    expect(create.mock.results[0].value.dispose).toHaveBeenCalledTimes(1);
    const hdr = pool.acquire({ ...options, colorFormat: 'rgba16f' });
    expect(pool.stats).toMatchObject({ active: 1, idle: 1, created: 3, reused: 1 });
    pool.trim();
    expect(create.mock.results[1].value.dispose).toHaveBeenCalledTimes(1);
    pool.dispose();
    pool.dispose();
    expect(() => hdr.target.info).toThrow('LEASE_RELEASED');
    expect(create.mock.results[2].value.dispose).toHaveBeenCalledTimes(1);
});

test('a fork keeps a shared input alive through both readers and recycles it at its last use', () => {
    fakeTargets();
    const graph = createAirRenderGraph();
    const draws: string[] = [];
    let source: targets.AirRenderTarget['renderTexture'];
    graph.addPass({ name: 'unused', execute: () => draws.push('unused') });
    graph.addPass({
        name: 'final',
        reads: ['left', 'right'],
        execute({ output, read }) {
            expect(read('left').renderTexture).not.toBe(read('right').renderTexture);
            expect(output.renderTexture).toBe(source);
            draws.push('final');
        },
    });
    for (const name of ['left', 'right']) {
        graph.addPass({
            name,
            reads: ['source'],
            execute({ output, read }) {
                expect(read('source').renderTexture).toBe(source);
                expect(read('source').renderTexture).not.toBe(output.renderTexture);
                draws.push(name);
            },
        });
    }
    graph.addPass({
        name: 'source',
        execute({ output }) {
            source = output.renderTexture;
            draws.push('source');
        },
    });
    graph.compile(['final']).execute(32, 32);
    expect(draws).toEqual(['source', 'left', 'right', 'final']);
    expect(graph.plan?.culled).toEqual(['unused']);
    expect(graph.stats).toMatchObject({ active: 1, idle: 2, created: 3, reused: 1 });
    expect(() => graph.output('source')).toThrow('no completed output');
    const previous = graph.output('final');
    graph.compile(['left', 'right']).execute(64, 64);
    expect(() => previous.info).toThrow('LEASE_RELEASED');
    expect(graph.output('left').info.width).toBe(64);
    expect(graph.stats.active).toBe(2);
    graph.dispose();
    expect(graph.stats).toMatchObject({ active: 0, idle: 0, disposed: true });
});

test('invalid graphs fail before allocation and failed draws leave no partial outputs or leaked leases', () => {
    const create = fakeTargets();
    const pool = createAirRenderTargetPool();
    const graph = createAirRenderGraph(pool);
    graph.addPass({ name: 'a', reads: ['b'], execute() {} });
    expect(() => graph.compile(['a'])).toThrow('missing pass');
    graph.addPass({ name: 'b', reads: ['a'], execute() {} });
    expect(() => graph.compile(['a'])).toThrow('cycle');
    graph.dispose();
    expect(create).not.toHaveBeenCalled();

    const retry = createAirRenderGraph(pool);
    let valid = false;
    retry.addPass({ name: 'a', target: { samples: 4 }, execute() {} });
    retry
        .addPass({
            name: 'b',
            reads: ['a'],
            execute({ read }) {
                expect(create.mock.results[0].value.resolve).toHaveBeenCalled();
                if (!valid) read('undeclared');
            },
        })
        .compile(['b']);
    expect(() => retry.execute(16, 16)).toThrow('cannot read');
    expect(pool.stats.active).toBe(0);
    expect(() => retry.output('b')).toThrow('no completed output');
    valid = true;
    retry.execute(16, 16);
    expect(pool.stats).toMatchObject({ active: 1, created: 2 });
    retry.dispose();
    expect(pool.stats).toMatchObject({ active: 0, disposed: false });
    pool.dispose();
});
