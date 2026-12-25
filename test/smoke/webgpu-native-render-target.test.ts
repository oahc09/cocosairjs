import { createAirWebGPURenderTarget } from '../../src/air/rendering/webgpu-render-target';
import { director } from '../../src/cocos/game/director';
import { API } from '../../src/cocos/gfx/base/define';
import { airBootstrapRegistry } from '../../src/air/app-config';

jest.mock('../../src/cocos/game/director', () => ({ director: { root: null } }));
jest.mock('../../src/air/app-config', () => ({ airBootstrapRegistry: jest.fn() }));

function harness() {
    const textures: any[] = [];
    const state = { error: null as any, pending: null as Promise<any> | null, throwDepth: false };
    const scopes: string[] = [];
    const device = {
        limits: { maxTextureDimension2D: 32 },
        createTexture: jest.fn((desc) => {
            if (state.throwDepth && desc.format === 'depth32float') throw Error('allocation failure');
            const t = { ...desc, destroy: jest.fn(), createView: jest.fn(() => ({ texture: desc })) };
            textures.push(t);
            return t;
        }),
        pushErrorScope: jest.fn((scope) => {
            scopes.push(scope);
        }),
        popErrorScope: jest.fn(() => {
            const scope = scopes.pop();
            return scope === 'validation' ? (state.pending ?? Promise.resolve(state.error)) : Promise.resolve(null);
        }),
    };
    const owner = { gfxAPI: API.WEBGPU, nativeDevice: device, isLost: false };
    const registry: any = { status: 'ready' };
    const scope = {
        own: jest.fn((dispose) => {
            scope.close = dispose;
            return jest.fn();
        }),
        close: () => {},
    };
    let notify: (state: any) => void = () => {};
    const app: any = {
        session: scope,
        contextHealth: {
            snapshot: () => ({ state: 'healthy' }),
            onChange: (callback: any) => {
                notify = callback;
                return jest.fn();
            },
        },
    };
    registry.app = app;
    (director as any).root = { device: owner };
    (airBootstrapRegistry as jest.Mock).mockReturnValue(registry);
    (globalThis as any).GPUTextureUsage = { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 };
    const create = (o: any = {}) => createAirWebGPURenderTarget(app, { width: 8, height: 4, ...o });
    return { textures, state, scopes, device, owner, app, registry, scope, notify: (s: any) => notify(s), create };
}
describe('native WebGPU rendering attachments', () => {
    test('same-device formats, combined usage, stable generations and dispose', async () => {
        const h = harness(),
            target = await h.create(),
            initial = target.attachments;
        expect(target.device).toBe(h.device);
        expect(h.textures.map((t) => [t.format, t.usage, t.size])).toEqual([
            ['rgba16float', 20, [8, 4]],
            ['depth32float', 20, [8, 4]],
        ]);
        await target.resize(8, 4);
        expect(target.attachments).toBe(initial);
        await target.resize(2, 3);
        expect(target.attachments.generation).toBe(2);
        expect(h.textures.slice(0, 2).every((t) => t.destroy.mock.calls.length === 1)).toBe(true);
        target.dispose();
        target.dispose();
        expect(h.textures.every((t) => t.destroy.mock.calls.length === 1)).toBe(true);
        await expect(target.resize(4, 5)).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_DISPOSED' });
    });
    test('allocation error does not publish replacement or destroy original', async () => {
        const h = harness(),
            target = await h.create(),
            old = target.attachments;
        h.state.error = { message: 'GPU validation error' };
        await expect(target.resize(2, 3)).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_ALLOCATION' });
        expect(target.attachments).toBe(old);
        expect(h.textures.map((t) => t.destroy.mock.calls.length)).toEqual([0, 0, 1, 1]);
        h.state.error = null;
        h.state.throwDepth = true;
        await expect(target.resize(3, 3)).rejects.toThrow('allocation failure');
        expect(h.scopes).toEqual([]);
        expect(target.attachments).toBe(old);
        expect(h.textures[4].destroy).toHaveBeenCalledTimes(1);
        target.dispose();
    });
    test('dispose while resize pending retires candidate and cannot resurrect', async () => {
        const h = harness(),
            target = await h.create();
        let complete: (e: any) => void = () => {};
        h.state.pending = new Promise((resolve) => {
            complete = resolve;
        });
        const pending = target.resize(3, 5);
        await expect(target.resize(2, 2)).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_BUSY' });
        target.dispose();
        complete(null);
        await expect(pending).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_DISPOSED' });
        expect(h.textures.every((t) => t.destroy.mock.calls.length === 1)).toBe(true);
    });
    test('invalid inputs / foreign app / backend reject before texture allocation', async () => {
        const h = harness();
        for (const width of [0, NaN, Infinity, 2.5, 33])
            await expect(h.create({ width })).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_SIZE' });
        await expect(h.create({ depthFormat: 'depth24plus' })).rejects.toMatchObject({
            code: 'AIR_E_WEBGPU_TARGET_OPTION',
        });
        await expect(h.create({ colorFormat: 'rgba32float' })).rejects.toMatchObject({
            code: 'AIR_E_WEBGPU_TARGET_OPTION',
        });
        await expect(h.create({ depthFormat: undefined })).rejects.toMatchObject({
            code: 'AIR_E_WEBGPU_TARGET_OPTION',
        });
        await expect(createAirWebGPURenderTarget({} as any, { width: 3, height: 3 })).rejects.toMatchObject({
            code: 'AIR_E_WEBGPU_TARGET_DEVICE',
        });
        h.owner.gfxAPI = API.WEBGL2;
        await expect(h.create()).rejects.toMatchObject({ code: 'AIR_E_WEBGPU_TARGET_DEVICE' });
        expect(h.textures).toHaveLength(0);
    });
    test('color-only target, health loss and scene ownership', async () => {
        const h = harness(),
            target = await h.create({ depthFormat: 'none', colorFormat: 'rgba8unorm' });
        expect(target.attachments.depth).toBeNull();
        expect(h.textures).toHaveLength(1);
        h.notify({ state: 'lost' });
        expect(target.disposed).toBe(true);
        expect(h.textures[0].destroy).toHaveBeenCalledTimes(1);
        const t = await h.create();
        h.scope.close();
        expect(t.disposed).toBe(true);
    });
});
