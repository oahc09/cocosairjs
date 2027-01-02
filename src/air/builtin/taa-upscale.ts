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
import { Type, Uniform } from '../../cocos/gfx';

// Derive only from the frozen stock effect, keep the stock program and
// pass layout intact. Extra samplers are material-local, not render-graph ABI.
const NAME = 'air/temporal-upscale-webgl2';
const STOCK = 'pipeline/post-process/taa';
const PROGRAM = STOCK + '|vs|fs';
const HASH = 905303758;
const BLOCK_END = '  mat4 taaPrevViewProj;';
const FRAG_START = 'vec3 screen2WS(';

const RESOLVE = `
uniform highp sampler2D airPrevDepthTex;
uniform highp sampler2D airObjectMotionTex;
layout(location = 0) out vec4 fragColor;

ivec2 airPixel(vec2 uv, ivec2 extent) {
    return clamp(ivec2(floor(uv * vec2(extent))), ivec2(0), extent - ivec2(1));
}
bool airInside(vec2 uv) {
    return all(greaterThanEqual(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
}
float airEyeDepth(float raw, mat4 inverseProjection) {
    vec4 view = inverseProjection * vec4(0.0, 0.0, raw * 2.0 - 1.0, 1.0);
    return abs(view.z / view.w);
}
bool airSameDepth(float a, float b) {
    return abs(a - b) <= max(0.01, b * 0.015);
}
float airSinc(float x) {
    if (abs(x) < 0.00001) return 1.0;
    return sin(3.14159265359 * x) / (3.14159265359 * x);
}
float airWeight(float d) {
    return airTemporalOptions.y > 0.5
        ? (abs(d) < 2.0 ? airSinc(d) * airSinc(d * 0.5) : 0.0)
        : max(0.0, 1.0 - abs(d));
}
bool airInBox(vec4 box, vec2 uv) {
    return all(greaterThanEqual(uv, box.xy)) && all(lessThanEqual(uv, box.zw));
}
bool airRigidReject(vec2 raster, vec2 history) {
    if (taaParams1.w >= 0.0) return false;
    int counts = int(-taaParams1.w) - 1;
    for (int i = 0; i < 8; ++i) {
        if (i < counts % 16 && airInBox(texelFetch(motionMaskTex, ivec2(i,0),0), raster)) return true;
        if (i < counts / 16 && airInBox(texelFetch(motionMaskTex, ivec2(i+8,0),0), history)) return true;
    }
    return false;
}
void main () {
    ivec2 extent = textureSize(depthTex, 0);
    if (airTemporalOptions.x > 0.5) {
        fragColor = vec4(texelFetch(depthTex, airPixel(v_uv, extent), 0).r, 0.0, 0.0, 1.0);
        return;
    }
    // Resolve stable native output coordinates against the jittered scene raster.
    vec2 raster = v_uv - taaParams1.xy * 0.5;
    ivec2 center = airPixel(raster, extent);
    vec2 centerUV = (vec2(center) + 0.5) / vec2(extent);
    float raw = texelFetch(depthTex, center, 0).r;
    float eye = airEyeDepth(raw, cc_matProjInv);
    ivec2 colorExtent = textureSize(inputTexture, 0);
    vec2 pixel = raster * vec2(colorExtent) - 0.5;
    ivec2 base = ivec2(floor(pixel));
    vec4 centerColor = texelFetch(inputTexture, airPixel(centerUV, colorExtent), 0);
    vec4 lo = centerColor, hi = centerColor, sum = vec4(0.0);
    float weightSum = 0.0;
    // At a native-upscale silhouette the source pixel footprint can straddle
    // two depths. Reconstruct positive bilinear coverage in that footprint
    // rather than extending the center layer over the entire output pixel.
    // Same-layer Lanczos and native-resolution sampling stay unchanged.
    bool upscale = any(greaterThan(taaTextureSize.xy, taaTextureSize.zw));
    bool mixedCoverage = false;
    vec4 coverage = vec4(0.0), coverageLo = centerColor, coverageHi = centerColor;
    for (int y = -1; y <= 2; ++y) {
        for (int x = -1; x <= 2; ++x) {
            ivec2 p = clamp(base + ivec2(x,y), ivec2(0), colorExtent - 1);
            vec2 sampleUV = (vec2(p) + 0.5) / vec2(colorExtent);
            float d = airEyeDepth(texelFetch(depthTex, airPixel(sampleUV, extent), 0).r, cc_matProjInv);
            bool sameLayer = airSameDepth(d, eye);
            if (upscale && x >= 0 && x <= 1 && y >= 0 && y <= 1) {
                vec2 delta = abs(vec2(base + ivec2(x,y)) - pixel);
                float coverageWeight = max(0.0, 1.0 - delta.x) * max(0.0, 1.0 - delta.y);
                if (coverageWeight > 0.0) {
                    vec4 tap = texelFetch(inputTexture, p, 0);
                    coverage += tap * coverageWeight;
                    mixedCoverage = mixedCoverage || !sameLayer;
                    coverageLo = min(coverageLo, tap);
                    coverageHi = max(coverageHi, tap);
                }
            }
            if (!sameLayer) continue;
            vec4 c = texelFetch(inputTexture, p, 0);
            float w = airWeight(float(base.x + x) - pixel.x) * airWeight(float(base.y + y) - pixel.y);
            sum += c * w;
            weightSum += w;
            lo = min(lo,c); hi = max(hi,c);
        }
    }
    vec4 current = abs(weightSum) > 0.00001 ? clamp(sum / weightSum, lo, hi) : centerColor;
    if (mixedCoverage) {
        current.rgb = coverage.rgb;
        lo.rgb = min(lo.rgb, coverageLo.rgb);
        hi.rgb = max(hi.rgb, coverageHi.rgb);
    }
    fragColor = current;
    if (!(taaParams1.z > 0.0) || !airInside(raster)) return;

    // Camera motion by projecting this exact source-depth sample into the previous
    // camera; prior raster includes jitter, history color is already stable.
    vec4 world = cc_matViewProjInv * vec4(centerUV * 2.0 - 1.0, raw * 2.0 - 1.0, 1.0);
    if (world.w == 0.0 || any(isnan(world)) || any(isinf(world))) return;
    vec4 prior = taaPrevViewProj * vec4(world.xyz / world.w, 1.0);
    if (!(prior.w > 0.0) || any(isnan(prior)) || any(isinf(prior))) return;
    vec3 ndc = prior.xyz / prior.w;
    if (abs(ndc.z) > 1.0) return;
    vec2 priorRaster = ndc.xy * 0.5 + 0.5;
    vec2 history = priorRaster + inputViewPort.xy * 0.5 + (raster - centerUV);
    float expected = airEyeDepth(ndc.z * 0.5 + 0.5, airPrevProjInv);
    bool objectMotion = false;
    if (airTemporalOptions.z > 0.5) {
        vec4 motion = texelFetch(airObjectMotionTex, center, 0);
        // Only automatic raster producers use negative validity to reject new geometry.
        if (airTemporalOptions.z > 1.5 && motion.a < -0.5) return;
        if (motion.a > 0.5 && motion.b > 0.0 && !any(isnan(motion)) && !any(isinf(motion))) {
            history = v_uv + motion.rg;
            priorRaster = history - inputViewPort.xy * 0.5;
            expected = motion.b;
            objectMotion = true;
        }
    }
    if (!airInside(priorRaster) || !airInside(history)) return;
    if (!objectMotion && airRigidReject(raster, history)) return;
    float priorDepth = texelFetch(airPrevDepthTex, airPixel(priorRaster, textureSize(airPrevDepthTex, 0)), 0).r;
    if (!airSameDepth(airEyeDepth(priorDepth, airPrevProjInv), expected)) return;
    vec4 past = texture(taaPrevTexture, history);
    fragColor = vec4(mix(current.rgb, clamp(past.rgb, lo.rgb, hi.rgb), clamp(taaParams1.z,0.0,1.0)), current.a);
}
`;

