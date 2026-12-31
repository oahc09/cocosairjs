import { getVariantKey, populateMacros, prepareDefines } from '../../src/cocos/render-scene/core/program-utils';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EffectAsset, Material, Vec4, createAirApp } from '../../src';
import { ProgramLib, selectNativeEffectWGSL } from '../../src/cocos/render-scene/core/program-lib';
import { API, ShaderInfo } from '../../src/cocos/gfx/base/define';
import { Device } from '../../src/cocos/gfx/base/device';
import { normalizeEffectShader } from '../../src/air/rendering/effect-json-contract';
import { prepareEffectForRegistration } from '../../tools/debug/effect-layout';

const optionalArrays = ['samplerTextures', 'samplers', 'textures', 'buffers', 'images', 'subpassInputs'];
function shader(name = 'test-effect') {
    return {
        name,
        glsl3: {
            vert: 'in vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}',
            frag: 'precision highp float; out vec4 color; void main(){color=vec4(1.0);}',
        },
        attributes: [{ name: 'a_position', format: 32, location: 0, defines: [] }],
    } as unknown as EffectAsset.IShaderInfo;
}

describe('compiled effect registration contract', () => {
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    test('shipped complete effect template passes preflight and creates a live editable material', () => {
        const json = JSON.parse(
            readFileSync(
                join(process.cwd(), 'skills/cocosair-materials-effects/references/minimal-effect.json'),
                'utf8',
            ),
        );
        const prepared = prepareEffectForRegistration(json).effect;
        const effect = Object.assign(new EffectAsset(), prepared);
        const material = new Material();
        try {
            effect.onLoaded();
            material.initialize({ effectAsset: effect });
            const tint = new Vec4(0, 0.5, 1, 1);
            material.setProperty('tint', tint);
            expect(material.passes).toHaveLength(1);
            expect(material.getProperty('tint')).toEqual(tint);
            expect(material.passes[0].getHandle('tint')).toBeDefined();
        } finally {
            material.destroy();
            EffectAsset.remove(effect);
            effect.destroy();
        }
    });
    test('native WGSL stages are explicit, WebGPU-only and survive ShaderInfo copying', () => {
        const source = shader();
        source.glsl4 = { ...source.glsl3 };
        source.wgsl = {
            vert: '@vertex fn main() -> @builtin(position) vec4f { return vec4f(0); }',
            frag: '@fragment fn draw() -> @location(0) vec4f { return vec4f(1); }',
            fragmentEntryPoint: 'draw',
        };
        const normalized = normalizeEffectShader(source);
        const info = new ShaderInfo();
        expect(selectNativeEffectWGSL({ gfxAPI: API.WEBGL2 } as Device, normalized, info)).toBe(false);
        expect(info.stages).toHaveLength(0);
        expect(selectNativeEffectWGSL({ gfxAPI: API.WEBGPU } as Device, normalized, info)).toBe(true);
        const clone = new ShaderInfo();
        clone.copy(info);
        expect(clone.stages.map((stage) => [stage.source, stage.wgslEntryPoint])).toEqual([
            [source.wgsl.vert, 'main'],
            [source.wgsl.frag, 'draw'],
        ]);
        expect(() => normalizeEffectShader({ ...source, wgsl: { frag: source.wgsl.frag } })).toThrow(/wgsl.vert/);
        expect(() => normalizeEffectShader({ ...source, glsl3: undefined })).toThrow(/glsl3.vert/);
        expect(() =>
            normalizeEffectShader({ ...source, wgsl: { ...source.wgsl, fragmentEntryPoint: 'bad-name' } }),
        ).toThrow(/wgsl.fragmentEntryPoint/);
    });

    test('six omitted resource arrays register and do not mutate caller JSON', () => {
        const source = shader();
        const library = new ProgramLib();
        const result = library.define(source);
        for (const key of optionalArrays) {
            expect((result as any)[key]).toEqual([]);
            expect((source as any)[key]).toBeUndefined();
        }
        expect(library.getTemplateInfo(source.name).gfxAttributes[0].name).toBe('a_position');
    });

    test.each(optionalArrays)('explicit invalid %s identifies field before any registration', (key) => {
        const effect = Object.assign(new EffectAsset(), {
            name: `invalid-${key}`,
            shaders: [shader(), { ...shader('bad'), [key]: null }],
        });
        expect(() => EffectAsset.register(effect)).toThrow(
            new RegExp(`AIR_E_EFFECT_JSON_TYPE.*invalid-${key}.*shaders\\[1\\].${key}`),
        );
        expect(EffectAsset.get(effect.name)).toBeNull();
        const library = new ProgramLib();
        expect(() => library.register(effect)).toThrow(/AIR_E_EFFECT_JSON_TYPE/);
        expect(library.getTemplate('test-effect')).toBeUndefined();
        effect.destroy();
    });

    test('missing required name produces a structured field error', () => {
        const source = shader() as any;
        delete source.name;
        try {
            normalizeEffectShader(source, 'owner', 'shaders[0]');
            throw new Error('expected rejection');
        } catch (error) {
            expect(error).toMatchObject({
                code: 'AIR_E_EFFECT_JSON_MISSING_FIELD',
                effect: 'owner',
                path: 'shaders[0].name',
            });
        }
    });

    test('missing hashes isolate different sources and attributes, and repeat registration is stable', () => {
        const library = new ProgramLib();
        const first = shader('first');
        const second = shader('second');
        second.attributes = [{ name: 'a_other', format: 32, location: 3, defines: [] }];
        second.glsl3 = { ...second.glsl3, vert: second.glsl3.vert.replace(/a_position/g, 'a_other') };
        const a = library.define(first);
        const b = library.define(second);
        expect(a.hash).not.toBe(b.hash);
        expect(library.getTemplateInfo('first').gfxAttributes[0].name).toBe('a_position');
        expect(library.getTemplateInfo('second').gfxAttributes[0].name).toBe('a_other');
        expect(library.define(first)).toBe(a);
        expect(normalizeEffectShader({ attributes: first.attributes, glsl3: first.glsl3, name: first.name }).hash).toBe(
            a.hash,
        );
        const normalized = normalizeEffectShader(first);
        normalized.glsl3.frag += '\n// edit after normalization';
        expect(normalizeEffectShader(normalized).hash).not.toBe(a.hash);
        const changedLayout = { ...first, attributes: [{ ...first.attributes[0], location: 2 }] };
        expect(normalizeEffectShader(changedLayout).hash).not.toBe(a.hash);
        expect(
            normalizeEffectShader({
                ...first,
                glsl3: { ...first.glsl3, frag: first.glsl3.frag + '\n// different source' },
            }).hash,
        ).not.toBe(a.hash);
    });

    test('explicit hash collisions reject before replacing a usable template', () => {
        const library = new ProgramLib();
        const first = { ...shader(), hash: 123 };
        const original = library.define(first);
        expect(() => library.define({ ...first, glsl3: { ...first.glsl3, frag: 'different' } })).toThrow(
            /AIR_E_EFFECT_HASH_COLLISION/,
        );
        expect(library.getTemplate(first.name)).toBe(original);
    });

    test('macro preparation does not change input identity on repeated define', () => {
        const library = new ProgramLib();
        const source = { ...shader(), defines: [{ name: 'USE_TEST', type: 'boolean' }] } as EffectAsset.IShaderInfo;
        const before = JSON.stringify(source);
        expect(library.define(source)).toBe(library.define(source));
        expect(JSON.stringify(source)).toBe(before);
    });

    test('onLoaded preserves the previous named effect when a template identity conflict rejects replacement', () => {
        const first = Object.assign(new EffectAsset(), {
            name: 'identity-rollback',
            shaders: [{ ...shader('identity-rollback-program'), hash: 278341279 }],
            techniques: [],
            combinations: [],
        });
        first.onLoaded();
        const next = Object.assign(new EffectAsset(), {
            name: first.name,
            shaders: [{ ...first.shaders[0], glsl3: { ...first.shaders[0].glsl3, frag: 'different source' } }],
            techniques: [],
            combinations: [],
        });
        try {
            expect(() => next.onLoaded()).toThrow(/AIR_E_EFFECT_HASH_COLLISION/);
            expect(EffectAsset.get(first.name)).toBe(first);
        } finally {
            next.destroy();
            first.destroy();
        }
    });
});

