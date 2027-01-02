import {
    BufferTextureCopy,
    Device,
    Format,
    FormatFeatureBit,
    FormatSize,
    Texture,
    TextureInfo,
    TextureType,
    TextureUsageBit,
} from '../../cocos/gfx';
import { isKTX2 } from './ktx2-identifier';

/** Native, uncompressed-container KTX2. This is not the glTF KHR_texture_basisu path. */
interface NativeFormat {
    format: Format;
    model: number;
    block: number;
    bytes: number;
    componentBytes: number;
    srgb: boolean;
}
type Entry = readonly [number, Format, number, number, number, number, boolean?];
// Khronos VkFormat and KHR_DF_MODEL values, not offsets in the AIR Format enum.
const entries: Entry[] = [
    [37, Format.RGBA8, 1, 1, 4, 1],
    [43, Format.SRGB8_A8, 1, 1, 4, 1, true],
    [97, Format.RGBA16F, 1, 1, 8, 2],
    [109, Format.RGBA32F, 1, 1, 16, 4],
    [131, Format.BC1, 128, 4, 8, 1],
    [132, Format.BC1_SRGB, 128, 4, 8, 1, true],
    [133, Format.BC1_ALPHA, 128, 4, 8, 1],
    [134, Format.BC1_SRGB_ALPHA, 128, 4, 8, 1, true],
    [135, Format.BC2, 129, 4, 16, 1],
    [136, Format.BC2_SRGB, 129, 4, 16, 1, true],
    [137, Format.BC3, 130, 4, 16, 1],
    [138, Format.BC3_SRGB, 130, 4, 16, 1, true],
    [139, Format.BC4, 131, 4, 8, 1],
    [140, Format.BC4_SNORM, 131, 4, 8, 1],
    [141, Format.BC5, 132, 4, 16, 1],
    [142, Format.BC5_SNORM, 132, 4, 16, 1],
    [143, Format.BC6H_UF16, 133, 4, 16, 1],
    [144, Format.BC6H_SF16, 133, 4, 16, 1],
    [145, Format.BC7, 134, 4, 16, 1],
    [146, Format.BC7_SRGB, 134, 4, 16, 1, true],
    [157, Format.ASTC_RGBA_4X4, 162, 4, 16, 1],
];
const formats = new Map<number, NativeFormat>(
    entries.map(([vk, format, model, block, bytes, componentBytes, srgb]) => [
        vk,
        { format, model, block, bytes, componentBytes, srgb: !!srgb },
    ]),
);
function fail(code: string, reason: string): never {
    throw Object.assign(new Error('[AIR_E_KTX2_' + code + '] ' + reason), { code: 'AIR_E_KTX2_' + code });
}
export interface AirNativeKTX2Level {
    readonly width: number;
    readonly height: number;
    readonly depth: number;
    /** Layer/face slices in KTX order; a volume has one tightly packed source. Views borrow caller bytes. */
    readonly images: readonly Uint8Array[];
}
export interface AirNativeKTX2 {
    readonly vkFormat: number;
    readonly format: Format;
    readonly colorSpace: 'linear' | 'srgb';
    readonly type: TextureType;
    readonly width: number;
    readonly height: number;
    readonly depth: number;
    readonly layers: number;
    readonly levels: readonly AirNativeKTX2Level[];
}
/** Parse normal native texture inputs before allocating GPU resources. Basis/supercompression require a separate decoder. */
export function readAirNativeKTX2(bytes: Uint8Array): AirNativeKTX2 {
    if (!isKTX2(bytes) || bytes.length < 104) fail('HEADER', 'expected a KTX2 header and level index');
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        u = (o: number) => v.getUint32(o, true);
    const vkFormat = u(12),
        f = formats.get(vkFormat);
    if (!f)
        fail(
            'FORMAT',
            vkFormat === 0
                ? 'VK_FORMAT_UNDEFINED requires a Basis or other decoder'
                : 'unsupported vkFormat ' + vkFormat,
        );
    if (u(44) !== 0) fail('COMPRESSION', 'native route requires supercompressionScheme NONE');
    const width = u(20),
        height = u(24),
        rawDepth = u(28),
        depth = rawDepth || 1,
        rawLayers = u(32),
        faces = u(36),
        n = u(40);
    if (
        !width ||
        !height ||
        width > 16384 ||
        height > 16384 ||
        depth > 16384 ||
        rawLayers > 65535 ||
        (faces !== 1 && faces !== 6) ||
        (faces === 6 && (rawDepth || rawLayers || width !== height)) ||
        (rawDepth && rawLayers)
    )
        fail('DIMENSION', 'expected a 2D, 2D array, cube or 3D native texture');
    // levelCount=0 requests mipmap generation for uncompressed formats; this path only promises explicitly supplied mips.
    if (!n || n > 1 + Math.floor(Math.log2(Math.max(width, height, depth))) || 80 + n * 24 > bytes.length)
        fail('LEVELS', 'invalid or implicit mip chain');
    const layers = faces === 6 ? 6 : Math.max(rawLayers, 1),
        type =
            faces === 6
                ? TextureType.CUBE
                : rawDepth
                  ? TextureType.TEX3D
                  : rawLayers
                    ? TextureType.TEX2D_ARRAY
                    : TextureType.TEX2D;
    const dfd = u(48),
        dfdLength = u(52),
        kvd = u(56),
        kvdLength = u(60),
        indexEnd = 80 + n * 24;
    if (
        u(16) !== f.componentBytes ||
        dfd < indexEnd ||
        dfd % 4 ||
        dfdLength < 44 ||
        dfd + dfdLength > bytes.length ||
        u(dfd) !== dfdLength ||
        u(dfd + 4) !== 0 ||
        v.getUint16(dfd + 8, true) !== 2 ||
        v.getUint16(dfd + 10, true) !== dfdLength - 4 ||
        (dfdLength - 28) % 16 ||
        v.getUint8(dfd + 12) !== f.model ||
        v.getUint8(dfd + 14) !== (f.srgb ? 2 : 1) ||
        v.getUint8(dfd + 16) !== f.block - 1 ||
        v.getUint8(dfd + 17) !== f.block - 1 ||
        v.getUint16(dfd + 18, true) !== 0 ||
        v.getUint8(dfd + 20) !== f.bytes ||
        bytes.subarray(dfd + 21, dfd + 28).some((b) => b !== 0)
    )
        fail('DESCRIPTOR', 'basic DFD must match the native vkFormat, transfer, block and plane');
    if (
        (kvdLength && (kvd < dfd + dfdLength || kvd % 4 || kvd + kvdLength > bytes.length)) ||
        (!kvdLength && kvd) ||
        u(64) ||
        u(68) ||
        u(72) ||
        u(76)
    )
        fail('METADATA', 'invalid metadata sections for native storage');
    const asciiIs = (raw: Uint8Array, s: string): boolean =>
        raw.length === s.length && raw.every((byte, i) => byte === s.charCodeAt(i));
    for (let cursor = kvd; cursor < kvd + kvdLength;) {
        if (cursor + 4 > kvd + kvdLength) fail('METADATA', 'incomplete key header');
        const size = u(cursor),
            begin = cursor + 4,
            end = begin + size,
            next = begin + Math.ceil(size / 4) * 4;
        if (!size || next > kvd + kvdLength) fail('METADATA', 'incomplete metadata entry');
        const raw = bytes.subarray(begin, end),
            terminator = raw.indexOf(0);
        if (terminator <= 0) fail('METADATA', 'invalid metadata key');
        const key = raw.subarray(0, terminator),
            swizzle = asciiIs(key, 'KTXswizzle'),
            orientation = asciiIs(key, 'KTXorientation');
        if (swizzle || orientation) {
            const value = raw.subarray(terminator + 1, raw[raw.length - 1] === 0 ? raw.length - 1 : raw.length);
            if (!asciiIs(value, swizzle ? 'rgba' : rawDepth ? 'rdi' : 'rd'))
                fail('LAYOUT', 'unsupported swizzle or orientation');
        }
        cursor = next;
    }
    const u64 = (offset: number) => {
        const hi = u(offset + 4);
        if (hi > 0x1fffff) fail('LEVELS', 'level offset/size is not a safe integer');
        return hi * 0x100000000 + u(offset);
    };
    const metaEnd = Math.max(dfd + dfdLength, kvd + kvdLength),
        levels: AirNativeKTX2Level[] = [];
    let previous = bytes.length;
    for (let i = 0; i < n; i++) {
        const entry = 80 + i * 24,
            start = u64(entry),
            length = u64(entry + 8),
            unpacked = u64(entry + 16);
        const w = Math.max(width >>> i, 1),
            h = Math.max(height >>> i, 1),
            d = Math.max(depth >>> i, 1);
        const slice = FormatSize(f.format, w, h, d),
            expected = slice * layers;
        if (
            !Number.isSafeInteger(expected) ||
            start < metaEnd ||
            start % Math.max(4, f.bytes) ||
            length !== expected ||
            unpacked !== length ||
            start + length > previous
        )
            fail('LEVELS', 'incorrect mip length, order or alignment at level ' + i);
        previous = start;
        const images: Uint8Array[] = [];
        for (let j = 0; j < layers; j++) images.push(bytes.subarray(start + j * slice, start + (j + 1) * slice));
        levels.push({ width: w, height: h, depth: d, images });
    }
    return {
        vkFormat,
        format: f.format,
        colorSpace: f.srgb ? 'srgb' : 'linear',
        type,
        width,
        height,
        depth,
        layers,
        levels,
    };
}
/** Allocate and upload original mips. The caller owns texture.destroy(). Never synthesizes RGBA from compressed native bytes. */
export function createAirNativeKTX2Texture(
    device: Device,
    bytes: Uint8Array,
    options: { role?: 'color' | 'data' } = {},
): Texture {
    const source = readAirNativeKTX2(bytes),
        caps = device.capabilities;
    if (options.role === 'data' && source.colorSpace === 'srgb')
        fail('COLOR_SPACE', 'normal and other data textures require a linear source');
    if (!(device.getFormatFeatures(source.format) & FormatFeatureBit.SAMPLED_TEXTURE))
        fail('DEVICE_FORMAT', 'device cannot sample ' + Format[source.format]);
    const limit =
        source.type === TextureType.CUBE
            ? caps.maxCubeMapTextureSize
            : source.type === TextureType.TEX3D
              ? caps.max3DTextureSize
              : caps.maxTextureSize;
    if (
        Math.max(source.width, source.height, source.depth) > limit ||
        (source.type === TextureType.TEX2D_ARRAY && source.layers > caps.maxArrayTextureLayers)
    )
        fail('DEVICE_LIMIT', 'texture exceeds the device dimension or layer limit');
    const texture = device.createTexture(
        new TextureInfo(
            source.type,
            TextureUsageBit.SAMPLED | TextureUsageBit.TRANSFER_DST | TextureUsageBit.TRANSFER_SRC,
            source.format,
            source.width,
            source.height,
            0,
            source.layers,
            source.levels.length,
            undefined,
            source.depth,
        ),
    );
    try {
        const componentBytes = formats.get(source.vkFormat)!.componentBytes;
        const views: Uint8Array[] = [],
            regions: BufferTextureCopy[] = [];
        source.levels.forEach((level, i) => {
            const r = new BufferTextureCopy();
            r.texExtent.width = level.width;
            r.texExtent.height = level.height;
            r.texExtent.depth = level.depth;
            r.texSubres.mipLevel = i;
            r.texSubres.layerCount = source.layers;
            for (const image of level.images) {
                // KTX offsets are relative to the file, not the underlying transport buffer.
                // WebGL makes Uint16Array/Float32Array views during native upload. Only
                // copy when a legal embedding offset makes that component view unaligned.
                views.push(image.byteOffset % componentBytes ? new Uint8Array(image) : image);
            }
            regions.push(r);
        });
        device.copyBuffersToTexture(views, texture, regions);
        return texture;
    } catch (e) {
        texture.destroy();
        throw e;
    }
}
