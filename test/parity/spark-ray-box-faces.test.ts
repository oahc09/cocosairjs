// Reference package is isolated from the runtime; run with test/spark-math-parity.jest.config.js.
import * as Three from 'three';
import { Box3, Ray, Vector3 } from '../../src/air/spark/spark-math';

const bounds = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
const oracle = new Three.Box3(new Three.Vector3(-1, -1, -1), new Three.Vector3(1, 1, 1));
type V = [number, number, number];

function compare(o: V, d: V): void {
    const ray = new Ray(new Vector3(...o), new Vector3(...d));
    const target = new Vector3(7, 8, 9);
    const expected = new Three.Ray(new Three.Vector3(...o), new Three.Vector3(...d)).intersectBox(
        oracle,
        new Three.Vector3(),
    );
    const hit = ray.intersectBox(bounds, target);
    expect(ray.intersectsBox(bounds)).toBe(expected !== null);
    if (expected) {
        expect(hit).toBe(target);
        expect(target.toArray()).toEqual(expected.toArray());
    } else {
        expect(hit).toBeNull();
        expect(target.toArray()).toEqual([7, 8, 9]);
    }
}

describe('Spark box picking agrees with Three r180 at slab boundaries', () => {
    const cases: [string, V, V][] = [
        ['outward face contact', [1, 0, 0], [1, 0, 0]],
        ['inward face contact', [1, 0, 0], [-1, 0, 0]],
        ['parallel along upper face from outside', [1, 0, -2], [0, 0, 1]],
        ['parallel along lower face from inside', [-1, 0, 0], [0, 0, 1]],
        ['signed zero along upper edge', [1, 1, -2], [-0, -0, 1]],
        ['parallel outside', [2, 0, -2], [0, 0, 1]],
        ['inside exits', [0, 0, 0], [0, 0, -1]],
        ['outside enters', [-3, 0, 0], [1, 0, 0]],
    ];
    test.each(cases)('%s', (_name, o, d) => compare(o, d));

    test('six grid faces, both signs of parallel zero, and a nearby miss', () => {
        for (const x of [-2, -1, 0, 1, 2]) {
            for (const y of [-2, -1, 0, 1, 2]) {
                for (const z of [-2, -1, 0, 1, 2]) {
                    for (const sign of [-1, 1]) {
                        for (const zero of [0, -0]) {
                            compare([x, y, z], [sign, zero, zero]);
                            compare([x, y, z], [zero, sign, zero]);
                            compare([x, y, z], [zero, zero, sign]);
                        }
                    }
                }
            }
        }
    });
});