describe('shader macro cache identity', () => {
    test.each([false, true])('actual one-target morph shadow variants retain independent alpha keys (uber=%s)', (uber) => {
        // Frozen effect metadata's [2, 8] count range under-reports a legal
        // one-target glTF; the generated source receives 1 and must stay 1.
        const program = { hash: 2043124767, uber, builtins: { statistics: {} }, defines: [
            { name: 'CC_USE_MORPH', type: 'boolean' },
            { name: 'CC_MORPH_TARGET_COUNT', type: 'number', range: [2, 8] },
            { name: 'USE_ALPHA_TEST', type: 'boolean' },
            { name: 'AIR_GLTF_OPAQUE', type: 'boolean' },
        ] } as any;
        populateMacros(program);
        const opaque = { CC_USE_MORPH: true, CC_MORPH_TARGET_COUNT: 1, USE_ALPHA_TEST: false, AIR_GLTF_OPAQUE: true };
        const mask = { CC_USE_MORPH: true, CC_MORPH_TARGET_COUNT: 1, USE_ALPHA_TEST: true, AIR_GLTF_OPAQUE: false };
        expect(prepareDefines(opaque, program.defines)[1].value).toBe('1');
        expect(prepareDefines(mask, program.defines)[1].value).toBe('1');
        expect(getVariantKey(program, opaque)).not.toBe(getVariantKey(program, mask));
        const keys = new Set<string>();
        for (const count of [1, 2, 8, 9]) {
            for (const alpha of [false, true]) {
                keys.add(getVariantKey(program, { CC_USE_MORPH: true, CC_MORPH_TARGET_COUNT: count, USE_ALPHA_TEST: alpha, AIR_GLTF_OPAQUE: !alpha }));
            }
        }
        expect(keys.size).toBe(8);
        expect(getVariantKey(program, { CC_USE_MORPH: true, CC_MORPH_TARGET_COUNT: 1 }))
            .toBe(getVariantKey(program, { CC_USE_MORPH: true, CC_MORPH_TARGET_COUNT: 1, USE_ALPHA_TEST: false, AIR_GLTF_OPAQUE: false }));
    });
    test('explicit numeric zero differs from the negative default', () => {
        const def = { name: 'SIGNED', type: 'number', range: [-2, 2], _offset: 0, _map: (v: number) => v + 2 } as const;
        const program = { defines: [def], hash: 5, uber: false } as any;
        expect(getVariantKey(program, {})).toBe(getVariantKey(program, { SIGNED: -2 }));
        expect(getVariantKey(program, { SIGNED: 0 })).not.toBe(getVariantKey(program, {}));
        expect(prepareDefines({ SIGNED: 0 }, program.defines)[0]).toMatchObject({ value: '0', isDefault: false });
        expect(prepareDefines({ SIGNED: -2 }, program.defines)[0].isDefault).toBe(true);
    });
    test('uber variant keys distinguish offset and mapped value boundaries', () => {
        const program = {
            defines: [
                { name: 'A', _offset: 1, _map: (v: number) => v },
                { name: 'B', _offset: 12, _map: (v: number) => v },
            ],
            hash: 5,
            uber: true,
        } as any;
        expect(getVariantKey(program, { A: 23 })).not.toBe(getVariantKey(program, { B: 3 }));
        expect(getVariantKey(program, { A: 0, B: 0 })).toBe(getVariantKey(program, {}));
    });
});
