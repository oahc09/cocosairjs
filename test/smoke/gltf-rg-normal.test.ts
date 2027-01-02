import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder, TextEncoder } from 'node:util';
import { createAirApp, GLTFLoader } from '../../src';
import { API, Format, FormatFeatureBit, TextureUsageBit, TextureFlagBit, deviceManager } from '../../src/cocos/gfx';
import { CCObject } from '../../src/cocos/core/data/object';
import { toGLB } from '../fixtures/gltf/fixture';
Object.assign(globalThis, { TextDecoder, TextEncoder });

const file = path.join(__dirname, '../fixtures/gltf-rg-normal/plane.gltf');
const json = () => JSON.parse(fs.readFileSync(file, 'utf8'));
function packed(d: ReturnType<typeof json>): ArrayBuffer {
    const data = new Uint8Array(Buffer.from(d.buffers[0].uri.split(',')[1], 'base64'));
    delete d.buffers[0].uri;
    return toGLB(d, data.buffer);
}
const variants = [
    [Format.RGBA8, false, false, false],
    [Format.RG8, false, true, false],
    [Format.RG8SN, false, true, true],
    [Format.BC5, true, true, false],
    [Format.BC5_SNORM, true, true, true],
] as const;
describe('actual glTF material normal-format selection', () => {
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    afterEach(async () => {
        CCObject._deferredDestroy();
        await Promise.resolve();
        CCObject._deferredDestroy();
        jest.restoreAllMocks();
    });
    test.each(variants)(
        'own raw asset extension selects normal representation %i',
        async (format, compressed, rg, snorm) => {
            const d = json();
            const normal = new Uint8Array(compressed ? 16 : format === Format.RGBA8 ? 64 : 32);
            const x = snorm ? 76 : 204,
                y = snorm ? 256 - 38 : 89;
            if (compressed) {
                normal[0] = normal[1] = x;
                normal[8] = normal[9] = y;
            } else {
                const pixel = format === Format.RGBA8 ? [x, y, 222, 255] : [x, y];
                for (let i = 0; i < normal.length; i += pixel.length) normal.set(pixel, i);
            }

            const loader = new GLTFLoader().register(() => ({
                name: 'AIR_owned_normal_fixture',
                resolveTextureSource: async () => ({
                    data: normal,
                    mimeType: 'image/ktx2-decoded',
                    width: 4,
                    height: 4,
                    format,
                    compressed,
                }),
            }));
            const asset = await loader.parseAsync(packed(d));
            try {
                const m = asset.materials[0];
                expect(asset.textures[0].getGFXTexture()?.format).toBe(format);
                expect(asset.textures[0].isCompressed).toBe(compressed);
                expect(!!m.passes[0].defines.AIR_GLTF_NORMAL_RG).toBe(rg);
                expect(!!m.passes[0].defines.AIR_GLTF_NORMAL_SNORM).toBe(snorm);
            } finally {
                asset.destroy();
            }
        },
    );
    test('RG data in a non-normal glTF slot does not trigger normal reconstruction', async () => {
        const d = json();
        delete d.materials[0].normalTexture;
        d.materials[0].occlusionTexture = { index: 0 };
        const loader = new GLTFLoader().register(() => ({
            name: 'AIR_owned_normal_fixture',
            resolveTextureSource: async () => ({
                data: new Uint8Array(32),
                mimeType: 'image/ktx2-decoded',
                width: 4,
                height: 4,
                format: Format.RG8,
                compressed: false,
            }),
        }));
        const asset = await loader.parseAsync(packed(d));
        try {
            expect(!!asset.materials[0].passes[0].defines.AIR_GLTF_NORMAL_RG).toBe(false);
        } finally {
            asset.destroy();
        }
    });
    test.each([Format.RGBA8, Format.SRGB8_A8])(
        'same source bytes feed glTF color and data slots without hardware sRGB decoding: %i',
        async (format) => {
            const d = json();
            delete d.materials[0].normalTexture;
            d.materials[0].pbrMetallicRoughness = {
                baseColorFactor: [1, 1, 1, 1],
                baseColorTexture: { index: 0 },
                metallicRoughnessTexture: { index: 0 },
            };
            const pixels = new Uint8Array(64);
            for (let i = 0; i < pixels.length; i += 4) pixels.set([64, 128, 192, 255], i);
            const loader = new GLTFLoader().register(() => ({
                name: 'AIR_owned_normal_fixture',
                resolveTextureSource: async () => ({
                    data: pixels,
                    mimeType: 'image/ktx2-decoded',
                    width: 4,
                    height: 4,
                    format,
                    compressed: false,
                }),
            }));
            const asset = await loader.parseAsync(packed(d));
            try {
                expect(asset.textures[0].getGFXTexture()?.format).toBe(Format.RGBA8);
                const m = asset.materials[0];
                expect(m.getProperty('mainTexture')).toBe(m.getProperty('metallicRoughnessMap'));
                expect(!!m.passes[0].defines.AIR_GLTF_NORMAL_RG).toBe(false);
            } finally {
                asset.destroy();
            }
        },
    );
    test('WebGPU sampled-only normal allocation never asks for attachment usage or unfillable mip chain', async () => {
        const dev = deviceManager.gfxDevice;
        jest.spyOn(dev, 'gfxAPI', 'get').mockReturnValue(API.WEBGPU);
        jest.spyOn(dev, 'getFormatFeatures').mockImplementation(
            (fmt) =>
                FormatFeatureBit.SAMPLED_TEXTURE |
                FormatFeatureBit.LINEAR_FILTER |
                (fmt === Format.RG8 ? FormatFeatureBit.RENDER_TARGET : 0),
        );
        const allocations = jest.spyOn(dev, 'createTexture');
        for (const format of [Format.RG8SN, Format.BC5, Format.RG8]) {
            const d = json();
            d.samplers[0].minFilter = 9987;
            const loader = new GLTFLoader().register(() => ({
                name: 'AIR_owned_normal_fixture',
                resolveTextureSource: async () => ({
                    data: new Uint8Array(format === Format.BC5 ? 16 : 32),
                    mimeType: 'image/ktx2-decoded',
                    width: 4,
                    height: 4,
                    format,
                    compressed: format === Format.BC5,
                }),
            }));
            const a = await loader.parseAsync(packed(d));
            try {
                const params = allocations.mock.calls
                    .map((c) => c[0])
                    .filter((v) => 'usage' in v && 'format' in v && v.format === format)
                    .at(-1)!;
                expect(!!(params.usage! & TextureUsageBit.COLOR_ATTACHMENT)).toBe(format === Format.RG8);
                expect(!!(params.flags! & TextureFlagBit.GEN_MIPMAP)).toBe(format === Format.RG8);
                expect(params.levelCount).toBe(format === Format.RG8 ? 3 : 1);
            } finally {
                a.destroy();
            }
        }
    });
});
