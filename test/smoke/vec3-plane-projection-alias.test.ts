import { Vec3 } from '../../src/cocos/core/math/vec3';
import { Vector3 } from '../../src/air/spark/spark-math';

describe('Vec3 projection onto a plane with a reused output vector', () => {
    test('Spark Vector3.projectOnPlane retains tangential velocity instead of zeroing it', () => {
        const velocity = new Vector3(3, 4, 5);
        const normal = new Vector3(0, 1, 0);
        expect(velocity.projectOnPlane(normal)).toBe(velocity);
        expect([velocity.x, velocity.y, velocity.z]).toEqual([3, 0, 5]);
        expect([normal.x, normal.y, normal.z]).toEqual([0, 1, 0]);
    });

    test('in-place projection to an inclined plane subtracts only the normal component', () => {
        const velocity = new Vec3(4, 5, 6);
        const normal = new Vec3(2, 2, 0);
        expect(Vec3.projectOnPlane(velocity, velocity, normal)).toBe(velocity);
        expect([velocity.x, velocity.y, velocity.z]).toEqual([-0.5, 0.5, 6]);
        expect(Vec3.dot(velocity, normal)).toBeCloseTo(0);
        expect(normal).toEqual(new Vec3(2, 2, 0));
    });

    test('in-place projection preserves an already tangential direction', () => {
        const velocity = new Vec3(4, 0, 6);
        Vec3.projectOnPlane(velocity, velocity, Vec3.UNIT_Y);
        expect(velocity).toEqual(new Vec3(4, 0, 6));
    });

    test('the documented projection fallback for zero normal retains input', () => {
        const velocity = new Vec3(4, 5, 6);
        Vec3.projectOnPlane(velocity, velocity, Vec3.ZERO);
        expect(velocity).toEqual(new Vec3(4, 5, 6));
    });

    test('separate output and output aliased to normal retain previous behavior', () => {
        const velocity = new Vec3(4, 5, 6);
        const normal = new Vec3(2, 2, 0);
        const out = Vec3.projectOnPlane(new Vec3(), velocity, normal);
        expect(out).toEqual(new Vec3(-0.5, 0.5, 6));
        expect(velocity).toEqual(new Vec3(4, 5, 6));
        Vec3.projectOnPlane(normal, velocity, normal);
        expect(normal).toEqual(out);
    });
});
