import fs from 'node:fs';
import path from 'node:path';
import { ImageAsset, compressType } from '../../src/cocos/asset/assets/image-asset';
import { Format } from '../../src/cocos/gfx';
const raw = (name: string): Uint8Array =>
    new Uint8Array(fs.readFileSync(path.join(__dirname, '../fixtures/raw-astc', name + '.astc')));
const formatCases = [
    ['color-5x4', 9, 7, Format.ASTC_RGBA_5X4],
    ['color-4x4', 7, 5, Format.ASTC_RGBA_4X4],
    ['color-12x10', 13, 11, Format.ASTC_RGBA_12X10],
] as const;
test.each(formatCases)('normal raw ASTC and embedded transport %s', (name, w, h, format) => {
    const bytes = raw(name);
    for (const offset of [0, 3]) {
        const envelope = new Uint8Array(bytes.length + offset + 5);
        envelope.set(bytes, offset);
        const result = ImageAsset.parseCompressedTextures(
            envelope.subarray(offset, offset + bytes.length),
            compressType.ASTC,
        );
        expect([result.width, result.height, result.format]).toEqual([w, h, format]);
        expect(result._data).toEqual(bytes.subarray(16));
    }
});
test('merged native mip container keeps every exact source block and dimensions', () => {
    const first = raw('color-5x4'),
        second = raw('color-5x4-mip1');
    const merged = ImageAsset.mergeCompressedTextureMips([first, second]);
    const transport = new Uint8Array(merged.length + 8);
    transport.set(merged, 3);
    const result = ImageAsset.parseCompressedTextures(transport.subarray(3, 3 + merged.length), compressType.ASTC);
    expect([result.width, result.height, result.format]).toEqual([9, 7, Format.ASTC_RGBA_5X4]);
    expect(result.mipmapLevelDataSize).toEqual([64, 16]);
    expect(Buffer.from(result._data as Uint8Array)).toEqual(Buffer.concat([first.subarray(16), second.subarray(16)]));
});

import { readAirRawASTC, createAirRawASTCTexture } from '../../src/air/assets/raw-astc';
import { Device, FormatFeatureBit, API } from '../../src/cocos/gfx';
import { GFXFormatToWGPUFormat, WGPUFormatToGFXFormat } from '../../src/cocos/gfx/webgpu/webgpu-commands';

test('native raw ASTC upload uses exact capability and linear/sRGB contract, no allocation on unsupported device', () => {
    const source = raw('color-5x4');
    expect(readAirRawASTC(source).data).toEqual(source.subarray(16));
    const texture = { destroy: jest.fn() };
    const d = {
        gfxAPI: API.WEBGL2,
        capabilities: { maxTextureSize: 1024 },
        getFormatFeatures: jest.fn(() => 0),
        createTexture: jest.fn(() => texture),
        copyBuffersToTexture: jest.fn((_views: Uint8Array[], _tex: unknown, _regions: unknown) => {}),
    };
    const device = d as unknown as Device;
    expect(() => createAirRawASTCTexture(device, source, 'srgb')).toThrow('AIR_E_ASTC_DEVICE_FORMAT');
    expect(d.createTexture).not.toHaveBeenCalled();
    expect(d.getFormatFeatures).toHaveBeenCalledWith(Format.ASTC_SRGBA_5X4);
    d.getFormatFeatures.mockReturnValue(FormatFeatureBit.SAMPLED_TEXTURE);
    d.gfxAPI = API.WEBGPU;
    expect(() => createAirRawASTCTexture(device, source, 'linear')).toThrow('AIR_E_ASTC_DEVICE_LAYOUT');
    expect(d.createTexture).not.toHaveBeenCalled();
    d.gfxAPI = API.WEBGL2;
    expect(createAirRawASTCTexture(device, source, 'linear')).toBe(texture);
    expect(d.getFormatFeatures).toHaveBeenLastCalledWith(Format.ASTC_RGBA_5X4);
    expect(d.copyBuffersToTexture.mock.calls[0]![0]).toEqual([source.subarray(16)]);
    d.copyBuffersToTexture.mockImplementation(() => {
        throw Error('upload failed');
    });
    expect(() => createAirRawASTCTexture(device, source, 'linear')).toThrow('upload failed');
    expect(texture.destroy).toHaveBeenCalledTimes(1);
});
test.each(['4x4', '5x4', '5x5', '6x5', '6x6', '8x5', '8x6', '8x8', '10x5', '10x6', '10x8', '10x10', '12x10', '12x12'])(
    'WebGPU maps ASTC footprint %s both color spaces',
    (footprint) => {
        for (const [color, native] of [
            ['RGBA', ''],
            ['SRGBA', '-srgb'],
        ]) {
            const format = Format[('ASTC_' + color + '_' + footprint.toUpperCase()) as keyof typeof Format];
            expect(GFXFormatToWGPUFormat(format)).toBe('astc-' + footprint + '-unorm' + native);
            expect(WGPUFormatToGFXFormat(('astc-' + footprint + '-unorm' + native) as GPUTextureFormat)).toBe(format);
        }
    },
);
