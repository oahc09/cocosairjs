// Public geometry helper as used to snap an interaction point onto a finite guide.
import { distance } from '../../src/cocos/core/geometry';
import { Vec3 } from '../../src/cocos/core/math/vec3';

type XYZ = [number, number, number];
const cases: { name: string; a: XYZ; b: XYZ; p: XYZ; expected: XYZ }[] = [
    { name: 'interior', a: [0, 0, 0], b: [10, 0, 0], p: [4, 3, 0], expected: [4, 0, 0] },
    { name: 'before start', a: [0, 0, 0], b: [10, 0, 0], p: [-2, 1, 0], expected: [0, 0, 0] },
    { name: 'beyond end', a: [0, 0, 0], b: [10, 0, 0], p: [12, 1, 0], expected: [10, 0, 0] },
    { name: 'reversed endpoints', a: [10, 0, 0], b: [0, 0, 0], p: [4, 3, 0], expected: [4, 0, 0] },
    { name: 'translated 3D diagonal', a: [1, 2, 3], b: [5, 6, 7], p: [4, 4, 4], expected: [3, 4, 5] },
    { name: 'exact endpoint', a: [1, 2, 3], b: [5, 6, 7], p: [5, 6, 7], expected: [5, 6, 7] },
    { name: 'zero length', a: [3, 2, 1], b: [3, 2, 1], p: [9, 5, 2], expected: [3, 2, 1] },
];

test.each(cases)('projects onto the finite segment: $name', ({ a, b, p, expected }) => {
    const out = new Vec3();
    distance.pt_point_line(out, new Vec3(...p), new Vec3(...a), new Vec3(...b));
    expect([out.x, out.y, out.z]).toEqual(expected);
});
