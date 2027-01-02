/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import intersect from '../../src/cocos/core/geometry/intersect';
import { OBB } from '../../src/cocos/core/geometry/obb';
import { Capsule } from '../../src/cocos/core/geometry/capsule';
import { Mat3, Quat, Vec3 } from '../../src/cocos/core/math';

const unit = new OBB();
function make(x: number, y: number, z: number, radius: number, halfHeight = 2, axis = 1) {
    const c = new Capsule(radius, halfHeight, axis);
    c.center.set(x, y, z);
    c.updateCache();
    return c;
}

describe('finite capsule spine versus solid OBB', () => {
    test.each([
        ['outside rounded edge', 1.6, 2, 1.6, 0.8, false],
        ['through rounded edge', 1.6, 2, 1.6, 1, true],
        ['outside negative edge', -1.6, 2, -1.6, 0.8, false],
        ['overlapping center', 0, 0, 0, 0.8, true],
        ['far face', 2, 0, 0, 0.8, false],
        ['middle of spine touches face', 1.5, 0, 0, 0.5, true],
        ['endcap touches face', 0, 3.5, 0, 0.5, true],
        ['endcap misses corner', 1.5, 3.5, 1.5, 0.8, false],
    ] as const)('%s', (_, x, y, z, r, hit) => {
        const c = make(x, y, z, r);
        expect(Boolean(intersect.obbCapsule(unit, c))).toBe(hit);
        expect(Boolean(intersect.resolve(c, unit))).toBe(hit);
    });
    test('zero-height preserves strict sphere–box tangency', () => {
        expect(Boolean(intersect.obbCapsule(unit, make(1.5, 0, 0, 0.5, 0)))).toBe(false);
        expect(Boolean(intersect.obbCapsule(unit, make(1.49, 0, 0, 0.5, 0)))).toBe(true);
    });
    test('joint rigid transform preserves rounded-edge separation', () => {
        const rot = Quat.fromEuler(new Quat(), -31, 56, 17);
        const obb = new OBB(4, -7, 12);
        Mat3.fromQuat(obb.orientation, rot);
        for (const [r, hit] of [
            [0.8, false],
            [1, true],
        ] as const) {
            const c = make(1.6, 2, 1.6, r);
            Vec3.transformQuat(c.center, c.center, rot).add(obb.center);
            c.rotation.set(rot);
            c.updateCache();
            expect(Boolean(intersect.obbCapsule(obb, c))).toBe(hit);
        }
    });
    test('independent convex minimum across 640 oblique spines and anisotropic boxes', () => {
        let seed = 0xc163;
        const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
        const v = (k: number) => (rand() * 2 - 1) * k;
        let hits = 0;
        for (let i = 0; i < 640; ++i) {
            const b = new OBB(0, 0, 0, 0.2 + rand() * 2, 0.2 + rand() * 2, 0.2 + rand() * 2);
            const c = make(v(3), v(3), v(3), rand(), rand() * 4, i % 3);
            Quat.fromEuler(c.rotation, v(180), v(180), v(180));
            c.updateCache();
            const d2 = (t: number) => {
                let s = 0;
                for (const key of ['x', 'y', 'z'] as const) {
                    const a = c.ellipseCenter0[key],
                        z = c.ellipseCenter1[key];
                    const d = Math.max(Math.abs(a + (z - a) * t) - b.halfExtents[key], 0);
                    s += d * d;
                }
                return s;
            };
            let lo = 0,
                hi = 1;
            for (let k = 0; k < 75; ++k) {
                const t0 = (2 * lo + hi) / 3,
                    t1 = (lo + 2 * hi) / 3;
                if (d2(t0) < d2(t1)) hi = t1;
                else lo = t0;
            }
            const hit = Math.min(d2(0), d2(1), d2((lo + hi) * 0.5)) <= c.radius * c.radius;
            expect(Boolean(intersect.obbCapsule(b, c))).toBe(hit);
            hits += Number(hit);
        }
        expect(hits).toBeGreaterThan(50);
        expect(hits).toBeLessThan(580);
    });
});
