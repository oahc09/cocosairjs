import { createAirAssetPacks } from '../../src/air/assets/asset-packs';
import { createAirGameManifest } from '../../src/air/assets/game-manifest';
import { createAssetStream } from '../../tools/recipes/asset-stream';

function fixture() {
    const manifest = createAirGameManifest({
        version: 1,
        assets: ['image', 'model'].map((id, index) => ({
            id,
            path: id + '.bin',
            pack: id,
            bytes: 1,
            sha256: '0'.repeat(64),
            dependencies: index ? ['image'] : [],
            license: 'MIT',
        })),
    });
    const verify = jest.spyOn(manifest, 'verify').mockImplementation(async (_, bytes) => bytes.slice());
    const fetcher = jest.fn(async (_: string, options: RequestInit) => {
        if (options.signal?.aborted) throw Error('aborted');
        return { ok: true, arrayBuffer: async () => new Uint8Array([42]).buffer };
    });
    const packs = createAirAssetPacks({
        manifest,
        baseURL: 'https://example.test/assets',
        concurrency: 1,
        maxBytes: 1,
        fetcher: fetcher as unknown as typeof fetch,
    });
    return { packs, fetcher, verify };
}

test('leaving a streaming zone during preparation retires the late asset without mounting it', async () => {
    const { packs } = fixture();
    let finish!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
        entered = resolve;
    });
    const pending = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const dispose = jest.fn(),
        mount = jest.fn(),
        error = jest.fn();
    const stream = createAssetStream(
        packs,
        [
            {
                pack: 'image',
                center: [0, 0, 0],
                enter: 3,
                leave: 5,
                async prepare() {
                    entered();
                    await pending;
                    return { dispose, mount };
                },
            },
        ],
        error,
    );
    stream.update(1, 0, 0);
    await ready;
    stream.update(4, 0, 0);
    expect(stream.size).toBe(1);
    stream.update(6, 0, 0);
    finish();
    await stream.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mount).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(packs.stats.leases).toBe(0);
    packs.dispose();
});

test('packs share dependencies, protect leased bytes and trim the oldest idle data', async () => {
    const { packs, fetcher } = fixture();
    const [a, b] = await Promise.all([packs.loadPack('model'), packs.acquire(['image'])]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(a.assets.map((x) => x.id)).toEqual(['image', 'model']);
    a.bytes('image')[0] = 0;
    expect(b.bytes('image')[0]).toBe(42);
    a.release();
    a.release();
    expect(packs.stats.bytes).toBe(1);
    b.release();
    const next = await packs.loadPack('image');
    expect(fetcher).toHaveBeenCalledTimes(2);
    packs.dispose();
    expect(packs.stats.bytes).toBe(0);
    expect(() => next.bytes('image')).toThrow(/not held/);
});

test('one cancelled waiter cannot retire another and failed verification is retriable', async () => {
    const { packs, verify, fetcher } = fixture();
    const cancel = new AbortController();
    const first = packs.loadPack('image', cancel.signal);
    const second = packs.acquire(['image']);
    cancel.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    (await second).release();
    expect(fetcher.mock.calls[0][1].signal?.aborted).toBe(false);
    packs.trim();
    verify.mockRejectedValueOnce(Error('bad bytes'));
    await expect(packs.loadPack('image')).rejects.toThrow('bad bytes');
    expect((await packs.loadPack('image')).bytes('image')[0]).toBe(42);
    packs.dispose();
});
