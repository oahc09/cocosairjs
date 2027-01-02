/** Khronos ratified KHR_materials_retroreflection: linear R map and default weight zero.
 * MRM reflects outgoing V about N before evaluating a reciprocal microfacet lobe.
 * The primary/additive direct paths and ordinary environment cube are implemented;
 * probe/planar IBL coverage remains separately documented.
 */
import { GLTFError } from '../../diagnostics';
import type { GLTFExtensionHandler } from '../../extension-registry';
import type { GLTFParserContext } from '../../parser-context';
import { physicalScalars } from '../../material/features';
import type { TextureInfo } from '../../schema';
export const KHR_RETROREFLECTION = 'KHR_materials_retroreflection';
type Definition = { retroreflectionFactor?: number; retroreflectionTexture?: TextureInfo };
export function retroreflectionFactory(context: GLTFParserContext): GLTFExtensionHandler {
    void context;
    return {
        name: KHR_RETROREFLECTION,
        support: () => ({ name: KHR_RETROREFLECTION, status: 'supported', reason:'Primary and additive direct MRM; ordinary environment cube; reflection probe/planar combinations not fully verified' }),
        validate(ctx): void {
            for(const [i,m] of (ctx.json.materials||[]).entries()){
                const raw=m.extensions?.[KHR_RETROREFLECTION]; if(raw===undefined)continue;
                const fail=(reason:string):never=>{throw new GLTFError('GLTF_EXTENSION_INVALID','material '+i+': '+reason,KHR_RETROREFLECTION);};
                if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('retroreflection extension must be an object');
                if(m.extensions?.KHR_materials_unlit!==undefined||m.extensions?.KHR_materials_pbrSpecularGlossiness!==undefined)fail('retroreflection excludes unlit and pbrSpecularGlossiness');
                const e=raw as Definition, w=e.retroreflectionFactor??0;
                if(typeof w!=='number'||!Number.isFinite(w)||w<0||w>1)fail('retroreflectionFactor must be finite in [0,1]');
                if(e.retroreflectionTexture!==undefined){const t=e.retroreflectionTexture;if(!t||!Number.isSafeInteger(t.index)||t.index<0||t.index>=(ctx.json.textures?.length??0))fail('retroreflectionTexture must reference a valid texture');}
            }
        },
        extendMaterial(_i,f):void {
            const e=f.source.extensions?.[KHR_RETROREFLECTION] as Definition|undefined;
            if(e)physicalScalars(f).retroreflection={factor:e.retroreflectionFactor??0};
        },
    };
}
