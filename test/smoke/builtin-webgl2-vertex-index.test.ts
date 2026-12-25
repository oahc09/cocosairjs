// Exercise the public registration path without booting a GPU or mutating the real asset registry.
import { registerBuiltinAirAssets } from '../../src/air/builtin/register';
import { effects } from '../../src/air/builtin/builtin-effects';
import { glsl4 } from '../../src/air/builtin/builtin-glsl4';

jest.mock('../../src/cocos/asset/asset-manager', () => ({ builtinResMgr: { addAsset: jest.fn() } }));
jest.mock('../../src/cocos/asset/assets/material', () => ({ Material: class { initialize(): void {} } }));
jest.mock('../../src/cocos/asset/assets/effect-asset', () => ({ EffectAsset: class { onLoaded(): void {} } }));
jest.mock('../../src/air/builtin/builtin-material', () => ({ initBuiltinMaterial: jest.fn() }));
jest.mock('../../src/air/builtin/builtin-effects', () => ({
    effects: [{ shaders: [{ glsl1: { vert: 'legacy vertex', frag: 'legacy fragment' } }] }],
}));
jest.mock('../../src/air/builtin/builtin-glsl4', () => ({
    glsl4: [[{
        vert: 'int my_gl_VertexIndex = gl_VertexIndex + gl_VertexIndex;',
        frag: 'int gl_VertexIndex = 42;',
    }]],
}));

test('only WebGL2 vertex stages lower complete gl_VertexIndex identifiers', () => {
    registerBuiltinAirAssets();
    const shader = effects[0].shaders[0] as unknown as import('../../src/cocos/asset/assets/effect-asset').EffectAsset.IShaderInfo;
    expect(shader.glsl3.vert).toBe('int my_gl_VertexIndex = gl_VertexID + gl_VertexID;');
    expect(shader.glsl3.frag).toBe('int gl_VertexIndex = 42;');
    expect(shader.glsl4).toBe(glsl4[0][0]);
    expect(shader.glsl4.vert).toBe('int my_gl_VertexIndex = gl_VertexIndex + gl_VertexIndex;');
    expect(shader.glsl1).toEqual({ vert: 'legacy vertex', frag: 'legacy fragment' });
});
