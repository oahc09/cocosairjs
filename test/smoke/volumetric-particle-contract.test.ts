import {
    AIR_VOLUME_MAX_PARTICLES,
    AIR_VOLUME_QUANTA,
    makeAirVolumeAtlasLayout,
    validateAirVolumeBounds,
    airVolumeTransmittance,
    airVolumeRayInterval,
} from '../../src/air/rendering/volumetric-particle-contract';
describe('Local volumetric particle contracts', () => {
    test('bounded local 2D slices include atlas padding and distinguish accumulator/texture storage', () => {
        expect(makeAirVolumeAtlasLayout(32, 24)).toEqual({
            size: 32,
            slices: 24,
            columns: 5,
            rows: 5,
            width: 160,
            height: 160,
            voxels: 24576,
            accumulatorBytes: 196608,
            atlasBytes: 204800,
        });
        const max = makeAirVolumeAtlasLayout(64, 48);
        expect(max.width).toBe(448);
        expect(max.height).toBe(448);
        // Worst-case every particle deposits its full unit mass plus four rounding quanta into one sample.
        expect(AIR_VOLUME_MAX_PARTICLES * (AIR_VOLUME_QUANTA + 4)).toBeLessThan(2 ** 32);
        expect(() => makeAirVolumeAtlasLayout(65, 24)).toThrow('AIR_E_VOLUME_OPTION');
        expect(() => makeAirVolumeAtlasLayout(32, 49)).toThrow('AIR_E_VOLUME_OPTION');
    });
    test('independent Beer-Lambert reference and path-clipped layered uniform media', () => {
        const sigma = 2.0,
            distance = 0.6,
            T = airVolumeTransmittance(sigma, distance);
        expect(T).toBeCloseTo(0.30119421191220214, 14);
        for (const steps of [1, 4, 16, 96, 128]) {
            let value = 1;
            for (let i = 0; i < steps; i++) value *= Math.exp((-sigma * distance) / steps);
            expect(value).toBeCloseTo(T, 12);
        }
        expect(airVolumeTransmittance(0, 10)).toBe(1);
        expect(airVolumeTransmittance(20, 0)).toBe(1);
        expect(airVolumeTransmittance(-0, 1)).toBe(1);
        expect(() => airVolumeTransmittance(-1, 1)).toThrow('AIR_E_VOLUME_OPTION');
    });
    test('outside, camera inside, parallel and opaque depth truncation use world units', () => {
        const bounds = { min: [-1, -1, 0.2] as const, max: [1, 1, 0.8] as const };
        expect(airVolumeRayInterval([0, 0, 0], [0, 0, 1], bounds)).toEqual([0.2, 0.8]);
        expect(airVolumeRayInterval([0, 0, 0], [0, 0, 1], bounds, 0.45)).toEqual([0.2, 0.45]);
        expect(airVolumeRayInterval([0, 0, 0], [0, 0, 1], bounds, 0.1)).toBeNull();
        expect(airVolumeRayInterval([2, 0, 0], [0, 0, 1], bounds)).toBeNull();
        const inside = airVolumeRayInterval([0, 0, 0.4], [0, 0, 1], bounds);
        expect(inside?.[0]).toBe(0);
        expect(inside?.[1]).toBeCloseTo(0.4, 14);
        expect(airVolumeRayInterval([0, 0, 1], [0, 0, -1], bounds)?.[0]).toBeCloseTo(0.2, 14);
        expect(() => airVolumeRayInterval([0, 0, 0], [0, 0, 0], bounds)).toThrow('AIR_E_VOLUME_RAY');
        expect(() => validateAirVolumeBounds({ min: [0, 0, 0], max: [1, 0, 1] })).toThrow('AIR_E_VOLUME_BOUNDS');
    });
});
