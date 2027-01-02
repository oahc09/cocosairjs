import { createAirSharedTexture } from '../../src/air/assets/shared-texture';
import { createSessionScope } from '../../src/air/session-scope';
import {
    API,
    BufferTextureCopy,
    Device,
    Filter,
    Format,
    FormatFeatureBit,
    SamplerInfo,
    TextureInfo,
    TextureType,
    TextureUsageBit,
} from '../../src/cocos/gfx';
function setup(api = API.WEBGL2) {
    const handle = { id: 1 };
    const texture = { info: new TextureInfo(), getTextureHandle: jest.fn(() => handle), destroy: jest.fn() };
    const view = { ...texture, destroy: jest.fn() };
    const device = {
        gfxAPI: api,
        gl: { isContextLost: () => false },
        nativeDevice: { id: 'device' },
        isLost: false,
        getFormatFeatures: jest.fn(() => FormatFeatureBit.SAMPLED_TEXTURE),
        createTexture: jest.fn((info: TextureInfo | unknown) => {
            if (info && typeof info === 'object' && 'texture' in info) return view;
            texture.info = info as TextureInfo;
            return texture;
        }),
        getSampler: jest.fn((info: SamplerInfo) => ({ info })),
        copyBuffersToTexture: jest.fn(),
    };
    return { device, texture, view, native: device as unknown as Device };
}
const info = () =>
    new TextureInfo(TextureType.TEX2D, TextureUsageBit.SAMPLED | TextureUsageBit.TRANSFER_DST, Format.RGBA8, 2, 2);
test('source and independently scoped nearest/linear consumers release in either order', async () => {
    const { device, texture, native } = setup(),
        a = createSessionScope(),
        b = createSessionScope();
    a.activate();
    b.activate();
    const source = createAirSharedTexture(native, info(), a);
    const x = source.acquire({ scope: a, sampler: new SamplerInfo(Filter.POINT, Filter.POINT) }),
        y = source.acquire({ scope: b });
    expect(x.texture).toBe(y.texture);
    expect(x.sampler).not.toBe(y.sampler);
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    source.upload([new Uint8Array(16)], [new BufferTextureCopy()]);
    expect(device.copyBuffersToTexture).toHaveBeenCalledTimes(1);
    expect((await a.dispose()).status).toBe('released');
    expect(() => x.texture).toThrow('AIR_E_TEXTURE_LEASE_DISPOSED');
    expect(y.texture).toBe(texture);
    expect(texture.destroy).not.toHaveBeenCalled();
    expect(() => source.acquire()).toThrow('AIR_E_TEXTURE_LEASE_OWNER');
    expect((await b.dispose()).status).toBe('released');
    expect(texture.destroy).toHaveBeenCalledTimes(1);
    y.release();
    source.release();
    expect(texture.destroy).toHaveBeenCalledTimes(1);
    expect(source.state).toEqual({ ownerReleased: true, leases: 0, destroyed: true });
});
test('WebGL rejects non-equivalent sampling views before allocation; generation replacement invalidates lease', () => {
    const { device, texture, native } = setup();
    const source = createAirSharedTexture(native, info());
    expect(() => source.acquire({ view: { baseLevel: 0, levelCount: 1, baseLayer: 0, layerCount: 1 } })).toThrow(
        'AIR_E_TEXTURE_LEASE_VIEW_UNSUPPORTED',
    );
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    const lease = source.acquire();
    texture.getTextureHandle.mockReturnValue({ id: 2 });
    expect(() => lease.texture).toThrow('AIR_E_TEXTURE_LEASE_GENERATION');
    lease.release();
    source.release();
});
test('WebGPU subresource view validates exact range, destroys view without destroying the source', () => {
    const { device, texture, view, native } = setup(API.WEBGPU);
    const i = info();
    i.type = TextureType.TEX2D_ARRAY;
    i.layerCount = 2;
    const source = createAirSharedTexture(native, i);
    expect(() => source.acquire({ view: { baseLevel: 0, levelCount: 1, baseLayer: 2, layerCount: 1 } })).toThrow(
        'AIR_E_TEXTURE_LEASE_VIEW_RANGE',
    );
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    const lease = source.acquire({ view: { baseLevel: 0, levelCount: 1, baseLayer: 1, layerCount: 1 } });
    expect(lease.texture).toBe(view);
    lease.release();
    expect(view.destroy).toHaveBeenCalledTimes(1);
    expect(texture.destroy).not.toHaveBeenCalled();
    source.release();
    expect(texture.destroy).toHaveBeenCalledTimes(1);
});
