import { AnimationCurve } from '../../src/cocos/core/geometry/curve';
import CurveRange from '../../src/cocos/particle/animator/curve-range';

const key = (time: number, value: number, inTangent: number, outTangent: number) => ({
    time,
    value,
    inTangent,
    outTangent,
});

// An authored two-sided particle size envelope. Segment lengths are 0.5 s, so
// at its midpoint a cubic Hermite segment contributes (outSlope - inSlope) / 16.
const keys = [key(0, 2, 0, 8), key(0.5, 6, -4, -8), key(1, 2, 4, 0)];

describe('legacy animation curve samples the authored sides of a particle envelope', () => {
    test.each([
        [0.25, 4.75],
        [0.75, 3.25],
    ])('at %s matches the analytic Hermite midpoint %s', (t, expected) => {
        const range = new CurveRange();
        range.mode = CurveRange.Mode.Curve;
        range.curve = new AnimationCurve(keys);
        expect(range.evaluate(t, 0)).toBeCloseTo(expected, 6);
        expect(range.curve.evaluate(t)).toBeCloseTo(expected, 6);
    });

    test('changing only the unused first-in and last-out slopes does not change playback', () => {
        const edited = new AnimationCurve([key(0, 2, 100, 8), keys[1], key(1, 2, 4, -100)]);
        const original = new AnimationCurve(keys);
        for (const t of [0.125, 0.25, 0.75, 0.875]) expect(edited.evaluate(t)).toBeCloseTo(original.evaluate(t), 6);
    });

    test('matching in/out slopes retain the linear ramp', () => {
        const curve = new AnimationCurve([key(0, 2, 4, 4), key(1, 6, 4, 4)]);
        for (const t of [0, 0.25, 0.75, 1]) expect(curve.evaluate(t)).toBeCloseTo(2 + 4 * t, 6);
    });
});
