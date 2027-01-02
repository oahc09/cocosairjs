import {
    SPARK_DEPTH_POLICY,
    SPARK_MIP_DEFAULTS,
    applySparkCovarianceLowPass,
    resolveSparkMipSplatting,
    sparkBlurAmountForSigma,
    validateSparkMipOptions,
} from '../../src/air/spark/mip-splatting';

/**
 * D10-05 Spark Mip-Splatting (R15-R17). Audit found the frozen upstream
 * Spark 2.3.1 shader already applies the Σ+σ²I low-pass with
 * sqrt(detOrig/det) alpha compensation (blurAmount default 0.3 px²);
 * AIR adds typed options, validation, training-mode policy and this CPU
 * reference. The flicker numbers below are a CPU point-sampling model of
 * a sub-pixel splat under slow camera translation (headless), not GPU or
 * physical-device evidence.
 */

/** ROI brightness of one isotropic splat point-sampled at pixel centers. */
function roiBrightness(sigma: number, blurAmount: number, shiftX: number, shiftY: number): number {
    const cov = applySparkCovarianceLowPass({ a: sigma * sigma, b: 0, d: sigma * sigma }, blurAmount);
    const inv = 1 / cov.a;
    let sum = 0;
    for (let y = -4; y <= 4; y++) {
        for (let x = -4; x <= 4; x++) {
            const dx = x - shiftX;
            const dy = y - shiftY;
            sum += cov.alphaScale * Math.exp(-0.5 * (dx * dx + dy * dy) * inv);
        }
    }
    return sum;
}

function temporalStats(sigma: number, blurAmount: number): { mean: number; relStd: number } {
    const samples: number[] = [];
    for (let i = 0; i < 16; i++) {
        samples.push(roiBrightness(sigma, blurAmount, i / 16, (i * 0.618) % 1));
    }
    const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
    const variance = samples.reduce((s, v) => s + (v - mean) * (v - mean), 0) / samples.length;
    return { mean, relStd: Math.sqrt(variance) / mean };
}

describe('D10-05 spark mip-splatting', () => {
    test('R15: low-pass cuts far-distance temporal flicker, brightness conserved', () => {
        // Far splat: projected sigma 0.25 device px (sub-pixel).
        const off = temporalStats(0.25, 0);
        const on = temporalStats(0.25, SPARK_MIP_DEFAULTS.blurAmount);
        // eslint-disable-next-line no-console
        console.log(
            `R15 sigma=0.25 relStd off=${off.relStd.toFixed(4)} on=${on.relStd.toFixed(4)} ` +
                `mean off=${off.mean.toFixed(4)} on=${on.mean.toFixed(4)}`,
        );
        expect(on.relStd).toBeLessThan(off.relStd * 0.8); // >=20% temporal error reduction
        expect(Math.abs(on.mean - off.mean) / off.mean).toBeLessThanOrEqual(0.05); // brightness within 5%
    });

    test('R15: near splat is barely changed by the low-pass', () => {
        const off = temporalStats(3, 0);
        const on = temporalStats(3, SPARK_MIP_DEFAULTS.blurAmount);
        expect(Math.abs(on.mean - off.mean) / off.mean).toBeLessThanOrEqual(0.05);
        expect(on.relStd).toBeLessThan(0.01);
    });

    test('R15: DPR conversion keeps CSS-pixel sigma invariant', () => {
        expect(sparkBlurAmountForSigma(0.55, 1)).toBeCloseTo(0.3025, 6);
        expect(sparkBlurAmountForSigma(0.55, 2)).toBeCloseTo(1.21, 6);
        expect(sparkBlurAmountForSigma(0.55, 3)).toBeCloseTo(2.7225, 6);
        expect(() => sparkBlurAmountForSigma(-1)).toThrow();
        expect(() => sparkBlurAmountForSigma(0.5, 0)).toThrow();
    });

    test('R16: training modes resolve without guessing unknown metadata', () => {
        expect(resolveSparkMipSplatting()).toEqual({ trainingMode: 'unknown', blurAmount: 0.3, preBlurAmount: 0 });
        expect(resolveSparkMipSplatting({ trainingMode: 'antialiased' })).toEqual({
            trainingMode: 'antialiased',
            blurAmount: 0.3,
            preBlurAmount: 0,
        });
        expect(resolveSparkMipSplatting({ trainingMode: 'standard' })).toEqual({
            trainingMode: 'standard',
            blurAmount: 0.3,
            preBlurAmount: 0.3,
        });
        expect(resolveSparkMipSplatting({ trainingMode: 'standard', preBlurAmount: 0 }).preBlurAmount).toBe(0);
        expect(resolveSparkMipSplatting({ blurAmount: 0 }).blurAmount).toBe(0);
        expect(() => resolveSparkMipSplatting({ blurAmount: -0.1 })).toThrow();
        expect(() => resolveSparkMipSplatting({ blurAmount: Number.NaN })).toThrow();
        expect(() => resolveSparkMipSplatting({ blurAmount: 0.3, sigmaCssPixels: 0.5 })).toThrow();
    });

    test('R16: covariance low-pass matches shader math, degenerate inputs safe', () => {
        const r = applySparkCovarianceLowPass({ a: 0.0625, b: 0, d: 0.0625 }, 0.3);
        expect(r.a).toBeCloseTo(0.3625, 9);
        expect(r.alphaScale).toBeCloseTo(Math.sqrt((0.0625 * 0.0625) / (0.3625 * 0.3625)), 9);
        expect(r.eigen2).toBeGreaterThan(0);
        // Anisotropic, near-degenerate (eigen2 -> 0) stays PSD, no NaN alpha.
        const thin = applySparkCovarianceLowPass({ a: 4, b: 0.999, d: 0.25 }, 0.3, 0.3);
        expect(Number.isFinite(thin.alphaScale)).toBe(true);
        expect(thin.alphaScale).toBeGreaterThan(0);
        expect(thin.alphaScale).toBeLessThanOrEqual(1);
        expect(thin.eigen2).toBeGreaterThanOrEqual(0);
        expect(() => applySparkCovarianceLowPass({ a: Number.NaN, b: 0, d: 1 }, 0.3)).toThrow();
    });

    test('R17: depth policy explicit, Reverse-Z rejected, invalid blur rejected', () => {
        expect(SPARK_DEPTH_POLICY).toEqual({
            depthTest: true,
            depthWrite: false,
            reverseZ: false,
            sortMetric: 'radial',
        });
        expect(() => validateSparkMipOptions({ reverseZ: true })).toThrow(/not supported/);
        expect(() => validateSparkMipOptions({ blurAmount: -1 })).toThrow();
        expect(() => validateSparkMipOptions({ preBlurAmount: Number.NaN })).toThrow();
        expect(() => validateSparkMipOptions({ blurAmount: '0.3' })).toThrow();
        expect(() => validateSparkMipOptions({})).not.toThrow();
        expect(() => validateSparkMipOptions({ blurAmount: 0, preBlurAmount: 0.3 })).not.toThrow();
    });
});
