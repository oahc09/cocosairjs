/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
import { EffectAsset } from '../../cocos/asset/assets/effect-asset';
import { Material } from '../../cocos/asset/assets/material';
import type { Texture2D } from '../../cocos/asset/assets/texture-2d';
import { Vec4 } from '../../cocos/core/math/vec4';
import { director } from '../../cocos/game/director';
import { API, SampleType, ShaderStageFlagBit, Type, Uniform } from '../../cocos/gfx';
import { normalizeEffectShader } from './effect-json-contract';
import type { AirRenderTarget } from './render-target';

const NAME = 'air-soft-particle';
const DEPTH = 'airParticleDepth';
const FADE = 'airParticleFade';
const sampler: EffectAsset.ISamplerTextureInfo = {
    name: DEPTH, binding: 3, type: Type.SAMPLER2D, count: 1,
    sampleType: SampleType.FLOAT, stageFlags: ShaderStageFlagBit.FRAGMENT,
};

function fragment(source: string, explicitBindings: boolean): string {
    const tint = 'vec4 tintColor;';
    const finish = 'return CCFragOutput(col);';
    if (!source.includes(tint) || !source.includes(finish)) {
        throw new Error('[AIR_PARTICLE_SOFT_SHADER] Unsupported native particle shader layout.');
    }
    return source.replace(tint, tint + '\n  highp vec4 airParticleFade;').replace('vec4 add () {', `
${explicitBindings ? 'layout(set = 1, binding = 3) ' : ''}uniform highp sampler2D airParticleDepth;
highp float airEyeDistance(highp vec2 uv, highp float depth) {
    highp vec4 eye = cc_matProjInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return -eye.z / eye.w;
}
highp float airSoftFade() {
    if (airParticleFade.x <= 0.0) return 1.0;
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(airParticleDepth, 0);
    highp float depth = texelFetch(airParticleDepth, clamp(pixel, ivec2(0), size - 1), 0).r;
    if (depth >= 1.0) return 1.0;
    highp vec2 uv = gl_FragCoord.xy / vec2(size);
    return clamp((airEyeDistance(uv, depth) - airEyeDistance(uv, gl_FragCoord.z)) / airParticleFade.x, 0.0, 1.0);
}
vec4 add () {`).replace(finish, 'col.a *= airSoftFade();\n  ' + finish);
}

function getEffect(): EffectAsset {
    const existing = EffectAsset.get(NAME);
    if (existing) return existing;
    const builtin = EffectAsset.get('builtin-particle')!;
    const additive = builtin.techniques[0].passes[0];
    const source = builtin.shaders.find((shader) => shader.name === additive.program)!;
    const appendFade = (blocks: EffectAsset.IBlockInfo[]): EffectAsset.IBlockInfo[] =>
        blocks.map((block) => block.name === 'FragConstants'
                ? { ...block, members: [...block.members, new Uniform(FADE, Type.FLOAT4, 1)] }
            : block);
    const shader = normalizeEffectShader({
        ...source,
        name: NAME,
        hash: undefined,
        glsl3: { ...source.glsl3, frag: fragment(source.glsl3.frag, false) },
        glsl4: { ...source.glsl4, frag: fragment(source.glsl4.frag, true) },
        blocks: appendFade(source.blocks),
        samplerTextures: [...source.samplerTextures, sampler],
        descriptors: source.descriptors.map((entry) => entry.rate === 1
            ? { ...entry, blocks: appendFade(entry.blocks), samplerTextures: [...entry.samplerTextures, sampler] }
            : entry),
    }, NAME);
    const effect = Object.assign(new EffectAsset(), {
        name: NAME,
        hideInEditor: true,
        techniques: [{ passes: [{ ...additive, program: NAME, properties: {
            ...additive.properties, [FADE]: { value: [1, 0, 0, 0], type: Type.FLOAT4 },
        } }] }],
        shaders: [shader],
    });
    effect.onLoaded();
    return effect;
}

export interface AirSoftParticleMaterialOptions {
    /** Full-size opaque-only capture using the same projection and viewport as the particle camera. */
    depthTarget: AirRenderTarget;
    /** Distance in view-space units over which intersections fade. Zero disables the fade. */
    fadeDistance: number;
    texture?: Texture2D;
}

/** Native additive CPU particle vertex shader with a WebGL2 scene-depth fade. */
export function createAirSoftParticleMaterial(options: AirSoftParticleMaterialOptions): {
    material: Material;
    dispose(): void;
} {
    const { depthTarget, fadeDistance, texture } = options;
    if (director.root?.device.gfxAPI !== API.WEBGL2 || !depthTarget.depthTexture || depthTarget.info.disposed ||
        !Number.isFinite(fadeDistance) || fadeDistance < 0) {
        throw new Error('[AIR_PARTICLE_SOFT_DEPTH] Use WebGL2, a live depth capture and a nonnegative fade distance.');
    }
    const material = new Material();
    try {
        material.initialize({ effectAsset: getEffect() });
        material.setProperty(FADE, new Vec4(fadeDistance, 0, 0, 0));
        if (texture) material.setProperty('mainTexture', texture);
        const unbind = depthTarget.bindDepth(material, DEPTH);
        let disposed = false;
        return { material, dispose(): void {
            if (disposed) return;
            disposed = true;
            try { unbind(); } finally { material.destroy(); }
        } };
    } catch (error) {
        material.destroy();
        throw error;
    }
}
