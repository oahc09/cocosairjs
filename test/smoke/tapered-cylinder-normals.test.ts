/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import cone from '../../src/cocos/primitive/cone';
import cylinder from '../../src/cocos/primitive/cylinder';

const radialSegments = 8;
const heightSegments = 2;
const options = { radialSegments, heightSegments, capped: true };

describe('tapered cylinder side normals', () => {
    test.each([
        ['widening', 3, 1, 4],
        ['narrowing', 0.5, 1, 2],
        ['untapered', 1, 1, 2],
    ] as const)('%s: side normals are unit, outward, and perpendicular to a side edge', (_, top, bottom, height) => {
        const { positions, normals } = cylinder(top, bottom, height, options);
        const stride = (radialSegments + 1) * 3;
        for (let i = 0; i < stride; i += 3) {
            const nx = normals![i],
                ny = normals![i + 1],
                nz = normals![i + 2];
            const dx = positions[i + stride] - positions[i];
            const dy = positions[i + stride + 1] - positions[i + 1];
            const dz = positions[i + stride + 2] - positions[i + 2];
            expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 8);
            expect(nx * positions[i] + nz * positions[i + 2]).toBeGreaterThan(0);
            expect(nx * dx + ny * dy + nz * dz).toBeCloseTo(0, 8);
        }
    });

    test('the default cone has the analytic side angle and keeps a flat bottom cap', () => {
        const { normals } = cone(undefined, undefined, options);
        // dr/dy = -0.5 at any side vertex; the cap is not part of the slope.
        expect(normals![1] / normals![2]).toBeCloseTo(0.5, 8);
        expect(
            normals!
                .slice((radialSegments + 1) * (heightSegments + 1) * 3)
                .every((value, i) => value === (i % 3 === 1 ? -1 : 0)),
        ).toBe(true);
    });
});
