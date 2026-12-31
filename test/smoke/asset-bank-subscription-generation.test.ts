import { Asset } from '../../src/cocos/asset/assets/asset';
import { assetManager } from '../../src/cocos/asset/asset-manager';
import { AssetBank } from '../../src/air/assets/asset-bank';

describe('AssetBank subscriber terminal states', () => {
    const url = '/asset-bank/generation.json';
    let bank: AssetBank;
    let deliveries: Array<(err: Error | null, asset?: Asset) => void>;

    beforeEach(() => {
        bank = new AssetBank();
        deliveries = [];
        jest.spyOn(assetManager, 'loadRemote').mockImplementation(((_url, callback) => {
            deliveries.push(callback);
        }) as never);
    });

    afterEach(() => {
        bank.releaseAll();
        jest.restoreAllMocks();
    });

    test('last cancellation detaches the old generation; a new subscriber never adopts its late result', async () => {
        const controller = new AbortController();
        const old = bank.load(url, { signal: controller.signal });
        controller.abort();
        await expect(old).rejects.toMatchObject({ code: 'AIR_E_ABORTED' });

        const fresh = bank.load(url).then(
            (asset) => asset,
            (error) => error,
        );
        expect(deliveries).toHaveLength(2);
        const staleAsset = new Asset();
        staleAsset.addRef();
        try {
            deliveries[0](null, staleAsset);
            expect(bank.size).toBe(0);
            expect(bank.inFlightCount).toBe(1);
            expect(staleAsset.refCount).toBe(1);
            const freshAsset = new Asset();
            deliveries[1](null, freshAsset);
            await expect(fresh).resolves.toBe(freshAsset);
            expect(bank.refCount(url)).toBe(1);
        } finally {
            staleAsset.decRef(false);
        }
    });

    test.each(['abort', 'revoke'] as const)('%s during fan-out must not call retired peers back', async (mode) => {
        const signal = new AbortController();
        const received: number[] = [];
        const first = bank.load(url, (n) => {
            if (n === 1) {
                if (mode === 'abort') signal.abort();
                else bank.releaseAll();
            }
        });
        const second = bank.load(url, { signal: signal.signal, onProgress: (n) => received.push(n) });
        const outcomes = Promise.allSettled([first, second]);
        expect(deliveries).toHaveLength(1);
        const asset = new Asset();
        deliveries[0](null, asset);
        const [a, b] = await outcomes;
        expect(b).toMatchObject({
            status: 'rejected',
            reason: { code: mode === 'abort' ? 'AIR_E_ABORTED' : 'AIR_E_REVOKED' },
        });
        expect(a.status).toBe(mode === 'abort' ? 'fulfilled' : 'rejected');
        expect(received).toEqual([0]);
        expect(bank.refCount(url)).toBe(mode === 'abort' ? 1 : 0);
    });
});
