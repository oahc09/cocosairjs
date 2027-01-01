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

const STOCK = 'pipeline/post-process/hbao';
const NAME = 'air-hbao-native-grid';
const PROGRAMS = [
    ['hbao-fs', 3465281292], ['blurx-fs', 2628481242],
    ['blury-fs', 3381939462], ['combine-fs', 3703032938],
] as const;
const ANCHORS = [
    ['#define g_AOResolution cc_screenSize.xy', '#define g_AOResolution vec2(textureSize(DepthTex, 0))'],
    ['#define g_InvAOResolution cc_screenSize.zw', '#define g_InvAOResolution (1.0 / vec2(textureSize(DepthTex, 0)))'],
    ['#define g_InvFullResolution cc_screenSize.zw', '#define g_InvFullResolution (1.0 / vec2(textureSize(DepthTex, 0)))'],
] as const;

/** Derive only the pinned upstream HBAO program set. Leave the source asset,
 * non-WebGPU stages, descriptor layouts and combine pass shader code intact.
 * The Custom pipeline global screen size is the final viewport, not necessarily
 * the resolution of the scaled depth and AO inputs. Query the bound texture
 * instead so horizon texel snapping and blur sample spacing agree with depth.
 */
export function deriveHbaoNativeGridShaders (stock: EffectAsset): EffectAsset.IShaderInfo[] | null {
    if (stock.name !== STOCK || stock.shaders.length !== PROGRAMS.length) return null;
    const shaders: EffectAsset.IShaderInfo[] = JSON.parse(JSON.stringify(stock.shaders));
    for (const [suffix, hash] of PROGRAMS) {
        const original = shaders.find((shader) => shader.name === `${STOCK}|hbao-vs|${suffix}` && shader.hash === hash);
        if (!original) return null;
        if (suffix !== 'combine-fs') {
            // Custom ProgramLibrary remaps graph bindings on registration. The
            // frozen name/hash/anchors are unchanged, but the numeric set and
            // binding are now drawn from the actual phase layout. Accept exactly
            // one named combined sampler declaration rather than frozen numbers.
            const depthSampler = /layout\(set\s*=\s*\d+,\s*binding\s*=\s*\d+\)\s*uniform\s+sampler2D\s+DepthTex;/g;
            if ((original.glsl4?.frag.match(depthSampler) || []).length !== 1) return null;
            for (const [old, replacement] of ANCHORS) {
                if (original.glsl4.frag.split(old).length !== 2) return null;
                original.glsl4.frag = original.glsl4.frag.replace(old, replacement);
            }
            // Translate the corrected GLSL4, never retain stale pretranslated WGSL.
            delete original.wgsl;
        }
        original.name = `${NAME}|hbao-vs|${suffix}`;
        original.hash = (original.hash ^ 0x4842414f) >>> 0;
    }
    return shaders;
}

export function airHbaoNativeGridEffect (stock: EffectAsset): EffectAsset | null {
    const shaders = deriveHbaoNativeGridShaders(stock);
    if (!shaders) return null;
    const registered = EffectAsset.get(NAME);
    if (registered) return registered;
    const effect = new EffectAsset(NAME);
    effect.shaders = shaders;
    effect.techniques = JSON.parse(JSON.stringify(stock.techniques));
    for (const technique of effect.techniques) {
        for (const pass of technique.passes) {
            const program = shaders.find((shader) => shader.name === pass.program.replace(`${STOCK}|`, `${NAME}|`));
            if (!program) return null;
            pass.program = program.name;
        }
    }
    effect.onLoaded();
    return effect;
}
