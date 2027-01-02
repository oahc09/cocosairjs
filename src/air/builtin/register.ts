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
/**
 * AIR builtin assets for the WebGL 2-only runtime.
 * Convert upstream glsl4 into ESSL 3.00 (glsl3) while retaining UBO layout.
 * WebGL 1 shader lowering was retired with the browser support policy.
 */

import { builtinResMgr } from '../../cocos/asset/asset-manager';
import { Material } from '../../cocos/asset/assets/material';
import { EffectAsset } from '../../cocos/asset/assets/effect-asset';
import { effects } from './builtin-effects';
import { glsl4 } from './builtin-glsl4';
import { initBuiltinMaterial } from './builtin-material';
import { regularizeGraphicsDistanceAA, graphicsDistanceShaderHash } from './graphics-distance-aa';

/**
 * glsl4(ESSL3+set 风格) → glsl3(ESSL3，WebGL2 设备)。去 set/binding 限定符、
 * UBO 块加 std140、attribute location 交给 bindAttribLocation。
 * 另：fixture 的 CCGlobal 仍含 cc_debug_view_composite_pack_1/2/3（引擎 4.0 已从
 * UBOGlobal 移除），若保留会使 shader 块大于引擎 UBO（"uniform buffer too small"）。
 */
function toGlsl3(src: string): string {
    return (
        src
            .replace(/#extension[^\n]*\n/g, '')
            .replace(/^[^\n]*cc_debug_view_composite_pack_\d+;[^\n]*$/gm, '')
            .replace(/layout\s*\(([^)]*)\)\s*/g, (m, inner: string, offset: number, source: string) =>
                inner.includes('std140') || /^uniform\s+\w+\s*\{/.test(source.slice(offset + m.length))
                    ? 'layout(std140) '
                    : '',
            )
            // Vulkan GLSL 的显式 int 类型（依赖 GL_EXT_shader_explicit_arithmetic_types_int32，
            // 扩展已在上面剥除）：ESSL 3.00 无 u32vecN。WebGL2 顶点属性按 float 格式
            // （glVertexAttribPointer）驱动，蒙皮 a_joints 网格格式为 RGBA32F，
            // 因此映射为 vecN（与上游引擎 glsl3 目标的 float joints 声明一致）。
            .replace(/\bu32vec([234])\b/g, 'vec$1')
    );
}

function registerEffect(data: (typeof effects)[number], stages: (typeof glsl4)[number]): void {
    const effect = Object.assign(new EffectAsset(), data);
    effect.shaders.forEach((shaderInfo, index) => {
        const source = stages[index];
        if (source) {
            const nativeSource = data.name === 'builtin-graphics' ? regularizeGraphicsDistanceAA(source) : source;
            shaderInfo.glsl4 = nativeSource;
            if (nativeSource !== source) shaderInfo.hash = graphicsDistanceShaderHash(nativeSource);
            shaderInfo.glsl3 = { vert: toGlsl3(source.vert).replace(/\bgl_VertexIndex\b/g, 'gl_VertexID'), frag: toGlsl3(source.frag) };
        }
    });
    effect.hideInEditor = true;
    effect.onLoaded();
}

interface DeferredEffect {
    readonly url: string;
    readonly integrity: string;
}

// Replaced only by the opt-in ESM build. The default bundle keeps this effect eager.
function deferredGltfEffect(): DeferredEffect | undefined {
    return undefined /* AIR_DEFERRED_GLTF_EFFECT */;
}

let pendingGltfEffect: Promise<void> | undefined;

/** Shares registration, not a model request's abort signal. */
export function prepareBuiltinGltfEffect(): Promise<void> | undefined {
    const deferred = deferredGltfEffect();
    if (!deferred || EffectAsset.get('air-gltf-template')) return undefined;
    if (!pendingGltfEffect) {
        pendingGltfEffect = fetch(deferred.url, { integrity: deferred.integrity })
            .then(async (response) => {
                if (!response.ok) throw new Error(`AIR glTF shader data HTTP ${response.status}`);
                const { effect, stages } = await response.json();
                if (effect?.name !== 'air-gltf-template' || !Array.isArray(effect.shaders)
                    || !Array.isArray(effect.techniques) || !Array.isArray(stages)
                    || stages.length !== effect.shaders.length
                    || stages.some((stage) => typeof stage?.vert !== 'string' || typeof stage?.frag !== 'string')) {
                    throw new Error('Invalid AIR glTF shader data');
                }
                if (!EffectAsset.get(effect.name)) registerEffect(effect, stages);
            })
            .then(
                () => { pendingGltfEffect = undefined; },
                (error) => { pendingGltfEffect = undefined; throw error; },
            );
    }
    return pendingGltfEffect;
}

export function registerBuiltinAirAssets(): void {
    // 1. 注册 builtin effects：glsl4 为引擎同源源码；glsl3 供 WebGL2 设备。
    effects.forEach((effect, index) => registerEffect(effect, glsl4[index]));

    // 2. 注册 builtin 材质（missing/particle/sprite/standard 等）
    initBuiltinMaterial();

    // 3. Air 附加：标准 PBR / 无光照材质（Creator 中来自 internal db；独立引擎由 Air 提供）
    const standardMtl = new Material();
    standardMtl._uuid = 'builtin-standard-material';
    standardMtl.initialize({ effectName: 'builtin-standard' });
    builtinResMgr.addAsset(standardMtl._uuid, standardMtl);

    const unlitMtl = new Material();
    unlitMtl._uuid = 'builtin-unlit-material';
    unlitMtl.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: false } });
    builtinResMgr.addAsset(unlitMtl._uuid, unlitMtl);
}
