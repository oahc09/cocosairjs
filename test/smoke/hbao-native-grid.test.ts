import { readFileSync } from 'fs';
import { resolve } from 'path';
import { EffectAsset } from '../../src/cocos/asset/assets/effect-asset';
import { deriveHbaoNativeGridShaders } from '../../src/air/builtin/hbao-native-grid';

function stock(): EffectAsset {
    const source = JSON.parse(
        readFileSync(resolve(__dirname, '../../vendor/builtin-source/generated/custom-effects.json'), 'utf8'),
    );
    return source.find((entry) => entry.name === 'pipeline/post-process/hbao');
}

test('derive exact native depth-grid stages without changing the stock, GL3, GL1 or combine source', () => {
    const effect = stock();
    const before = JSON.stringify(effect);
    const shaders = deriveHbaoNativeGridShaders(effect)!;
    expect(shaders).not.toBeNull();
    expect(JSON.stringify(effect)).toBe(before);
    for (const [i, shader] of shaders.entries()) {
        const previous = effect.shaders[i];
        expect(shader.hash).not.toBe(previous.hash);
        expect(shader.name).not.toBe(previous.name);
        expect(shader.glsl1).toEqual(previous.glsl1);
        expect(shader.glsl3).toEqual(previous.glsl3);
        expect(shader.glsl4.vert).toBe(previous.glsl4.vert);
        if (i === 3) expect(shader.glsl4.frag).toBe(previous.glsl4.frag);
        else {
            expect(shader.glsl4.frag).not.toContain('#define g_AOResolution cc_screenSize.xy');
            expect(shader.glsl4.frag).not.toContain('#define g_InvAOResolution cc_screenSize.zw');
            expect(shader.glsl4.frag).not.toContain('#define g_InvFullResolution cc_screenSize.zw');
            expect((shader.glsl4.frag.match(/textureSize\(DepthTex, 0\)/g) || []).length).toBe(3);
        }
    }
});

test.each(['hash', 'anchor', 'binding', 'duplicate'])('reject incompatible stock (%s) without mutation', (kind) => {
    const effect = stock(),
        shader = effect.shaders[0];
    if (kind === 'hash') shader.hash += 1;
    if (kind === 'anchor') shader.glsl4.frag = shader.glsl4.frag.replace('#define g_AOResolution cc_screenSize.xy', '');
    if (kind === 'binding')
        shader.glsl4.frag = shader.glsl4.frag.replace('uniform sampler2D DepthTex;', 'uniform sampler2D Other;');
    if (kind === 'duplicate') shader.glsl4.frag += '\n#define g_AOResolution cc_screenSize.xy';
    const before = JSON.stringify(effect);
    expect(deriveHbaoNativeGridShaders(effect)).toBeNull();
    expect(JSON.stringify(effect)).toBe(before);
});

// Actual Custom ProgramLibrary runtime observation, b9bd9276 WebGPU:
// upstream descriptor set 1 / binding 1 became native set 0 / binding 3;
// the exact stock shader hash and three macro anchors remained unchanged.
test('the true registered Custom program remap retains the native grid fix', () => {
    const effect = stock();
    for (const shader of effect.shaders) {
        shader.glsl4.frag = shader.glsl4.frag.replace(
            'layout(set = 1, binding = 1) uniform sampler2D DepthTex;',
            'layout(set = 0, binding = 3) uniform  sampler2D DepthTex;',
        );
    }
    const shaders = deriveHbaoNativeGridShaders(effect);
    expect(shaders).not.toBeNull();
    expect(shaders![0].glsl4.frag).toContain('layout(set = 0, binding = 3) uniform  sampler2D DepthTex;');
    expect(shaders![0].glsl4.frag).toContain('vec2(textureSize(DepthTex, 0))');
});
