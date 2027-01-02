/* Copyright (c) 2026 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { AABB, OBB, Sphere, distance, intersect } from '../../src/cocos/core/geometry';
import { Mat3, Mat4, Quat, Vec3 } from '../../src/cocos/core/math';
import { BuiltinBoxShape } from '../../src/cocos/physics/cocos/shapes/builtin-box-shape';

const localBox = () => new OBB(1, 2, 3, 1, 2, 3);
const xyz = (v: Vec3) => [v.x, v.y, v.z];

function bounds(box: OBB) {
    const min = new Vec3();
    const max = new Vec3();
    box.getBoundary(min, max);
    return [...xyz(min), ...xyz(max)];
}

// Independent oracle: transform the eight original corners, not the OBB axes or half extents.
function cornerBounds(matrix: Mat4) {
    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];
    for (const x of [0, 2]) {
        for (const y of [0, 4]) {
            for (const z of [0, 6]) {
                const p = Vec3.transformMat4(new Vec3(), new Vec3(x, y, z), matrix);
                xs.push(p.x);
                ys.push(p.y);
                zs.push(p.z);
            }
        }
    }
    return [Math.min(...xs), Math.min(...ys), Math.min(...zs), Math.max(...xs), Math.max(...ys), Math.max(...zs)];
}

describe('mirrored oriented box', () => {
    const reflected = new Vec3(-2, 3, -4);
    function reflectedBox() {
        const box = new OBB();
        localBox().transform(Mat4.fromScaling(new Mat4(), reflected), new Vec3(), new Quat(), reflected, box);
        return box;
    }
    test('signed translation of the off-origin center, unsigned face distances', () => {
        const box = reflectedBox();
        expect(xyz(box.center)).toEqual([-2, 6, -12]);
        expect(xyz(box.halfExtents)).toEqual([2, 6, 12]);
    });
    test('mirror produces correctly ordered minimum and maximum', () => {
        const box = reflectedBox();
        expect(bounds(box)).toEqual([-4, 0, -24, 0, 12, 0]);
    });
    test('closest point lies on the near face of the reflected solid', () => {
        const box = reflectedBox();
        const closest = distance.pt_point_obb(new Vec3(), new Vec3(-7, 3, -11), box);
        expect(xyz(closest)).toEqual([-4, 3, -11]);
    });
    test('a sphere at the box center intersects, while a sphere clear of it does not', () => {
        const box = reflectedBox();
        expect(intersect.sphereOBB(new Sphere(-2, 6, -12, 0.5), box)).toBe(true);
        expect(intersect.sphereOBB(new Sphere(-6, 3, -11, 0.5), box)).toBe(false);
    });
    test.each([
        [-2, 3, -4],
        [2, 3, 4],
        [-2, -3, -4],
        [0, -3, 4],
        [0, 0, 0],
    ])('rotated and translated bounds enclose exactly the eight corners for scale (%s,%s,%s)', (x, y, z) => {
        const source = localBox();
        const before = OBB.clone(source);
        const out = new OBB();
        const scale = new Vec3(x, y, z);
        const position = new Vec3(7, -5, 2);
        const rotation = Quat.fromEuler(new Quat(), 13, 26, -45);
        const matrix = Mat4.fromRTS(new Mat4(), rotation, position, scale);
        source.transform(matrix, position, rotation, scale, out);
        expect(source).toEqual(before);
        const independent = cornerBounds(matrix);
        bounds(out).forEach((v, i) => expect(v).toBeCloseTo(independent[i], 9));
        source.transform(matrix, position, rotation, scale, source);
        expect(source).toEqual(out);
    });
    test('scale-only update preserves output pose and supports aliasing', () => {
        const source = localBox();
        const out = new OBB(11, 22, 33);
        Mat3.fromQuat(out.orientation, Quat.fromEuler(new Quat(), 0, 0, 45));
        const pose = OBB.clone(out);
        source.setScale(reflected, out);
        expect(out.center).toEqual(pose.center);
        expect(out.orientation).toEqual(pose.orientation);
        expect(xyz(out.halfExtents)).toEqual([2, 6, 12]);
        expect(source).toEqual(localBox());
        source.setScale(reflected, source);
        expect(source.halfExtents).toEqual(out.halfExtents);
    });
    test('builtin collider resize and transform sync produce the same valid world bounds', () => {
        const shape = new BuiltinBoxShape();
        const collider = { size: new Vec3(2, 4, 6), node: { worldScale: reflected } };
        Object.defineProperty(shape, 'collider', { value: collider });
        shape.updateSize();
        expect(xyz(shape.worldObb.halfExtents)).toEqual([2, 6, 12]);
        collider.size.set(4, 2, 8);
        shape.updateSize();
        const aabb = new AABB();
        shape.getAABB(aabb);
        expect(xyz(aabb.halfExtents)).toEqual([4, 3, 16]);
        shape.transform(Mat4.fromScaling(new Mat4(), reflected), new Vec3(), new Quat(), reflected);
        expect(shape.worldObb.halfExtents).toEqual(aabb.halfExtents);
    });
});
