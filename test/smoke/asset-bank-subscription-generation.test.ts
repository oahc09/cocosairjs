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

    test.each(['releaseAll', 'release-last'] as const)(
        'cached completion never calls a retired progress subscriber before a same-key reload: %s',
        async (mode) => {
            const retiredAsset = new Asset();
            retiredAsset.addRef(); // Independent external owner.
            try {
                const initial = bank.load(url);
                deliveries[0](null, retiredAsset);
                expect(await initial).toBe(retiredAsset);

                const retiredProgress: number[] = [];
                const stale = bank.load(url, (n) => retiredProgress.push(n));
                const staleOutcome = stale.then(
                    () => 'resolved',
                    (error) => error.code,
                );
                // Retire the entry synchronously, before its cached delivery microtask.
                if (mode === 'releaseAll') {
                    expect(bank.releaseAll()).toBe(1);
                } else {
                    expect(bank.release(url)).toBe(false);
                    expect(bank.release(url)).toBe(true);
                }
                const freshProgress: number[] = [];
                const fresh = bank.load(url, (n) => freshProgress.push(n));
                expect(deliveries).toHaveLength(2);
                const freshAsset = new Asset();
                deliveries[1](null, freshAsset);

                expect(await staleOutcome).toBe('AIR_E_REVOKED');
                expect(await fresh).toBe(freshAsset);
                expect(retiredAsset.refCount).toBe(1);
                expect(freshAsset.refCount).toBe(1);
                expect(bank.refCount(url)).toBe(1);
                expect(bank.inFlightCount).toBe(0);
                expect(freshProgress).toEqual([0, 1]);
                expect(retiredProgress).toEqual([]);
            } finally {
                retiredAsset.decRef(false);
            }
        },
    );

    test('releasing only another cached owner does not suppress the live cached completion', async () => {
        const initial = bank.load(url);
        const asset = new Asset();
        deliveries[0](null, asset);
        expect(await initial).toBe(asset);

        const progress: number[] = [];
        const live = bank.load(url, (n) => progress.push(n));
        expect(bank.release(url)).toBe(false);
        expect(await live).toBe(asset);
        expect(progress).toEqual([1]);
        expect(bank.refCount(url)).toBe(1);
        expect(asset.refCount).toBe(1);
        expect(deliveries).toHaveLength(1);
    });

    test('abort plus initial-progress failure retires the empty generation before a new subscriber', async () => {
        const controller = new AbortController();
        const firstProgress: number[] = [];
        const secondProgress: number[] = [];
        const freshProgress: number[] = [];
        const first = bank.load(url, {
            signal: controller.signal,
            onProgress: (n) => firstProgress.push(n),
        });
        const firstOutcome = first.catch((error) => error.code);
        const second = bank.load(url, (n) => {
            secondProgress.push(n);
            if (n === 0) {
                controller.abort();
                throw new Error('ordinary progress callback failed');
            }
        });
        const secondOutcome = second.catch((error) => error.code);
        expect(await firstOutcome).toBe('AIR_E_ABORTED');
        expect(await secondOutcome).toBe('AIR_E_PROGRESS_ERROR');
        expect(bank.inFlightCount).toBe(0);

        const fresh = bank.load(url, (n) => freshProgress.push(n));
        expect(deliveries).toHaveLength(2);
        const retired = new Asset();
        retired.addRef();
        try {
            deliveries[0](null, retired);
            expect(bank.size).toBe(0);
            expect(bank.inFlightCount).toBe(1);
            expect(retired.refCount).toBe(1);
            const freshAsset = new Asset();
            deliveries[1](null, freshAsset);
            expect(await fresh).toBe(freshAsset);
            expect(bank.refCount(url)).toBe(1);
            expect(bank.inFlightCount).toBe(0);
            expect(firstProgress).toEqual([0]);
            expect(secondProgress).toEqual([0]);
            expect(freshProgress).toEqual([0, 1]);
        } finally {
            retired.decRef(false);
        }
    });

    test('initial-progress failure leaves an existing live peer and its shared generation intact', async () => {
        const first = bank.load(url);
        const failed = bank.load(url, () => {
            throw new Error('ordinary progress callback failed');
        });
        expect(await failed.catch((error) => error.code)).toBe('AIR_E_PROGRESS_ERROR');
        expect(bank.inFlightCount).toBe(1);
        const fresh = bank.load(url);
        expect(deliveries).toHaveLength(1);
        const asset = new Asset();
        deliveries[0](null, asset);
        expect(await first).toBe(asset);
        expect(await fresh).toBe(asset);
        expect(bank.refCount(url)).toBe(2);
        expect(bank.inFlightCount).toBe(0);
    });
});
