/* SPDX-License-Identifier: MIT */
import { Frustum, intersect, Sphere } from '../../src/cocos/core/geometry';
import { Mat4, Quat, Vec3 } from '../../src/cocos/core/math';

const ortho = new Frustum();
Frustum.createOrthographic(ortho, 8, 4, 1, 5, new Mat4());

function result(f: Frustum, x: number, y: number, z: number, r: number) {
    return intersect.sphereFrustumAccurate(new Sphere(x, y, z, r), f);
}

describe('sphere intersection with the finite frustum', () => {
    test.each([
        ['inside', 0, 0, -3, 0.1, 1],
        ['point on a face', 4, 0, -3, 0, 1],
        ['separated beyond face', 6, 0, -3, 1, 0],
        ['face tangent', 5, 0, -3, 1, 1],
        ['crosses a side edge', 4.6, 2.6, -3, 1, 1],
        ['misses beyond the same edge', 4.8, 2.8, -3, 1, 0],
        ['crosses a near corner', 4.5, 2.5, -0.5, 1, 1],
        ['misses beyond the same corner', 4.6, 2.6, -0.4, 1, 0],
        ['exact edge tangency (3-4-5)', 7, 6, -3, 5, 1],
        ['just short of the edge', 7, 6, -3, 4.999, 0],
    ] as const)('%s', (_name, x, y, z, r, expected) => {
        expect(result(ortho, x, y, z, r)).toBe(expected);
    });

    test('rigidly transformed orthographic frustum agrees with clamping in local box coordinates', () => {
        const f = new Frustum();
        const matrix = Mat4.fromRTS(
            new Mat4(),
            Quat.fromEuler(new Quat(), 17, 39, -13),
            new Vec3(8, -3, 11),
            new Vec3(1, 1, 1),
        );
        Frustum.createOrthographic(f, 8, 4, 1, 5, matrix);
        for (const x of [-4.65, -3, 0, 4.35])
            for (const y of [-2.55, 0, 2.6])
                for (const z of [-5.35, -3, -0.55]) {
                    const d2 =
                        Math.max(0, Math.abs(x) - 4) ** 2 +
                        Math.max(0, Math.abs(y) - 2) ** 2 +
                        Math.max(0, -5 - z, z + 1) ** 2;
                    const p = Vec3.transformMat4(new Vec3(), new Vec3(x, y, z), matrix);
                    for (const r of [0.05, 0.5, 0.77, 1.05])
                        expect(result(f, p.x, p.y, p.z, r)).toBe(Number(d2 <= r * r));
                }
    });

    test('asymmetric aspect perspective agrees with independent cross-section distances', () => {
        const f = new Frustum();
        const aspect = 1.5,
            fov = Math.PI / 3;
        Frustum.createPerspective(f, aspect, fov, 1, 5, new Mat4());
        // Each depth slice is a rectangle. Minimize its convex squared distance
        // over the depth interval, independently of the engine planes and edges.
        const slope = Math.tan(fov / 2);
        for (const x of [-4.8, -2.7, 0, 1.35, 3.3])
            for (const y of [-3.2, -1.7, 0.45, 2.6])
                for (const z of [-5.35, -2.9, -0.6]) {
                    const sq = (d: number) =>
                        Math.max(Math.abs(x) - d * slope * aspect, 0) ** 2 +
                        Math.max(Math.abs(y) - d * slope, 0) ** 2 +
                        (z + d) ** 2;
                    let lo = 1,
                        hi = 5;
                    for (let i = 0; i < 70; i++) {
                        const a = (2 * lo + hi) / 3,
                            b = (lo + 2 * hi) / 3;
                        if (sq(a) <= sq(b)) hi = b;
                        else lo = a;
                    }
                    const d2 = Math.min(sq(1), sq(5), sq((lo + hi) / 2));
                    for (const r of [0.19, 0.57, 1.11]) expect(result(f, x, y, z, r)).toBe(Number(d2 <= r * r));
                }
    });
});
