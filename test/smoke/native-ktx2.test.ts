import fs from 'node:fs';
import path from 'node:path';
import { createAirNativeKTX2Texture, readAirNativeKTX2 } from '../../src/air/assets/native-ktx2';
import { Device, Format, TextureType, FormatFeatureBit } from '../../src/cocos/gfx';
import { GFXFormatToWebGLFormat, GFXFormatToWebGLInternalFormat } from '../../src/cocos/gfx/webgl2/webgl2-commands';
import { GFXFormatToWGPUFormat, WGPUFormatToGFXFormat } from '../../src/cocos/gfx/webgpu/webgpu-commands';
const dir = path.join(__dirname, '../fixtures/native-ktx2');
const valid = (name: string) => new Uint8Array(fs.readFileSync(path.join(dir, name + '.ktx2')));
const files = fs.readdirSync(dir).filter((n) => n.endsWith('.ktx2'));
test('24 original fixtures validated by the Khronos CLI are present', () => expect(files).toHaveLength(24));
test.each(files)('explicit native format, dimensions and original mip bytes for %s', (name) => {
    const source = valid(name.slice(0, -5)),
        shifted = new Uint8Array(source.length + 11);
    shifted.set(source, 7);
    const v = new DataView(source.buffer),
        result = readAirNativeKTX2(shifted.subarray(7, 7 + source.length));
    expect(result.vkFormat).toBe(v.getUint32(12, true));
    expect(result.levels).toHaveLength(2);
    for (const [i, level] of result.levels.entries()) {
        expect(level.width).toBe(4 >> i);
        expect(level.height).toBe(4 >> i);
        const offset = Number(v.getBigUint64(80 + 24 * i, true)),
            len = Number(v.getBigUint64(88 + 24 * i, true));
        expect(Buffer.concat(level.images.map((b) => Buffer.from(b)))).toEqual(
            Buffer.from(source.subarray(offset, offset + len)),
        );
        expect(level.images.every((b) => b.buffer === shifted.buffer)).toBe(true);
    }
});
test.each([
    ['array', TextureType.TEX2D_ARRAY, 2, 1],
    ['cube', TextureType.CUBE, 6, 1],
    ['volume', TextureType.TEX3D, 1, 2],
] as const)('preserve every layer, face or z-slice: %s', (name, type, n, z) => {
    const v = readAirNativeKTX2(valid(name));
    expect([v.type, v.layers, v.depth]).toEqual([type, n, z]);
    expect(v.levels.map((l) => l.images.length)).toEqual([n, n]);
    expect(v.levels[0].images[0][0]).toBe(31);
    expect(v.levels[1].images[0][0]).toBe(92);
    if (name === 'cube') expect(v.levels[0].images[5][0]).toBe(31 + 5 * 19);
    if (name === 'array') expect(v.levels[0].images[1][0]).toBe(122);
    if (name === 'volume') expect(v.levels[0].images[0][4 * 4 * 4]).toBe(78);
});
function recording(features = FormatFeatureBit.SAMPLED_TEXTURE) {
    const texture = { destroy: jest.fn() },
        device = {
            capabilities: {
                maxTextureSize: 1024,
                maxCubeMapTextureSize: 1024,
                max3DTextureSize: 128,
                maxArrayTextureLayers: 16,
            },
            getFormatFeatures: jest.fn(() => features),
            createTexture: jest.fn(() => texture),
            copyBuffersToTexture: jest.fn(),
        };
    return { d: device as unknown as Device, device, texture };
}
test('only native bytes are submitted once; the caller owns the resulting texture', () => {
    const { d, device, texture } = recording();
    expect(createAirNativeKTX2Texture(d, valid('bc5_unorm'), { role: 'data' })).toBe(texture);
    expect(device.getFormatFeatures).toHaveBeenCalledWith(Format.BC5);
    const [bufs, , regions] = device.copyBuffersToTexture.mock.calls[0] as unknown as [
        Uint8Array[],
        unknown,
        { texSubres: { mipLevel: number } }[],
    ];
    expect(bufs.map((b) => b.length)).toEqual([16, 16]);
    expect(regions.map((r) => r.texSubres.mipLevel)).toEqual([0, 1]);
    expect(texture.destroy).not.toHaveBeenCalled();
});
test('unsupported format/data colorspace/dimension never create a texture; failed upload releases it', () => {
    const no = recording(0);
    expect(() => createAirNativeKTX2Texture(no.d, valid('bc7_unorm'))).toThrow('DEVICE_FORMAT');
    expect(no.device.createTexture).not.toHaveBeenCalled();
    const r = recording();
    expect(() => createAirNativeKTX2Texture(r.d, valid('srgb'), { role: 'data' })).toThrow('COLOR_SPACE');
    expect(() => createAirNativeKTX2Texture(r.d, valid('rgba').subarray(0, 100))).toThrow('HEADER');
    r.device.capabilities.maxArrayTextureLayers = 1;
    expect(() => createAirNativeKTX2Texture(r.d, valid('array'))).toThrow('DEVICE_LIMIT');
    expect(r.device.createTexture).not.toHaveBeenCalled();
    r.device.copyBuffersToTexture.mockImplementation(() => {
        throw Error('lost');
    });
    expect(() => createAirNativeKTX2Texture(r.d, valid('rgba'))).toThrow('lost');
    expect(r.texture.destroy).toHaveBeenCalledTimes(1);
});

test.each([
    ['half', Uint16Array],
    ['float', Float32Array],
] as const)(
    'typed GPU upload of %s preserves bytes in an unaligned container and borrows an aligned source',
    (name, Ctor) => {
        for (const offset of [0, 1]) {
            const bytes = valid(name);
            const transport = new Uint8Array(offset + bytes.length);
            transport.set(bytes, offset);
            const source = transport.subarray(offset);
            const wanted = readAirNativeKTX2(source).levels;
            const { d, device } = recording();
            device.copyBuffersToTexture.mockImplementation((views: Uint8Array[]) => {
                views.forEach((v, i) => {
                    // Same typed-view contract used by the WebGL2 gfx native upload.
                    const native = new Ctor(v.buffer, v.byteOffset, v.byteLength / Ctor.BYTES_PER_ELEMENT);
                    expect(Buffer.from(native.buffer, native.byteOffset, native.byteLength)).toEqual(
                        Buffer.from(wanted[i].images[0]),
                    );
                    if (offset === 0) expect(v.buffer).toBe(source.buffer);
                });
            });
            createAirNativeKTX2Texture(d, source);
        }
    },
);

test.each([
    [Format.BC4, 0x8dbb, 'bc4-r-unorm'],
    [Format.BC4_SNORM, 0x8dbc, 'bc4-r-snorm'],
    [Format.BC5, 0x8dbd, 'bc5-rg-unorm'],
    [Format.BC5_SNORM, 0x8dbe, 'bc5-rg-snorm'],
] as const)(
    'native RGTC capability uses consistent allocation/upload and reverse mapping for %i',
    (format, native, wgpu) => {
        const gl = {} as WebGL2RenderingContext;
        expect(GFXFormatToWebGLInternalFormat(format, gl)).toBe(native);
        expect(GFXFormatToWebGLFormat(format, gl)).toBe(native);
        expect(GFXFormatToWGPUFormat(format)).toBe(wgpu);
        expect(WGPUFormatToGFXFormat(wgpu)).toBe(format);
    },
);
