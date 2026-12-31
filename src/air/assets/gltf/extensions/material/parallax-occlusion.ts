/** AIR_materials_parallax_occlusion is a CocosAirJS extension, not a Khronos standard.
 * Bounded UV-only height ray march, R linear data. White=surface, black=maximum recess.
 */
import { API, deviceManager } from '../../../../../cocos/gfx';
import { GLTFError } from '../../diagnostics';
import type { GLTFExtensionHandler } from '../../extension-registry';
import type { GLTFParserContext } from '../../parser-context';
import { physicalScalars } from '../../material/features';
import type { TextureInfo } from '../../schema';
export const AIR_PARALLAX = 'AIR_materials_parallax_occlusion';
type Definition = { heightTexture?: TextureInfo; heightScale?: number; minLayers?: number; maxLayers?: number; boundary?: string };
export function parallaxOcclusionFactory(context: GLTFParserContext): GLTFExtensionHandler {
    void context;
    return {
        name: AIR_PARALLAX,
        support: () => deviceManager.gfxDevice?.gfxAPI === API.WEBGL
            ? { name: AIR_PARALLAX, status: 'device-dependent', reason: 'POM requires WebGL2/WebGPU explicit LOD' }
            : { name: AIR_PARALLAX, status: 'supported' },
        validate(ctx): void {
            for (const [i, material] of (ctx.json.materials || []).entries()) {
                const raw = material.extensions?.[AIR_PARALLAX];
                if (raw === undefined) continue;
                const fail = (reason: string): never => { throw new GLTFError('GLTF_EXTENSION_INVALID', 'material ' + i + ': ' + reason, AIR_PARALLAX); };
                if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('POM must be an object');
                const ext = raw as Definition, index = ext.heightTexture?.index;
                if (!Number.isSafeInteger(index) || index! < 0 || index! >= (ctx.json.textures?.length ?? 0)) fail('heightTexture must reference a valid texture');
                const scale = ext.heightScale ?? 0, min = ext.minLayers ?? 8, max = ext.maxLayers ?? 32;
                if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0 || scale > 0.25) fail('heightScale must be finite UV units in [0,0.25]');
                if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 4 || min > max || max > 64) fail('layers must satisfy 4 <= minLayers <= maxLayers <= 64');
                if ((ext.boundary ?? 'clamp') !== 'clamp') fail('POM supports clamp boundary only');
                if (scale>0 && ((material.alphaMode ?? 'OPAQUE') !== 'OPAQUE' || material.extensions?.KHR_materials_unlit !== undefined)) fail('active POM is an opaque lit UV-only effect; alpha cutout/blend/unlit not supported');
            }
        },
        extendMaterial(_i, f): void {
            const ext = f.source.extensions?.[AIR_PARALLAX] as Definition | undefined;
            if (!ext || deviceManager.gfxDevice?.gfxAPI === API.WEBGL) return;
            physicalScalars(f).parallax = { scale: ext.heightScale ?? 0, minLayers: ext.minLayers ?? 8, maxLayers: ext.maxLayers ?? 32 };
        },
    };
}
