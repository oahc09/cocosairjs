import { ImageAsset, compressType } from '../../cocos/asset/assets/image-asset';
import {
    API,
    BufferTextureCopy,
    Device,
    Format,
    FormatFeatureBit,
    Texture,
    TextureInfo,
    TextureType,
    TextureUsageBit,
    formatAlignment,
} from '../../cocos/gfx';

/** Standalone 2D ASTC, one mip. The file carries a footprint but no color-space tag. */
export function readAirRawASTC(bytes: Uint8Array): { width: number; height: number; format: Format; data: Uint8Array } {
    if (bytes.length < 16 || bytes[0] !== 0x13 || bytes[1] !== 0xab || bytes[2] !== 0xa1 || bytes[3] !== 0x5c) {
        throw new Error('AIR_E_ASTC_HEADER: expected standalone ASTC');
    }
    const image = ImageAsset.parseCompressedTextures(bytes, compressType.ASTC);
    return {
        width: image.width,
        height: image.height,
        format: image.format as number as Format,
        data: image._data as Uint8Array,
    };
}

/** Native upload only. Supply the intended color space. The caller owns the result. */
export function createAirRawASTCTexture(device: Device, bytes: Uint8Array, colorSpace: 'linear' | 'srgb'): Texture {
    const source = readAirRawASTC(bytes);
    if (colorSpace !== 'linear' && colorSpace !== 'srgb')
        throw new Error('AIR_E_ASTC_COLOR_SPACE: explicit color space required');
    const format =
        colorSpace === 'linear' ? source.format : source.format - Format.ASTC_RGBA_4X4 + Format.ASTC_SRGBA_4X4;
    if (!(device.getFormatFeatures(format) & FormatFeatureBit.SAMPLED_TEXTURE)) {
        throw Object.assign(new Error('AIR_E_ASTC_DEVICE_FORMAT: ' + Format[format]), {
            code: 'AIR_E_ASTC_DEVICE_FORMAT',
        });
    }
    if (Math.max(source.width, source.height) > device.capabilities.maxTextureSize)
        throw new Error('AIR_E_ASTC_DEVICE_LIMIT');
    const block = formatAlignment(format);
    // WebGPU requires base-level compressed dimensions to be block multiples.
    // Padding would silently change the texture's UV mapping.
    if (device.gfxAPI === API.WEBGPU && (source.width % block.width || source.height % block.height)) {
        throw Object.assign(new Error('AIR_E_ASTC_DEVICE_LAYOUT: WebGPU requires a block-aligned base level'), {
            code: 'AIR_E_ASTC_DEVICE_LAYOUT',
        });
    }
    const texture = device.createTexture(
        new TextureInfo(
            TextureType.TEX2D,
            TextureUsageBit.SAMPLED | TextureUsageBit.TRANSFER_DST,
            format,
            source.width,
            source.height,
        ),
    );
    try {
        const region = new BufferTextureCopy();
        region.texExtent.width = source.width;
        region.texExtent.height = source.height;
        device.copyBuffersToTexture([source.data], texture, [region]);
        return texture;
    } catch (error) {
        texture.destroy();
        throw error;
    }
}
