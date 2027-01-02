import { absorptionFromTransmittance, createColorLut, validateAquariumDepth } from '../../tools/recipes/aquarium';

test('water absorption reproduces the reference linear transmittance at the specified depth', () => {
    const target = [0.25, 0.75, 1] as const;
    const coefficients = absorptionFromTransmittance(target, 2.5);
    coefficients.forEach((k, i) => expect(Math.exp(-k * 2.5)).toBeCloseTo(target[i], 8));
    expect(() => absorptionFromTransmittance(target, 0)).toThrow(/thickness/);
    expect(() => absorptionFromTransmittance([0, 1, 1], 1)).toThrow(/transmittance/);
});

test('LUT layout keeps each blue slice horizontal and green as the row', () => {
    const { data } = createColorLut(3, (r, g, b) => [r, g, b]);
    const offset = (2 * 9 + 1 * 3) * 4;
    expect([...data.slice(offset, offset + 8)]).toEqual([0, 255, 128, 255, 128, 255, 128, 255]);
    expect(() => createColorLut(65, () => [1, 1, 1])).toThrow(/edge/);
    expect(() => createColorLut(2, () => [NaN, 1, 1])).toThrow(/Aquarium/);
});

test('depth effects reject invalid focus, occlusion ranges and ray-march budgets', () => {
    expect(() => validateAquariumDepth({ dof: { focusDistance: 2, focusRange: 0, radiusPixels: 4 } })).toThrow(
        /focusRange/,
    );
    expect(() => validateAquariumDepth({ ssao: { radiusPixels: 2, distance: -1, strength: 1 } })).toThrow(/SSAO/);
    const ssr = { maxDistance: 4, thickness: 0.2, strength: 0.7 };
    expect(() => validateAquariumDepth({ ssr: { ...ssr, steps: 4.5 } })).toThrow(/integer/);
    expect(() => validateAquariumDepth({ ssr: { ...ssr, steps: 97 } })).toThrow(/SSR/);
    expect(() => validateAquariumDepth({ ssr: { ...ssr, thickness: 5 } })).toThrow(/thickness/);
});
