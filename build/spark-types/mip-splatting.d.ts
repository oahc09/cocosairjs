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
export declare const SPARK_MIP_DEFAULTS: Readonly<ResolvedSparkMipSplatting>;
/** 深度一致性策略：与上游材质默认一致，Reverse-Z 不支持。 */
export declare const SPARK_DEPTH_POLICY: Readonly<{
    depthTest: true;
    depthWrite: false;
    reverseZ: false;
    sortMetric: "radial";
}>;
/** CSS 像素 σ → blurAmount（设备像素²）。 */
export declare function sparkBlurAmountForSigma(sigmaCssPixels: number, devicePixelRatio?: number): number;
export declare function resolveSparkMipSplatting(options?: SparkMipSplattingOptions): ResolvedSparkMipSplatting;
/**
 * 校验透传给 SparkRenderer 的 sparkOptions 中与本层相关的键。
 * 只拒绝明确非法/不支持的请求，不改写任何值（默认视觉不变）。
 */
export declare function validateSparkMipOptions(sparkOptions: Record<string, unknown>): void;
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
export declare function applySparkCovarianceLowPass(cov: SparkCovariance2D, blurAmount: number, preBlurAmount?: number): SparkLowPassResult;