export function airTemporalUpscaleEffect (stock: EffectAsset): EffectAsset | null {
    const original = stock.shaders.find((shader) => shader.name === PROGRAM);
    if (stock.name !== STOCK || !original || original.hash !== HASH) return null;
    const registered = EffectAsset.get(NAME);
    if (registered) return registered;
    const shader: EffectAsset.IShaderInfo = JSON.parse(JSON.stringify(original));
    const fragment = shader.glsl3.frag;
    const start = fragment.indexOf(FRAG_START);
    if (start < 0 || !fragment.includes(BLOCK_END) || fragment.indexOf(BLOCK_END) !== fragment.lastIndexOf(BLOCK_END)) return null;
    for (const local of [shader, shader.descriptors[1]]) {
        const block = local.blocks.find((entry) => entry.name === 'TaaUBO');
        const sampler = local.samplerTextures.find((entry) => entry.name === 'motionMaskTex');
        if (!block || !sampler) return null;
        block.members.push(new Uniform('airPrevProjInv', Type.MAT4, 1), new Uniform('airTemporalOptions', Type.FLOAT4, 1));
        local.samplerTextures.push({ ...sampler, name: 'airPrevDepthTex', binding: 2 }, { ...sampler, name: 'airObjectMotionTex', binding: 3 });
    }
    shader.name = NAME + '|vs|fs';
    shader.hash = HASH ^ 0x41525441;
    shader.glsl3.frag = fragment.slice(0, start).replace(BLOCK_END, BLOCK_END + '\n  mat4 airPrevProjInv;\n  vec4 airTemporalOptions;') + RESOLVE;
    // WebGPU's native raster starts at the upper-left, its native depth
    // convention is [0,1], and the Custom program library remaps the named
    // material/graph bindings before GLSL4 translation. Preserve GLSL3 exactly.
    const fragment4 = shader.glsl4.frag;
    const start4 = fragment4.indexOf(FRAG_START);
    if (start4 < 0 || !fragment4.includes(BLOCK_END) || fragment4.indexOf(BLOCK_END) !== fragment4.lastIndexOf(BLOCK_END)) return null;
    const resolve4 = RESOLVE
        .replace('uniform highp sampler2D airPrevDepthTex;', 'layout(set = 1, binding = 5) uniform highp sampler2D airPrevDepthTex;')
        .replace('uniform highp sampler2D airObjectMotionTex;', 'layout(set = 1, binding = 6) uniform highp sampler2D airObjectMotionTex;')
        .replace(/raw \* 2\.0 - 1\.0/g, 'raw')
        .replace('centerUV * 2.0 - 1.0', '(centerUV * 2.0 - 1.0) * vec2(1.0, -1.0)')
        .replace('abs(ndc.z) > 1.0', 'ndc.z < 0.0 || ndc.z > 1.0')
        .replace('ndc.xy * 0.5 + 0.5', 'ndc.xy * vec2(0.5, -0.5) + 0.5')
        .replace('ndc.z * 0.5 + 0.5', 'ndc.z')
        // History is a single-mip texture. Explicit level zero allows sampling
        // after nonuniform per-pixel disocclusion branches on WebGPU.
        .replace('texture(taaPrevTexture, history)', 'textureLod(taaPrevTexture, history, 0.0)')
        // Existing GLSL-to-WGSL finite-check rewriting supports scalar inputs only.
        // Ordered finite bounds reject both infinities and NaNs without that helper.
        .replace('any(isnan(world)) || any(isinf(world))', '!all(lessThanEqual(abs(world), vec4(3.402823e38)))')
        .replace('any(isnan(prior)) || any(isinf(prior))', '!all(lessThanEqual(abs(prior), vec4(3.402823e38)))')
        .replace('!any(isnan(motion)) && !any(isinf(motion))', 'all(lessThanEqual(abs(motion), vec4(3.402823e38)))')
        // Rigid footprint bounds use projection (bottom-left) coordinates.
        .replace('airRigidReject(raster, history)', 'airRigidReject(vec2(raster.x, 1.0-raster.y), vec2(history.x, 1.0-history.y))');
    shader.glsl4.frag = fragment4.slice(0, start4).replace(BLOCK_END, BLOCK_END + '\n  mat4 airPrevProjInv;\n  vec4 airTemporalOptions;') + resolve4;
    // Never reuse the stock WGSL, which does not implement the new resolve.
    delete shader.wgsl;
    const effect = new EffectAsset(NAME);
    effect.shaders = [shader];
    effect.techniques = JSON.parse(JSON.stringify(stock.techniques));
    for (const technique of effect.techniques) {
        for (const pass of technique.passes) pass.program = shader.name;
    }
    effect.onLoaded();
    return effect;
}
