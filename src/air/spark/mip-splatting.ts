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
 * Cocos Air — Spark Mip-Splatting 策略层（D10-05）。
 *
 * 审计结论（2026-12-12）：冻结上游 Spark 2.3.1 的 splatVertex shader 已经实现
 * Mip-Splatting 等价低通：投影 2D 协方差 Σ 加屏幕空间核（a/d += blurAmount，
 * 默认 0.3 px²，σ≈0.55 设备像素），并以 sqrt(detOrig/det) 缩放 alpha 做能量
 * 补偿；preBlurAmount（默认 0）加在 detOrig 计算之前，用于匹配非抗混叠训练的
 * 资产。因此 AIR 不重写 shader 算法，本层只补上游缺失的工程边界：
 *
 * - 类型化选项与校验：blurAmount/preBlurAmount 此前经 sparkOptions 无类型透传，
 *   NaN/负值会静默污染 det 与特征值；现在显式拒绝。
 * - 训练模式显式声明：'antialiased' | 'standard' | 'unknown'。上游 parser 不读
 *   任何抗混叠 metadata 标记，未知资产不自动猜测，保持上游默认（0.3 / 0）；
 *   只有调用方显式声明 'standard' 时才启用 preBlur 策略值。
 * - DPR 单位换算：blurAmount 是设备像素²；以 CSS 像素 σ 表达时须乘 DPR²。
 * - 深度策略明示：depthTest=true、depthWrite=false、径向排序；Reverse-Z 全链
 *   （投影/清深度/比较）均不支持，请求即明确拒绝，不静默降级。
 *
 * 默认行为与上游完全一致：不传任何选项时视觉结果不变。
 */

// @air-element none:SparkMipSplatting —— 引擎无高斯泼溅抗混叠策略层；AIR 自持选项校验与 CPU 参考数学，GPU 算法仍为冻结上游 shader
export type SparkTrainingMode = 'antialiased' | 'standard' | 'unknown';

export interface SparkMipSplattingOptions {
    /** 资产训练方式。未知 metadata 用 'unknown'（默认），不自动猜测。 */
    trainingMode?: SparkTrainingMode;
    /** 低通核方差，设备像素²。默认上游 0.3（σ≈0.55px）。0 表示关闭低通。 */
    blurAmount?: number;
    /** 预模糊方差，设备像素²，加在能量补偿之前。默认 0；'standard' 模式默认取 blurAmount。 */
    preBlurAmount?: number;
    /** 以 CSS 像素 σ 表达低通核，与 blurAmount 二选一；须配合 devicePixelRatio 换算。 */
    sigmaCssPixels?: number;
    devicePixelRatio?: number;
}

export interface ResolvedSparkMipSplatting {
    trainingMode: SparkTrainingMode;
    blurAmount: number;
    preBlurAmount: number;
}

/** 上游 SparkRenderer 默认值，AIR 默认策略与之逐值一致。 */
export const SPARK_MIP_DEFAULTS: Readonly<ResolvedSparkMipSplatting> = Object.freeze({
    trainingMode: 'unknown',
    blurAmount: 0.3,
    preBlurAmount: 0,
});

/** 深度一致性策略：与上游材质默认一致，Reverse-Z 不支持。 */
export const SPARK_DEPTH_POLICY = Object.freeze({
    depthTest: true,
    depthWrite: false,
    reverseZ: false,
    sortMetric: 'radial',
});

const assertAmount = (name: string, value: number): void => {
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`Spark mip-splatting: ${name} must be a finite number >= 0, got ${value}`);
    }
};

/** CSS 像素 σ → blurAmount（设备像素²）。 */
export function sparkBlurAmountForSigma(sigmaCssPixels: number, devicePixelRatio = 1): number {
    assertAmount('sigmaCssPixels', sigmaCssPixels);
    if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) {
        throw new Error(`Spark mip-splatting: devicePixelRatio must be > 0, got ${devicePixelRatio}`);
    }
    const sigmaDevice = sigmaCssPixels * devicePixelRatio;
    return sigmaDevice * sigmaDevice;
}

