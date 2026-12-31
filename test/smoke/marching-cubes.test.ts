import { AirMarchingCubes, AirIsosurface } from '../../src/air/rendering/marching-cubes';
function field(n: number, fn: (x: number, y: number, z: number) => number): Float32Array {
    const result = new Float32Array(n * n * n);
    for (let z = 0; z < n; z++)
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++)
                result[(z * n + y) * n + x] = fn((x * 2) / (n - 1) - 1, (y * 2) / (n - 1) - 1, (z * 2) / (n - 1) - 1);
    return result;
}
const sphere = (n: number) => field(n, (x, y, z) => 0.573 - Math.hypot(x - 0.037, y + 0.024, z - 0.016));
function expanded(m: AirIsosurface): Float32Array {
    return Float32Array.from(
        Array.from(m.indices).flatMap((i) => [
            ...m.positions.subarray(i * 3, i * 3 + 3),
            ...m.normals.subarray(i * 3, i * 3 + 3),
        ]),
    );
}
function edgeCounts(m: AirIsosurface): Map<string, number> {
    const counts = new Map<string, number>();
    for (let i = 0; i < m.indices.length; i += 3)
        for (let j = 0; j < 3; j++) {
            const a = m.indices[i + j],
                b = m.indices[i + ((j + 1) % 3)],
                key = Math.min(a, b) + ':' + Math.max(a, b);
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    return counts;
}
describe('Face-consistent indexed Marching Cubes', () => {
    test.each([28, 64, 100])(
        'analytic sphere n=%d: grid-relative accuracy, closed topology, unit normals, outward winding',
        (n) => {
            const extractor = new AirMarchingCubes({ resolution: n }),
                m = extractor.extract(sphere(n), 0);
            expect(m.vertices).toBeGreaterThan(100);
            expect(m.triangles).toBeGreaterThan(100);
            let maxRadius = 0,
                minNormal = 1,
                maxNormError = 0,
                minWinding = 1;
            for (let i = 0; i < m.vertices; i++) {
                const p = m.positions.subarray(i * 3, i * 3 + 3),
                    norm = m.normals.subarray(i * 3, i * 3 + 3);
                const x = p[0] - 0.037,
                    y = p[1] + 0.024,
                    z = p[2] - 0.016,
                    len = Math.hypot(x, y, z);
                maxRadius = Math.max(maxRadius, Math.abs(len - 0.573));
                minNormal = Math.min(minNormal, (x * norm[0] + y * norm[1] + z * norm[2]) / len);
                maxNormError = Math.max(maxNormError, Math.abs(Math.hypot(...norm) - 1));
            }
            for (let i = 0; i < m.indices.length; i += 3) {
                const [a, b, c] = m.indices.subarray(i, i + 3);
                expect(a < m.vertices && b < m.vertices && c < m.vertices).toBe(true);
                const p = m.positions,
                    x = p[b * 3] - p[a * 3],
                    y = p[b * 3 + 1] - p[a * 3 + 1],
                    z = p[b * 3 + 2] - p[a * 3 + 2],
                    u = p[c * 3] - p[a * 3],
                    v = p[c * 3 + 1] - p[a * 3 + 1],
                    w = p[c * 3 + 2] - p[a * 3 + 2];
                const nx = y * w - z * v,
                    ny = z * u - x * w,
                    nz = x * v - y * u,
                    len = Math.hypot(nx, ny, nz);
                minWinding = Math.min(
                    minWinding,
                    (nx * m.normals[a * 3] + ny * m.normals[a * 3 + 1] + nz * m.normals[a * 3 + 2]) / len,
                );
            }
            expect(maxRadius).toBeLessThan((0.08 * 2) / (n - 1));
            expect(minNormal).toBeGreaterThan(0.998);
            expect(maxNormError).toBeLessThan(1e-6);
            expect(minWinding).toBeGreaterThan(0.98);
            expect([...edgeCounts(m).values()].every((count) => count === 2)).toBe(true);
            expect(m.visitedCells).toBe(m.activeCells);
            expect(m.scratchBytes).toBeLessThan(66 * n * n);
        },
    );
    test('dense reference and packed traversal reproduce identical expanded geometry, not just triangle counts', () => {
        const n = 32,
            source = sphere(n),
            indexed = new AirMarchingCubes({ resolution: n }),
            dense = new AirMarchingCubes({ resolution: n, mode: 'reference' });
        const a = indexed.extract(source, 0),
            b = dense.extract(source, 0);
        expect(a.triangles).toBe(b.triangles);
        expect(a.activeCells).toBe(b.activeCells);
        expect(a.vertices).toBeLessThan(b.vertices / 3);
        expect(a.normalEvaluations).toBeLessThan(b.normalEvaluations / 3);
        const av = expanded(a),
            bv = expanded(b);
        expect(av).toEqual(bv);
        const before = Array.from(a.indices),
            repeat = indexed.extract(source, 0);
        expect(Array.from(repeat.indices)).toEqual(before);
    });
    test('asymptotic decider yields the same two shared-face contour segments in both neighbouring cubes', () => {
        const n = 3,
            source = new Float32Array(27).fill(-1);
        const at = (x: number, y: number, z: number) => (z * n + y) * n + x;
        source[at(1, 0, 0)] = 2;
        source[at(1, 1, 0)] = -1;
        source[at(1, 1, 1)] = 2;
        source[at(1, 0, 1)] = -1;
        const m = new AirMarchingCubes({ resolution: n }).extract(source, 0);
        const expected = [
            [
                [0, -1 / 3, -1],
                [0, 0, -2 / 3],
            ],
            [
                [0, -2 / 3, 0],
                [0, -1, -1 / 3],
            ],
        ];
        const vertex = (p: number[]) => {
            for (let i = 0; i < m.vertices; i++)
                if (p.every((v, c) => Math.abs(v - m.positions[i * 3 + c]) < 1e-6)) return i;
            throw new Error('missing shared edge point ' + p);
        };
        const counts = edgeCounts(m);
        for (const [a, b] of expected) {
            const ia = vertex(a),
                ib = vertex(b),
                key = Math.min(ia, ib) + ':' + Math.max(ia, ib);
            expect(counts.get(key)).toBe(2);
        }
        // The opposite saddle pairing would be a crack if neighbouring faces chose differently.
        const wrongA = vertex(expected[0][0]),
            wrongB = vertex(expected[1][1]);
        expect(counts.has(Math.min(wrongA, wrongB) + ':' + Math.max(wrongA, wrongB))).toBe(false);
    });
    test('fixed saddle face connectivity survives neighbour traversal and empty/invalid/capacity states', () => {
        const n = 5,
            source = field(n, (x, y, z) => -(x * x + y * y + z * z > 0.85 ? 1 : 0) + (x * y > 0 ? 0.7 : -0.4));
        const indexed = new AirMarchingCubes({ resolution: n }),
            dense = new AirMarchingCubes({ resolution: n, mode: 'reference' });
        const a = indexed.extract(source, 0.1),
            b = dense.extract(source, 0.1);
        expect(expanded(a)).toEqual(expanded(b));
        // Exact-threshold plane has canonical shared corner indices and no degenerate triangles.
        const plane = indexed.extract(
            field(n, (x) => x),
            0,
        );
        expect(plane.vertices).toBe(n * n);
        expect(plane.triangles).toBe(2 * (n - 1) ** 2);
        expect(plane.positions.every(Number.isFinite) && plane.normals.every(Number.isFinite)).toBe(true);
        expect(indexed.extract(source, 1e300).triangles).toBe(0);
        expect(indexed.extract(source, -1e300).triangles).toBe(0);
        const bad = source.slice();
        bad[bad.length - 1] = NaN;
        expect(() => indexed.extract(bad, 0)).toThrow('AIR_E_ISOSURFACE');
        expect(() => new AirMarchingCubes({ resolution: n, maxVertices: 3 }).extract(source, 0.1)).toThrow(
            'AIR_E_ISOSURFACE',
        );
        expect(indexed.extract(source, 0.1).triangles).toBeGreaterThan(0);
    });
});
