/* Copyright (c) 2026 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Sphere } from '../../src/cocos/core/geometry/sphere';
import { Mat4, Quat, Vec3 } from '../../src/cocos/core/math';
import { BuiltinSphereShape } from '../../src/cocos/physics/cocos/shapes/builtin-sphere-shape';

describe('mirrored sphere bounds', () => {
    test.each([
        [-5, 2, 1, 10],
        [1, -5, 2, 10],
        [-1, -2, -5, 10],
        [1, 2, 5, 10],
        [0, 0, 0, 0],
    ])('scale (%s,%s,%s) gives world radius %s', (x, y, z, radius) => {
        const scale = new Vec3(x, y, z);
        const source = new Sphere(1, 2, 3, 2);
        const out = new Sphere();
        const rotation = new Quat();
        const translation = new Vec3(7, 8, 9);
        const matrix = Mat4.fromRTS(new Mat4(), rotation, translation, scale);
        source.transform(matrix, translation, rotation, scale, out);
        expect(out.radius).toBe(radius);
        expect([out.center.x, out.center.y, out.center.z]).toEqual([7 + x, 8 + 2 * y, 9 + 3 * z]);
        expect(source.radius).toBe(2);
        source.setScale(scale, source);
        expect(source.radius).toBe(radius);
    });

    test('changing the builtin collider radius stays consistent with the next node transform', () => {
        const shape = new BuiltinSphereShape();
        const scale = new Vec3(-5, 2, 1);
        const collider = { radius: 2, node: { worldScale: scale } };
        Object.defineProperty(shape, 'collider', { value: collider });
        shape.updateRadius();
        expect(shape.worldSphere.radius).toBe(10);
        collider.radius = 3;
        shape.updateRadius();
        expect(shape.worldSphere.radius).toBe(15);
        shape.transform(Mat4.fromRTS(new Mat4(), new Quat(), new Vec3(), scale), new Vec3(), new Quat(), scale);
        expect(shape.worldSphere.radius).toBe(15);
    });
});
