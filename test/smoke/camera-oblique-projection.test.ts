import { Mat4, Vec4 } from '../../src/cocos/core';
import { Device } from '../../src/cocos/gfx';
import { Camera } from '../../src/cocos/render-scene/scene';

describe('native oblique near-plane projection contract', () => {
    const variants = [-1, 0].flatMap((minZ) =>
        [-1, 1].flatMap((signY) =>
            [0, 1, 2, 3].flatMap((orientation) =>
                [false, true].map((orthographic) => ({ minZ, signY, orientation, orthographic })),
            ),
        ),
    );
    test.each(variants)('plane/far/XY invariant %j', ({ minZ, signY, orientation, orthographic }) => {
        const camera = new Camera({ capabilities: { clipSpaceMinZ: minZ, clipSpaceSignY: signY } } as Device);
        const base = orthographic
            ? Mat4.ortho(new Mat4(), -4, 4, -3, 3, 0.1, 30, minZ, signY, orientation)
            : Mat4.perspective(new Mat4(), Math.PI / 2, 4 / 3, 0.1, 30, true, minZ, signY, orientation);
        // Isolate the public camera method's actual matrix math from host device,
        // window and node lifecycle; browser fixture checks those native paths.
        jest.spyOn(camera, 'update').mockImplementation(() => {
            camera.matProj.set(base);
            Mat4.invert(camera.matProjInv, base);
        });
        const plane = new Vec4(0.2, 0.35, -0.4, -1.7);
        const original = plane.clone();
        camera.calculateObliqueMat(plane);
        const clipped = camera.matProj.clone();
        expect(plane).toEqual(original);
        const ndc = (p: Vec4, m = clipped) => {
            const v = p.clone().transformMat4(m);
            return [v.x / v.w, v.y / v.w, v.z / v.w];
        };
        for (const [x, y] of [
            [0, 0],
            [0.6, -0.2],
            [-0.4, 0.9],
        ]) {
            const z = (plane.x * x + plane.y * y + plane.w) / -plane.z;
            const p = new Vec4(x, y, z, 1);
            expect(ndc(p)[2]).toBeCloseTo(minZ, 10);
            expect(ndc(p).slice(0, 2)).toEqual(ndc(p, base).slice(0, 2));
            expect(ndc(new Vec4(x, y, z - 0.3, 1))[2]).toBeGreaterThan(minZ);
            expect(ndc(new Vec4(x, y, z + 0.3, 1))[2]).toBeLessThan(minZ);
        }
        const invBase = Mat4.invert(new Mat4(), base);
        const farCorners = [-1, 1].flatMap((x) => [-1, 1].map((y) => new Vec4(x, y, 1, 1).transformMat4(invBase)));
        const depths = farCorners.map((p) => ndc(p)[2]);
        expect(Math.max(...depths)).toBeCloseTo(1, 10);
        expect(depths.every((z) => z <= 1 + 1e-10)).toBe(true);
        camera.calculateObliqueMat(plane);
        expect(camera.matProj).toEqual(clipped);
        const restored = new Vec4(0.4, 0.7, -6, 1).transformMat4(camera.matProj).transformMat4(camera.matProjInv);
        expect(restored.x).toBeCloseTo(0.4, 10);
        expect(restored.y).toBeCloseTo(0.7, 10);
        expect(restored.z).toBeCloseTo(-6, 10);
        expect(restored.w).toBeCloseTo(1, 10);
    });
});
