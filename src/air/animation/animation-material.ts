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
import { Format, ShaderStageFlagBit, Type } from '../../cocos/gfx';
import { AIR_INSTANCE_ATTRIBUTES } from '../rendering/instance-material';

const skinPosition = `
in vec4 a_airJoint;
in vec4 a_airWeight;
vec3 samplePosition(int base) {
    vec3 position = vec3(0.0);
    for (int i = 0; i < 4; i++) {
        float w = a_airWeight[i];
        if (w == 0.0) continue;
        int index = base + int(a_airJoint[i]) * 3;
        vec4 bindPosition = vec4(a_position, 1.0);
        position += w * vec3(dot(fetchTexel(index), bindPosition),
                             dot(fetchTexel(index + 1), bindPosition),
                             dot(fetchTexel(index + 2), bindPosition));
    }
    return position / dot(a_airWeight, vec4(1.0));
}`;
const vatPosition = `vec3 samplePosition(int base) { return fetchTexel(base + gl_VertexID).xyz; }`;

function createEffect(skin: boolean): EffectAsset {
    const name = skin ? 'air-animated-skin-v1' : 'air-animated-vat-v1';
    const constants = 'layout(set=1,binding=0) uniform Constants {vec4 timing; vec4 limits; vec4 baseColor;};';
    const vert = `precision highp float;
precision highp int;
layout(set=0,binding=1) uniform CCCamera {
    mat4 cc_matView; mat4 cc_matViewInv; mat4 cc_matProj; mat4 cc_matProjInv; mat4 cc_matViewProj;
};
layout(set=2,binding=0) uniform CCLocal {mat4 cc_matWorld;};
${constants}
layout(set=1,binding=1) uniform highp sampler2D animationAtlas;
in vec3 a_position;
in vec4 i_airMat0; in vec4 i_airMat1; in vec4 i_airMat2; in vec4 i_airColor;
vec4 fetchTexel(int index) {
    int width = textureSize(animationAtlas, 0).x;
    return texelFetch(animationAtlas, ivec2(index % width, index / width), 0);
}
${skin ? skinPosition : vatPosition}
void main() {
    mat4 model = cc_matWorld * mat4(vec4(i_airMat0.xyz, 0), vec4(i_airMat1.xyz, 0), vec4(i_airMat2.xyz, 0),
                                     vec4(i_airMat0.w, i_airMat1.w, i_airMat2.w, 1));
    float distanceToCamera = distance(model[3].xyz, cc_matViewInv[3].xyz);
    vec3 position = a_position;
    if (distanceToCamera < limits.y) {
        float speed = i_airColor.w > 0.5 ? i_airColor.y : -i_airColor.y;
        float frame = fract(timing.x * speed + i_airColor.x) * timing.y;
        int stride = int(timing.z);
        int current = min(int(frame), int(timing.y) - 1);
        position = samplePosition(current * stride);
        if (distanceToCamera < limits.x && timing.y > 1.0) {
            int next = (current + 1) % int(timing.y);
            position = mix(position, samplePosition(next * stride), fract(frame));
        }
    }
    gl_Position = cc_matViewProj * model * vec4(position, 1.0);
}`;
    const frag = `precision highp float;
${constants}
layout(location=0) out vec4 cc_FragColor;
vec4 CCFragOutput(vec4 color) {
    vec3 c = max(color.rgb, vec3(0));
    color.rgb = mix(1.055 * pow(c, vec3(1.0 / 2.4)) - .055, c * 12.92, lessThanEqual(c, vec3(.0031308)));
    return color;
}
void main() { cc_FragColor = CCFragOutput(baseColor); }`;
    const strip = (s: string) => s.replace(/layout\s*\([^)]*\)\s*/g, '');
    const effect = Object.assign(new EffectAsset(), {
        name,
        techniques: [
            {
                passes: [
                    {
                        program: name,
                        rasterizerState: { cullMode: 0 },
                        depthStencilState: { depthTest: true, depthWrite: true },
                        blendState: { targets: [{ blend: false }] },
                        properties: {
                            timing: { type: Type.FLOAT4, value: [0, 1, 1, 0] },
                            limits: { type: Type.FLOAT4, value: [1, 1, 0, 0] },
                            baseColor: { type: Type.FLOAT4, value: [1, 1, 1, 1] },
                            animationAtlas: { type: Type.SAMPLER2D, value: 'white' },
                        },
                    },
                ],
            },
        ],
        shaders: [
            {
                name,
                glsl4: { vert, frag },
                glsl3: { vert: strip(vert), frag: strip(frag) },
                defines: [],
                builtins: {
                    statistics: {
                        CC_EFFECT_USED_VERTEX_UNIFORM_VECTORS: 39,
                        CC_EFFECT_USED_FRAGMENT_UNIFORM_VECTORS: 3,
                    },
                    globals: {
                        blocks: [{ name: 'CCCamera', set: 0, binding: 1, defines: [] }],
                        samplerTextures: [],
                        buffers: [],
                        images: [],
                    },
                    locals: {
                        blocks: [{ name: 'CCLocal', set: 2, binding: 0, defines: [] }],
                        samplerTextures: [],
                        buffers: [],
                        images: [],
                    },
                },
                attributes: [
                    { name: 'a_position', format: Format.RGB32F, location: 0, defines: [] },
                    ...(skin
                        ? ['a_airJoint', 'a_airWeight'].map((attr, i) => ({
                              name: attr,
                              format: Format.RGBA32F,
                              location: i + 1,
                              defines: [],
                          }))
                        : []),
                    ...AIR_INSTANCE_ATTRIBUTES.map((attr, i) => ({
                        name: attr,
                        format: Format.RGBA32F,
                        location: i + 8,
                        isInstanced: true,
                        defines: [],
                    })),
                ],
                blocks: [
                    {
                        name: 'Constants',
                        set: 1,
                        binding: 0,
                        stageFlags: ShaderStageFlagBit.VERTEX | ShaderStageFlagBit.FRAGMENT,
                        members: ['timing', 'limits', 'baseColor'].map((member) => ({
                            name: member,
                            type: Type.FLOAT4,
                            count: 1,
                        })),
                    },
                ],
                samplerTextures: [
                    {
                        name: 'animationAtlas',
                        set: 1,
                        binding: 1,
                        type: Type.SAMPLER2D,
                        count: 1,
                        stageFlags: ShaderStageFlagBit.VERTEX,
                        defines: [],
                    },
                ],
            },
        ],
        combinations: [],
    });
    effect.onLoaded();
    return effect;
}

const effects = new Map<boolean, EffectAsset>();
export function createAnimationMaterial(skin: boolean): Material {
    let effect = effects.get(skin);
    if (!effect?.isValid || EffectAsset.get(effect.name) !== effect) {
        effect = createEffect(skin);
        effects.set(skin, effect);
    }
    const material = new Material();
    try {
        material.initialize({ effectAsset: effect });
        return material;
    } catch (error) {
        material.destroy();
        throw error;
    }
}
