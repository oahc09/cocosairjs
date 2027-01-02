import {
    createAirGaussianKernel,
    airGaussianFragment,
    planAirGlowCoverage,
} from '../../src/air/rendering/gaussian-glow';
import { POST_OUTPUT, POST_OUTPUT_GAUSSIAN } from '../../src/air/rendering/post-process-shaders';

const identity = {
    m00: 1,
    m01: 0,
    m02: 0,
    m03: 0,
    m04: 0,
    m05: 1,
    m06: 0,
    m07: 0,
    m08: 0,
    m09: 0,
    m10: 1,
    m11: 0,
    m12: 0,
    m13: 0,
    m14: 0,
    m15: 1,
};
const bounds = (x: number, y: number, r: number, opaque = true) => ({
    center: { x, y, z: 0 },
    halfExtents: { x: r, y: r, z: 0.1 },
    opaque,
});
describe('Gaussian glow reference and conservative native footprint', () => {
    test.each([
        [4, 10, 21, 11],
        [10, 22, 45, 23],
    ])('sigma=%s radius=%s pairs the exact original weights', (sigma, radius, count, pairedCount) => {
        const actual = createAirGaussianKernel({ sigma, radius });
        expect(actual.referenceTaps).toBe(count);
        expect(actual.taps).toHaveLength(pairedCount);
        expect(actual.paired).toBe(true);
        // Independent direct integer-kernel oracle; no production weights or offsets.
        const exact = Array.from({ length: 2 * radius + 1 }, (_, i) =>
            Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
        );
        const norm = exact.reduce((a, b) => a + b, 0);
        const image = Array.from({ length: 47 }, (_, i) => [
            i === 15 ? 24 : 0,
            i % 2,
            (i % 7) * 0.13,
            i < 14 ? 0 : 0.6,
        ]);
        const texel = (x: number, c: number) => image[Math.max(0, Math.min(image.length - 1, x))][c];
        for (let x = 0; x < image.length; x++)
            for (let c = 0; c < 4; c++) {
                const expected = exact.reduce((sum, w, i) => sum + (w / norm) * texel(x + i - radius, c), 0);
                const value = actual.taps.reduce((sum, tap) => {
                    const p = x + tap.offset,
                        a = Math.floor(p),
                        u = p - a;
                    return sum + tap.weight * (texel(a, c) * (1 - u) + texel(a + 1, c) * u);
                }, 0);
                expect(value).toBeCloseTo(expected, 12);
            }
        expect(airGaussianFragment(actual).match(/sum\+=fetchTap/g)).toHaveLength(pairedCount);
    });

    test('nonunit spacing, point filter, zero padding, underflow and exact mode prohibit pairing', () => {
        for (const options of [
            { step: 2 },
            { filter: 'nearest' },
            { boundary: 'zero' },
            { sigma: 0.01 },
            { mode: 'reference' },
        ] as const) {
            const result = createAirGaussianKernel({ sigma: 4, radius: 10, ...options });
            expect(result.paired).toBe(false);
            expect(result.taps).toHaveLength(21);
            expect(result.taps.reduce((n, tap) => n + tap.weight, 0)).toBeCloseTo(1, 12);
        }
        expect(() => createAirGaussianKernel({ sigma: 0, radius: 1 })).toThrow('AIR_E_GAUSSIAN_GLOW');
        expect(() => createAirGaussianKernel({ sigma: 1, radius: 33 })).toThrow('AIR_E_GAUSSIAN_GLOW');
    });

    test('world footprint uses full support on both axes, clamps edge, and handles empty frame', () => {
        const sparse = planAirGlowCoverage(100, 100, 11, identity, [bounds(0, 0, 0.1)]);
        expect(sparse).toEqual({
            local: true,
            reason: 'sparse',
            prefilter: { x: 44, y: 44, width: 13, height: 13 },
            horizontal: { x: 33, y: 44, width: 35, height: 13 },
            vertical: { x: 33, y: 33, width: 35, height: 35 },
        });
        const edge = planAirGlowCoverage(100, 100, 11, identity, [bounds(-0.94, 0, 0.1)]);
        expect(edge.vertical.x).toBe(0);
        expect(edge.vertical.width).toBeGreaterThan(edge.prefilter.width);
        expect(planAirGlowCoverage(100, 100, 11, identity, []).vertical.width).toBe(0);
        expect(planAirGlowCoverage(100, 100, 11, identity, [bounds(-2, 0, 0.01)]).vertical.width).toBe(0);
    });

    test('dense, incomplete, transparent, clipped projection and subviewport use full-safe fallback', () => {
        for (const [b, m, v, reason] of [
            [[bounds(0, 0, 0.8)], identity, true, 'dense'],
            [null, identity, true, 'unknown'],
            [[bounds(0, 0, 0.1, false)], identity, true, 'transparent'],
            [[bounds(0, 0, 0.1)], { ...identity, m15: 0 }, true, 'clipped'],
            [[bounds(0, 0, 0.1)], identity, false, 'viewport'],
        ] as const) {
            const result = planAirGlowCoverage(100, 100, 11, m, b, v);
            expect(result.local).toBe(false);
            expect(result.reason).toBe(reason);
            expect(result.vertical).toEqual({ x: 0, y: 0, width: 100, height: 100 });
        }
        expect(POST_OUTPUT).not.toContain('glowRect');
        expect(POST_OUTPUT_GAUSSIAN).toContain('glowRect');
    });
});
