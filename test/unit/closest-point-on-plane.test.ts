import { distance, intersect, Plane, Ray } from '../../src/cocos/core/geometry';
import { Mat4, Vec3 } from '../../src/cocos/core/math';

const xyz = (v: Vec3): number[] => [v.x, v.y, v.z];

describe('closest point on a plane', () => {
    test('a scaled floor still projects onto its world-space height', () => {
        const floor = new Plane(0, 1, 0, 2);
        floor.transform(Mat4.fromScaling(new Mat4(), new Vec3(1, 2, 1)));
        const p = new Vec3(3, 10, 7);
        const result = distance.pt_point_plane(new Vec3(), p, floor);
        expect(xyz(result)).toEqual([3, 4, 7]);
        expect(xyz(p)).toEqual([3, 10, 7]);
    });

    test.each([0.5, 2, -3])('equivalent oblique plane coefficients scaled by %s give the same projection', (s) => {
        // x + 2y + 2z = 9; displacement (2,4,4) is orthogonal.
        const plane = Plane.fromNormalAndPoint(new Plane(), new Vec3(s, 2 * s, 2 * s), new Vec3(1, 2, 2));
        const out = new Vec3();
        expect(distance.pt_point_plane(out, new Vec3(3, 6, 6), plane)).toBe(out);
        expect(xyz(out)).toEqual([1, 2, 2]);
    });

    test('snapping in place preserves the coordinates parallel to the floor', () => {
        const p = new Vec3(7, 8, -3);
        expect(distance.pt_point_plane(p, p, new Plane(0, 1, 0, 2))).toBe(p);
        expect(xyz(p)).toEqual([7, 2, -3]);
    });

    test('a zero normal retains the existing no-displacement behavior', () => {
        const p = new Vec3(4, 2, -6);
        const out = new Vec3();
        expect(xyz(distance.pt_point_plane(out, p, new Plane(0, 0, 0, 17)))).toEqual(xyz(p));
    });

    test('scaled ray-plane intersection keeps its unnormalized numerator and plane coefficients', () => {
        const plane = new Plane(0, 0.5, 0, 2);
        const ray = new Ray(3, 10, 7, 0, -1, 0);
        expect(intersect.rayPlane(ray, plane)).toBe(6);
        expect(xyz(plane.n)).toEqual([0, 0.5, 0]);
        expect(plane.d).toBe(2);
    });
});
