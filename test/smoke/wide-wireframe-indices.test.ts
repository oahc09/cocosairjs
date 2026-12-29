/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { primitives } from '../../src/exports/primitive';
import { PrimitiveMode } from '../../src/cocos/gfx';

describe('indexed triangle wireframes', () => {
    const triangleIndices = [0, 65536, 2, 1, 65536, 3, 65536, 0, 4];
    // The shared 0–65536 edge is kept only in its first direction; 1–65536 is distinct.
    const expected = [0, 65536, 65536, 2, 2, 0, 1, 65536, 65536, 3, 3, 1, 0, 4, 4, 65536];

    test('the legacy index helper preserves wide edges and first-visit order', () => {
        expect(primitives.wireframe(triangleIndices)).toEqual(expected);
    });

    test('geometry conversion agrees with index conversion and leaves its positions untouched', () => {
        const positions = new Array(65537 * 3).fill(0);
        const geometry = { positions, indices: triangleIndices.slice(), primitiveMode: PrimitiveMode.TRIANGLE_LIST };
        expect(primitives.wireframed(geometry)).toBe(geometry);
        expect(geometry.positions).toBe(positions);
        expect(geometry.primitiveMode).toBe(PrimitiveMode.LINE_LIST);
        expect(geometry.indices).toEqual(expected);
    });

    test('a real 256×256 plane has one line for each horizontal, vertical and diagonal edge', () => {
        const n = 256;
        const grid = primitives.plane({ widthSegments: n, lengthSegments: n, includeNormal: false, includeUV: false });
        const result = primitives.wireframed(grid);
        expect(result.positions.length / 3).toBe((n + 1) ** 2);
        expect(result.indices!.length / 2).toBe(2 * n * (n + 1) + n * n);
    });

    test('ordinary 16-bit triangles retain their original line ordering', () => {
        expect(primitives.wireframe([0, 1, 2, 2, 1, 3])).toEqual([0, 1, 1, 2, 2, 0, 1, 3, 3, 2]);
    });
});
