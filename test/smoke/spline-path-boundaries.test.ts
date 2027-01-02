import { TweenAction } from '../../src/cocos/tween/tween-action';
import { Spline, SplineMode } from '../../src/cocos/core/geometry';
import { Vec3 } from '../../src/cocos/core/math';
import { catmullRom } from '../../src/cocos/tween/tween-progress';

const knots = Array.from({ length: 11 }, (_, i) => new Vec3(10 * i, 0, 0));
const cubic = knots.slice(0, -1).flatMap(({ x }) => [0, 1 / 3, 2 / 3, 1].map((u) => new Vec3(x + 10 * u, 0, 0)));

describe('whole-path samples agree with authored segment time', () => {
    test.each([SplineMode.LINEAR, SplineMode.CATMULL_ROM, SplineMode.BEZIER])(
        'midpoint on a ten-segment path (mode %i)',
        (mode) => {
            const spline = Spline.create(mode, mode === SplineMode.BEZIER ? cubic : knots);
            expect(spline.getPoint(0.5).x).toBeCloseTo(50, 10);
            expect(spline.getPoint(0.5).x).toBeCloseTo(spline.getPoint(0, 5).x, 10);
        },
    );
    test('a path tween does not jump forward and reverse on the halfway frame', () => {
        const p = catmullRom(...knots.slice(1));
        const start = knots[0],
            end = knots[10];
        p.onStart!({ start, end, relative: false, reversed: false });
        const frames = [0.499, 0.5, 0.501].map((t) => p.progress!(start, end, new Vec3(), t).x);
        expect(frames[0]).toBeCloseTo(49.9, 8);
        expect(frames[2]).toBeCloseTo(50.1, 8);
        expect(frames[1]).toBeCloseTo(50, 8);
        p.onComplete!();
    });
    test('uniform sampling includes every authored linear knot in order', () => {
        const spline = Spline.create(SplineMode.LINEAR, knots);
        const samples = spline.getPoints(11);
        samples.forEach((p, i) => expect(p.x).toBeCloseTo(knots[i].x, 10));
    });
    test('explicit segment, endpoints, out-of-range clamps and off-boundary sampling remain unchanged', () => {
        const s = Spline.create(SplineMode.LINEAR, knots);
        for (const [t, expected] of [
            [-1, 0],
            [0, 0],
            [0.543, 54.3],
            [1, 100],
            [1.3, 100],
        ]) {
            expect(s.getPoint(t).x).toBeCloseTo(expected, 10);
        }
        expect(s.getPoint(0.25, 5).x).toBeCloseTo(52.5, 10);
    });
});

test('the engine tween action updates a moving object without a one-frame overshoot', () => {
    const marker = { position: new Vec3() };
    const action = new TweenAction<typeof marker>(1, { position: catmullRom(...knots.slice(1)) });
    action.startWithTarget(marker);
    const frames = [0.499, 0.5, 0.501].map((t) => {
        action.update(t);
        return marker.position.x;
    });
    action.update(1);
    expect(marker.position.x).toBe(100);
    expect(frames[0]).toBeCloseTo(49.9, 8);
    expect(frames[2]).toBeCloseTo(50.1, 8);
    expect(frames[1]).toBeCloseTo(50, 8);
});
