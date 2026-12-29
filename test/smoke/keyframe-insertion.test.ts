import { AnimationCurve } from '../../src/cocos/core/geometry/curve';
import { RealCurve } from '../../src/cocos/core/curves/curve';
import { QuatCurve } from '../../src/cocos/core/curves/quat-curve';

describe('inserting animation keys between authored keys', () => {
    test('returns the index of the inserted time and value', () => {
        const c = new RealCurve();
        c.assignSorted([0, 4], [0, 40]);
        const i = c.addKeyFrame(1, 20);
        expect(i).toBe(1);
        expect(c.getKeyframeTime(i)).toBe(1);
        expect(c.getKeyframeValue(i).value).toBe(20);
        expect(Array.from(c.times())).toEqual([0, 1, 4]);
    });

    test('sampling on both sides agrees with the same presorted asset', () => {
        const edited = new RealCurve();
        edited.assignSorted([0, 4], [0, 40]);
        edited.addKeyFrame(1, 20);
        const reference = new RealCurve();
        reference.assignSorted([0, 1, 4], [0, 20, 40]);
        for (const t of [-1, 0, 0.5, 1, 2.5, 4, 5]) {
            expect(edited.evaluate(t)).toBeCloseTo(reference.evaluate(t));
        }
    });

    test('retiming a key preserves its value when it crosses another key', () => {
        const c = new RealCurve();
        c.assignSorted([0, 1, 2, 4], [0, 10, 20, 40]);
        c.updateTime(1, 3);
        expect(Array.from(c.times())).toEqual([0, 2, 3, 4]);
        expect(c.evaluate(3)).toBe(10);
    });

    test('rotation samples preserve the original first orientation', () => {
        const curve = new QuatCurve();
        const first = { x: 0, y: 0, z: 0, w: 1 };
        const middle = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
        curve.assignSorted([0, 2], [{ value: first }, { value: { x: 0, y: 0, z: 1, w: 0 } }]);
        curve.addKeyFrame(1, { value: middle });
        expect(curve.evaluate(0).w).toBe(1);
        expect(curve.evaluate(1).z).toBeCloseTo(middle.z);
    });

    test('legacy AnimationCurve.addKey matches a sorted curve during playback', () => {
        const key = (time: number, value: number) => ({ time, value, inTangent: 0, outTangent: 0 });
        const [a, b, c] = [key(0, 0), key(1, 20), key(4, 40)];
        const edited = new AnimationCurve([a, c]);
        edited.addKey(b);
        const sorted = new AnimationCurve([a, b, c]);
        for (const t of [0.5, 1.0, 2.5]) expect(edited.evaluate(t)).toBeCloseTo(sorted.evaluate(t));
    });

    test('prepending, appending and an epsilon duplicate retain existing behavior', () => {
        const c = new RealCurve();
        c.addKeyFrame(1, 10);
        expect(c.addKeyFrame(0, 0)).toBe(0);
        expect(c.addKeyFrame(2, 20)).toBe(2);
        expect(c.addKeyFrame(1 + 1e-8, 99)).toBe(1);
        expect(Array.from(c.times())).toEqual([0, 1, 2]);
        expect(c.evaluate(1)).toBe(10);
    });
});
