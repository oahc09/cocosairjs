import { Format } from '../../../../cocos/gfx';

/** Only a normal slot can interpret a genuine two-component texture as an XY normal. */
export function gltfNormalEncoding(format: Format): { rg: boolean; snorm: boolean } {
    return {
        rg: format === Format.RG8 || format === Format.RG8SN || format === Format.BC5 || format === Format.BC5_SNORM,
        snorm: format === Format.RG8SN || format === Format.BC5_SNORM,
    };
}

/** glTF's isolated shader decodes color slots itself; data slots must see unchanged bytes.
 *  Reinterpret a raw container's identical compressed payload as linear storage.
 *  Standalone KTX/ASTC callers retain their explicit hardware color space. */
export function gltfStorageFormat(format: Format): Format {
    if (format >= Format.ASTC_SRGBA_4X4 && format <= Format.ASTC_SRGBA_12X12) {
        return format - Format.ASTC_SRGBA_4X4 + Format.ASTC_RGBA_4X4;
    }
    switch (format) {
        case Format.SRGB8:
            return Format.RGB8;
        case Format.SRGB8_A8:
            return Format.RGBA8;
        case Format.BC1_SRGB:
            return Format.BC1;
        case Format.BC1_SRGB_ALPHA:
            return Format.BC1_ALPHA;
        case Format.BC2_SRGB:
            return Format.BC2;
        case Format.BC3_SRGB:
            return Format.BC3;
        case Format.BC7_SRGB:
            return Format.BC7;
        case Format.ETC2_SRGB8:
            return Format.ETC2_RGB8;
        case Format.ETC2_SRGB8_A1:
            return Format.ETC2_RGB8_A1;
        case Format.ETC2_SRGB8_A8:
            return Format.ETC2_RGBA8;
        default:
            return format;
    }
}
