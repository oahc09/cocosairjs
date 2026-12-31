import { TextDecoder, TextEncoder } from 'util';
import { createAirApp, GLTFLoader, Vec4 } from '../../src';
import type { GLTFParserContext } from '../../src/air/assets/gltf/parser-context';
import { parallaxOcclusionFactory, AIR_PARALLAX } from '../../src/air/assets/gltf/extensions/material/parallax-occlusion';
import { retroreflectionFactory, KHR_RETROREFLECTION } from '../../src/air/assets/gltf/extensions/material/retroreflection';
import { createMaterialFeatures, physicalScalars } from '../../src/air/assets/gltf/material/features';
import { createGLTFMaterial } from '../../src/air/assets/gltf/material';
import { textureTransformFactory } from '../../src/air/assets/gltf/extensions/texture/transform';
import { Texture2D } from '../../src/cocos/asset/assets/texture-2d';
import { fixture, toGLB } from '../fixtures/gltf/fixture';
Object.assign(globalThis, { TextDecoder, TextEncoder });
const ctx = (materials: unknown[] = []) => ({ json: { materials, textures: [{}, {}, {}] } }) as GLTFParserContext;
const pom = (e: unknown, extra: Record<string, unknown> = {}) => ({ ...extra, extensions: { [AIR_PARALLAX]: e } });
const retro = (e: unknown, extra: Record<string, unknown> = {}) => ({ extensions: { ...extra, [KHR_RETROREFLECTION]: e } });
const read = (m: ReturnType<typeof createGLTFMaterial>, key: string) => {
    const v = new Vec4();
    m.passes[0].getUniform(m.passes[0].getHandle(key), v);
    return [v.x, v.y, v.z, v.w];
};
describe('glTF UV-only parallax and MRM extension integration', () => {
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    test.each([
        null, [], {}, { heightTexture: { index: 3 } },
        { heightTexture: { index: 0 }, heightScale: -1 },
        { heightTexture: { index: 0 }, heightScale: .3 },
        { heightTexture: { index: 0 }, minLayers: 32, maxLayers: 4 },
        { heightTexture: { index: 0 }, maxLayers: 65 },
        { heightTexture: { index: 0 }, boundary: 'discard' },
    ])('POM rejects invalid parameter case %p', e => {
        expect(() => parallaxOcclusionFactory(ctx()).validate!(ctx([pom(e)]))).toThrow();
    });
    test('POM rejects active cutout; disabled scale selects standard material', () => {
        const h = parallaxOcclusionFactory(ctx());
        expect(() => h.validate!(ctx([pom({ heightTexture: { index: 0 }, heightScale: .12 }, { alphaMode: 'MASK' })]))).toThrow(/opaque/);
        const f = createMaterialFeatures(0, pom({ heightTexture: { index: 0 } }));
        h.extendMaterial!(0, f, ctx());
        expect(physicalScalars(f).parallax).toEqual({ scale: 0, minLayers: 8, maxLayers: 32 });
        const m = createGLTFMaterial(f, [], false);
        expect(m.effectAsset!.name).toBe('air-gltf-standard');
        m.destroy();
    });
    test.each([
        null, [], { retroreflectionFactor: -1 }, { retroreflectionFactor: 2 },
        { retroreflectionFactor: Infinity }, { retroreflectionTexture: null }, { retroreflectionTexture: { index: 3 } },
    ])('retro validates ratified factor and texture %p', e => {
        expect(() => retroreflectionFactory(ctx()).validate!(ctx([retro(e)]))).toThrow();
    });
    test('retro excludes unlit and spec-gloss; default and factor-zero retain historical effect', () => {
        const h = retroreflectionFactory(ctx());
        for (const n of ['KHR_materials_unlit', 'KHR_materials_pbrSpecularGlossiness']) {
            expect(() => h.validate!(ctx([retro({}, { [n]: {} })]))).toThrow(/excludes/);
        }
        const f = createMaterialFeatures(0, retro({ retroreflectionTexture: { index: 0 } }));
        h.extendMaterial!(0, f, ctx());
        expect(physicalScalars(f).retroreflection).toEqual({ factor: 0 });
        const m = createGLTFMaterial(f, [], false);
        expect(m.effectAsset!.name).toBe('air-gltf-standard');
        m.destroy();
    });
    test('actual material creation binds independent effective UV sets, bitmask and linear factor', () => {
        const f = createMaterialFeatures(0, {
            pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 0 } },
            extensions: {
                [AIR_PARALLAX]: { heightTexture: { index: 1, extensions: { KHR_texture_transform: { texCoord: 1, scale: [.8, 1], offset: [.1, 0] } } }, heightScale: .12 },
                [KHR_RETROREFLECTION]: { retroreflectionFactor: .65, retroreflectionTexture: { index: 2, texCoord: 1 } },
            },
        });
        for (const h of [parallaxOcclusionFactory(ctx()), retroreflectionFactory(ctx()), textureTransformFactory(ctx())]) h.extendMaterial!(0,f,ctx());
        expect(f.uv.parallaxHeight?.texCoord).toBe(1);
        const textures = [new Texture2D(), new Texture2D(), new Texture2D()];
        const m = createGLTFMaterial(f, textures, false);
        try {
            expect(m.effectAsset!.name).toBe('air-gltf-physical');
            expect(m.getProperty('parallaxHeightMap')).toBe(textures[1]);
            expect(m.getProperty('retroreflectionMap')).toBe(textures[2]);
            expect(read(m, 'airParallaxParams')[0]).toBeCloseTo(.12);
            expect(read(m,'airParallaxMask')[0]).toBe(2 ** 20);
            expect(read(m,'airParallaxUV0')[0]).toBeCloseTo(.8);
            expect(read(m,'airRetroreflectionParams')[0]).toBeCloseTo(.65);
        } finally { m.destroy(); textures.forEach(t=>t.destroy()); }
    });
    test('roundtrips required ratified extension through standard glTF entry point', async () => {
        const f = fixture();
        f.json.meshes![0].primitives[0].material = 0;
        f.json.materials = [retro({ retroreflectionFactor: .8 })];
        f.json.extensionsUsed = [KHR_RETROREFLECTION];
        f.json.extensionsRequired = [KHR_RETROREFLECTION];
        const asset = await new GLTFLoader().parseAsync(toGLB(f.json, f.bin));
        expect(asset.materials[0].effectAsset!.name).toBe('air-gltf-physical');
        expect(read(asset.materials[0], 'airRetroreflectionParams')[0]).toBeCloseTo(.8);
        asset.destroy();
    });
});