export function resolveSparkMipSplatting(options: SparkMipSplattingOptions = {}): ResolvedSparkMipSplatting {
    const trainingMode = options.trainingMode ?? 'unknown';
    if (!['antialiased', 'standard', 'unknown'].includes(trainingMode)) {
        throw new Error(`Spark mip-splatting: unknown trainingMode ${String(trainingMode)}`);
    }
    if (options.blurAmount !== undefined && options.sigmaCssPixels !== undefined) {
        throw new Error('Spark mip-splatting: pass blurAmount or sigmaCssPixels, not both');
    }
    const blurAmount =
        options.sigmaCssPixels !== undefined
            ? sparkBlurAmountForSigma(options.sigmaCssPixels, options.devicePixelRatio ?? 1)
            : (options.blurAmount ?? SPARK_MIP_DEFAULTS.blurAmount);
    assertAmount('blurAmount', blurAmount);
    // 'standard'（非抗混叠训练）显式声明时，preBlur 默认与低通核同方差，
    // 使 detOrig 包含预模糊、能量补偿只作用于低通部分；未知/抗混叠保持 0。
    const preBlurAmount = options.preBlurAmount ?? (trainingMode === 'standard' ? blurAmount : 0);
    assertAmount('preBlurAmount', preBlurAmount);
    return { trainingMode, blurAmount, preBlurAmount };
}

/**
 * 校验透传给 SparkRenderer 的 sparkOptions 中与本层相关的键。
 * 只拒绝明确非法/不支持的请求，不改写任何值（默认视觉不变）。
 */
export function validateSparkMipOptions(sparkOptions: Record<string, unknown>): void {
    for (const key of ['blurAmount', 'preBlurAmount'] as const) {
        const value = sparkOptions[key];
        if (value !== undefined) {
            if (typeof value !== 'number') {
                throw new Error(`Spark mip-splatting: ${key} must be a number, got ${typeof value}`);
            }
            assertAmount(key, value);
        }
    }
    for (const key of ['reverseZ', 'reverseDepth'] as const) {
        if (sparkOptions[key]) {
            throw new Error(
                `Spark mip-splatting: ${key} is not supported (no Reverse-Z projection/clear/compare chain); ` +
                    'splats use depthTest=true, depthWrite=false with radial sorting',
            );
        }
    }
}

export interface SparkCovariance2D {
    a: number;
    b: number;
    d: number;
}

export interface SparkLowPassResult extends SparkCovariance2D {
    detOrig: number;
    det: number;
    /** alpha 能量补偿系数 sqrt(detOrig/det)，与上游 shader 一致。 */
    alphaScale: number;
    eigen1: number;
    eigen2: number;
}

/**
 * CPU 参考实现：与上游 splatVertex.glsl 逐式对应
 * （preBlur → detOrig → 低通 → det → alpha 补偿 → 特征值），
 * 供回归测试与离线评估使用，不参与运行时渲染。
 */
export function applySparkCovarianceLowPass(
    cov: SparkCovariance2D,
    blurAmount: number,
    preBlurAmount = 0,
): SparkLowPassResult {
    assertAmount('blurAmount', blurAmount);
    assertAmount('preBlurAmount', preBlurAmount);
    for (const [name, value] of Object.entries(cov)) {
        if (!Number.isFinite(value)) {
            throw new Error(`Spark mip-splatting: covariance ${name} must be finite, got ${value}`);
        }
    }
    let { a, d } = cov;
    const { b } = cov;
    a += preBlurAmount;
    d += preBlurAmount;
    const detOrig = Math.max(0, a * d - b * b);
    a += blurAmount;
    d += blurAmount;
    const det = Math.max(0, a * d - b * b);
    const alphaScale = det > 0 ? Math.sqrt(detOrig / det) : 0;
    const eigenAvg = 0.5 * (a + d);
    const eigenDelta = Math.sqrt(Math.max(0, eigenAvg * eigenAvg - det));
    return {
        a,
        b,
        d,
        detOrig,
        det,
        alphaScale,
        eigen1: eigenAvg + eigenDelta,
        eigen2: Math.max(0, eigenAvg - eigenDelta),
    };
}
