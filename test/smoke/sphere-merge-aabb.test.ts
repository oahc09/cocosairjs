/* Copyright (c) 2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { AABB, intersect, Sphere } from '../../src/cocos/core/geometry';

function expectContainsUnion(sphere: Sphere, initial: Sphere, box: AABB): void {
    for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) {
                const distance = Math.hypot(
                    box.center.x + sx * box.halfExtents.x - sphere.center.x,
                    box.center.y + sy * box.halfExtents.y - sphere.center.y,
                    box.center.z + sz * box.halfExtents.z - sphere.center.z,
                );
                expect(distance).toBeLessThanOrEqual(sphere.radius + 1e-10);
            }
        }
    }
    if (initial.radius >= 0) {
        // Distance to the farthest point on the original sphere, not just to its center.
        const d = Math.hypot(
            initial.center.x - sphere.center.x,
            initial.center.y - sphere.center.y,
            initial.center.z - sphere.center.z,
        );
        expect(d + initial.radius).toBeLessThanOrEqual(sphere.radius + 1e-10);
    }
}

describe('Sphere.mergeAABB conservative bounds', () => {
    test.each([
        [3, -3, 0, 1, 0, 0, 0, 1, 1, 1],
        [-3, 2, -1, 0.5, 1, 0, 2, 2, 1, 3],
        [1, 0, 2, 0.25, 0, 0, 0, 2, 1, 3],
        [-4, 6, 0, 2, 4, -3, 2, 2, 0, 1],
    ])('encloses both inputs for sphere at (%s,%s,%s)', (x, y, z, r, bx, by, bz, ex, ey, ez) => {
        const sphere = new Sphere(x, y, z, r);
        const initial = Sphere.clone(sphere);
        const box = new AABB(bx, by, bz, ex, ey, ez);
        const center = sphere.center;
        sphere.mergeAABB(box);
        expect(sphere.center).toBe(center);
        expect(box).toEqual(new AABB(bx, by, bz, ex, ey, ez));
        expectContainsUnion(sphere, initial, box);
    });

    test('broad-phase bounds do not reject a small object at a mixed-sign corner', () => {
        const box = new AABB(0, 0, 0, 1, 1, 1);
        const item = new Sphere(-1, 1, 1, 0.05);
        const bounds = new Sphere(3, -3, 0, 1);
        expect(intersect.sphereAABB(item, box)).toBe(true);
        bounds.mergeAABB(box);
        expect(intersect.sphereWithSphere(item, bounds)).toBe(true);
    });

    test('a contained box leaves the receiving sphere unchanged', () => {
        const sphere = new Sphere(1, 2, 3, 10);
        const initial = Sphere.clone(sphere);
        sphere.mergeAABB(new AABB(2, 3, 4, 1, 2, 3));
        expect(sphere).toEqual(initial);
    });

    test('a point box matches the existing point merge', () => {
        const sphere = new Sphere(1, -2, 0, 1);
        const expected = Sphere.clone(sphere);
        const box = new AABB(6, 4, 3, 0, 0, 0);
        expected.mergePoint(box.center);
        sphere.mergeAABB(box);
        expect(sphere.center).toEqual(expected.center);
        expect(sphere.radius).toBeCloseTo(expected.radius, 12);
    });

    test('an uninitialized sphere becomes the box circumsphere', () => {
        const sphere = new Sphere(90, 100, 110, -1);
        const initial = Sphere.clone(sphere);
        const box = new AABB(3, 2, -1, 2, 3, 4);
        sphere.mergeAABB(box);
        expect(sphere.center).toEqual(box.center);
        expect(sphere.radius).toBeCloseTo(Math.hypot(2, 3, 4), 12);
        expectContainsUnion(sphere, initial, box);
    });
});
