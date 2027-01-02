import { Frustum, Sphere, intersect } from '../../src/cocos/core/geometry';
import { Mat4, Vec3 } from '../../src/cocos/core/math';

type Projection = 'orthographic' | 'perspective';
type Source = 'matrix' | 'builder';
type Pose = 'identity' | 'rotateTranslate' | 'mirrorTranslate';
const near = 1;
const far = 5;
const fov = Math.PI / 3;
const aspect = 1.5;
const ky = Math.tan(fov / 2);
const kx = aspect * ky;

function init(f: Frustum, projection: Projection, source: Source) {
    if (source === 'matrix') {
        const p =
            projection === 'orthographic'
                ? Mat4.ortho(new Mat4(), -4, 4, -2, 2, near, far)
                : Mat4.perspective(new Mat4(), fov, aspect, near, far);
        f.update(p, Mat4.invert(new Mat4(), p));
    } else if (projection === 'orthographic') {
        Frustum.createOrthographic(f, 8, 4, near, far, new Mat4());
    } else {
        Frustum.createPerspective(f, aspect, fov, near, far, new Mat4());
    }
    return f;
}

function poseMatrix(pose: Pose) {
    const m = new Mat4();
    if (pose !== 'identity') {
        if (pose === 'rotateTranslate') Mat4.fromYRotation(m, Math.PI / 2);
        else m.m00 = -1;
        m.m12 = 13;
        m.m13 = -6;
        m.m14 = 4;
    }
    return m;
}

// Independent analytical images, not a second call to the tested matrix/plane code.
function world(x: number, y: number, z: number, pose: Pose) {
    if (pose === 'rotateTranslate') return new Vec3(13 + z, -6 + y, 4 - x);
    if (pose === 'mirrorTranslate') return new Vec3(13 - x, -6 + y, 4 + z);
    return new Vec3(x, y, z);
}

function verify(f: Frustum, projection: Projection, pose: Pose) {
    const ortho = projection === 'orthographic';
    const hx = ortho ? 4 : 3 * kx;
    const hy = ortho ? 2 : 3 * ky;
    for (const [x, y, z] of [
        [0, 0, -3],
        [0, 0, -0.95],
        [0, 0, -0.6],
        [0, 0, -5.05],
        [0, 0, -5.6],
        [hx + 0.04, 0, -3],
        [-hx - 0.4, 0, -3],
        [0, hy + 0.04, -3],
        [0, -hy - 0.4, -3],
        [hx, hy, -3],
        [80, 0, -3],
    ]) {
        const halfX = ortho ? 4 : -z * kx;
        const halfY = ortho ? 2 : -z * ky;
        const nx = ortho ? 1 : Math.hypot(1, kx);
        const ny = ortho ? 1 : Math.hypot(1, ky);
        const expected = [(halfX + x) / nx, (halfX - x) / nx, (halfY + y) / ny, (halfY - y) / ny, -z - near, far + z];
        const p = world(x, y, z, pose);
        const radius = 0.1;
        expect(intersect.sphereFrustum(new Sphere(p.x, p.y, p.z, radius), f)).toBe(
            Number(expected.every((d) => d >= -radius)),
        );
        f.planes.forEach((plane, i) => {
            expect(plane.n.length()).toBeCloseTo(1, 10);
            expect(Vec3.dot(plane.n, p) - plane.d).toBeCloseTo(expected[i], 9);
        });
    }
}

describe.each<Projection>(['orthographic', 'perspective'])('%s frustum', (projection) => {
    describe.each<Source>(['matrix', 'builder'])('%s construction', (source) => {
        test.each<Pose>(['identity', 'rotateTranslate', 'mirrorTranslate'])(
            '%s preserves vertices and oriented half spaces',
            (pose) => {
                const f = init(new Frustum(), projection, source);
                verify(f, projection, 'identity');
                const expected = f.vertices.map((p) => world(p.x, p.y, p.z, pose));
                f.transform(poseMatrix(pose));
                f.vertices.forEach((p, i) => {
                    expect(p.x).toBeCloseTo(expected[i].x, 10);
                    expect(p.y).toBeCloseTo(expected[i].y, 10);
                    expect(p.z).toBeCloseTo(expected[i].z, 10);
                });
                verify(f, projection, pose);
            },
        );
    });
    it('rebuilds planes directly, after clone/copy and after reusing a destination', () => {
        const f = init(new Frustum(), projection, 'matrix');
        for (const target of [f, Frustum.clone(f), Frustum.copy(new Frustum(), f)]) {
            target.updatePlanes();
            verify(target, projection, 'identity');
            init(target, projection, 'builder').updatePlanes();
            verify(target, projection, 'identity');
        }
    });
});
