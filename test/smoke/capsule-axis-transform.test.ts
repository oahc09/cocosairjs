/* Copyright (c) 2026 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { AABB, Capsule, Sphere, intersect } from '../../src/cocos/core/geometry';
import { Mat4, Quat, Vec3 } from '../../src/cocos/core/math';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

function axial(axis: number, along: number, lateral: number) {
    return new Vec3(axis === 0 ? along : lateral, axis === 1 ? along : lateral, axis === 2 ? along : lateral);
}

function nearPoint(a: Vec3, b: Vec3) {
    expect(a.x).toBeCloseTo(b.x, 8);
    expect(a.y).toBeCloseTo(b.y, 8);
    expect(a.z).toBeCloseTo(b.z, 8);
}

describe('capsule world scaling for its declared local axis', () => {
    test.each([0, 1, 2])('axis %i: projected tips and collision queries agree', (axis) => {
        const source = new Capsule(1, 2, axis);
        const out = new Capsule(1, 2, axis);
        const scale = axial(axis, 3, 1);
        source.transform(Mat4.fromScaling(new Mat4(), scale), new Vec3(), new Quat(), scale, out);
        expect(out.radius).toBe(3);
        expect(out.halfHeight).toBe(6);
        nearPoint(out.ellipseCenter0, axial(axis, 6, 0));
        nearPoint(out.ellipseCenter1, axial(axis, -6, 0));
        const query = new Sphere(0, 0, 0, 0.25);
        query.center.set(axial(axis, 8, 0));
        expect(intersect.sphereCapsule(query, out)).toBe(true);
        query.center.set(axial(axis, 10, 0));
        expect(intersect.sphereCapsule(query, out)).toBe(false);
    });

    test.each([0, 1, 2])('axis %i: mirrored, rotated, translated endpoints and in-place output', (axis) => {
        const local = new Capsule(1, 2, axis);
        local.center.set(2, 3, -4);
        local.updateCache();
        const position = new Vec3(4, -9, 6);
        const rotation = Quat.fromEuler(new Quat(), 20, 42, -33);
        const scale = axial(axis, -3, 1);
        const matrix = Mat4.fromRTS(new Mat4(), rotation, position, scale);
        // The transformed original cap centers are exact when the axial stretch equals
        // the conservative radius stretch. Reflection swaps the two interchangeable ends.
        const a = Vec3.transformMat4(new Vec3(), local.ellipseCenter0, matrix);
        const b = Vec3.transformMat4(new Vec3(), local.ellipseCenter1, matrix);
        const out = new Capsule(0, 0, axis);
        local.transform(matrix, position, rotation, scale, out);
        nearPoint(out.ellipseCenter0, b);
        nearPoint(out.ellipseCenter1, a);
        local.transform(matrix, position, rotation, scale, local);
        expect(local).toEqual(out);
    });

    test.each([0, 1, 2])('axis %i: uniform scale and wider perpendicular scale keep previous radius policy', (axis) => {
        const local = new Capsule(1, 2, axis);
        for (const [scale, r, h] of [
            [new Vec3(2, 2, 2), 2, 4],
            [axial(axis, 1, 4), 4, 0],
        ] as const) {
            const out = new Capsule(0, 0, axis);
            local.transform(Mat4.fromScaling(new Mat4(), scale), new Vec3(), new Quat(), scale, out);
            expect(out.radius).toBe(r);
            expect(out.halfHeight).toBe(h);
        }
    });

    test.each([0, 1, 2])('axis %i: builtin collider reports the full transformed AABB', (axis) => {
        const shape = new BuiltinCapsuleShape(1, 6, axis);
        const scale = axial(axis, 3, 1);
        shape.transform(Mat4.fromScaling(new Mat4(), scale), new Vec3(), new Quat(), scale);
        const bounds = new AABB();
        shape.getAABB(bounds);
        nearPoint(bounds.halfExtents, axial(axis, 9, 3));
    });
});
