/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
/**
 * Face-consistent indexed Marching Cubes on a regular cubic scalar grid.
 * Algorithm/reference audit: three.js #36082, 018d65dfca3751b45e545b0f46f03ed6ef4455d4
 * (rolling edge and normal planes, packed occupancy). Independent AIR implementation;
 * no upstream lookup table or geometry/material layer imported.
 */
export interface AirIsosurface {
    /** Views are borrowed until the next extraction on this instance. */
    readonly positions: Float32Array;
    readonly normals: Float32Array;
    readonly indices: Uint32Array;
    readonly activeCells: number;
    readonly visitedCells: number;
    readonly vertices: number;
    readonly triangles: number;
    readonly scratchBytes: number;
    readonly normalEvaluations: number;
}
export interface AirMarchingCubesOptions {
    /** Samples per axis, [2,128], covering [-1,1]^3 inclusive. */
    resolution: number;
    maxVertices?: number;
    maxIndices?: number;
    /** Deliberately independent dense traversal, uncached triangle soup, same numerical contract. */
    mode?: 'indexed' | 'reference';
}
function failure(message: string): never {
    throw Object.assign(new RangeError('[AIR_E_ISOSURFACE] ' + message), { code: 'AIR_E_ISOSURFACE' });
}
const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
] as const;
const edges = [
    [0, 1, 0],
    [1, 2, 1],
    [3, 2, 0],
    [0, 3, 1],
    [4, 5, 0],
    [5, 6, 1],
    [7, 6, 0],
    [4, 7, 1],
    [0, 4, 2],
    [1, 5, 2],
    [2, 6, 2],
    [3, 7, 2],
] as const;
// Identical global face ordering on both neighbouring cells. Four-crossing saddle tie takes
// the same diagonal on either side. Interior ambiguous cells retain separate boundary loops.
const faces: ReadonlyArray<readonly [readonly number[], readonly number[]]> = [
    [
        [0, 1, 2, 3],
        [0, 1, 2, 3],
    ],
    [
        [4, 5, 6, 7],
        [4, 5, 6, 7],
    ],
    [
        [0, 1, 5, 4],
        [0, 9, 4, 8],
    ],
    [
        [3, 2, 6, 7],
        [2, 10, 6, 11],
    ],
    [
        [0, 3, 7, 4],
        [3, 11, 7, 8],
    ],
    [
        [1, 2, 6, 5],
        [1, 10, 5, 9],
    ],
] as const;
const crossing = (mask: number, edge: number) => ((mask >> edges[edge][0]) ^ (mask >> edges[edge][1])) & 1;
/** Each triangle is a triple of local cube edge numbers. */
function polygon(mask: number, values: readonly number[] | Float64Array): readonly number[] {
    const a = new Int8Array(12).fill(-1),
        b = new Int8Array(12).fill(-1);
    const connect = (i: number, j: number) => {
        if (a[i] < 0) a[i] = j;
        else b[i] = j;
        if (a[j] < 0) a[j] = i;
        else b[j] = i;
    };
    for (const [c, e] of faces) {
        const live = e.filter((i) => crossing(mask, i));
        if (live.length === 2) connect(live[0], live[1]);
        else if (live.length === 4) {
            // Bilinear saddle asymptotic decider. Compare products in Float64
            // (finite Float32 inputs cannot overflow Float64 here).
            if (values[c[0]] * values[c[2]] >= values[c[1]] * values[c[3]]) {
                connect(e[0], e[1]);
                connect(e[2], e[3]);
            } else {
                connect(e[0], e[3]);
                connect(e[1], e[2]);
            }
        }
    }
    const triangles: number[] = [];
    let used = 0;
    for (let start = 0; start < 12; start++) {
        if ((used >> start) & 1 || a[start] < 0) continue;
        const loop = [start];
        let prior = start,
            cur = a[start];
        used |= 1 << start;
        while (cur !== start && loop.length < 12 && cur >= 0 && !((used >> cur) & 1)) {
            loop.push(cur);
            used |= 1 << cur;
            const next = a[cur] === prior ? b[cur] : a[cur];
            prior = cur;
            cur = next;
        }
        if (cur !== start) continue;
        for (let j = 1; j + 1 < loop.length; j++) triangles.push(loop[0], loop[j], loop[j + 1]);
    }
    return triangles;
}
const cases = Array.from({ length: 256 }, (_, mask) => {
    const ambiguous = faces.some(([, e]) => e.every((i) => crossing(mask, i)));
    return ambiguous
        ? null
        : polygon(
              mask,
              Array.from({ length: 8 }, (_, i) => ((mask >> i) & 1 ? 1 : -1)),
          );
});
type Plane = { edges: Int32Array[]; corners: Int32Array; normals: Float32Array; ready: Uint8Array; bits: Uint32Array };
function makePlane(n: number, stride: number): Plane {
    return {
        edges: [new Int32Array(n * n), new Int32Array(n * n), new Int32Array(n * n)],
        corners: new Int32Array(n * n),
        normals: new Float32Array(n * n * 3),
        ready: new Uint8Array(n * n),
        bits: new Uint32Array(n * stride),
    };
}
function resetPlane(p: Plane): void {
    p.edges.forEach((e) => e.fill(-1));
    p.corners.fill(-1);
    p.ready.fill(0);
    p.bits.fill(0);
}

/** A reusable two-plane extractor. It reads caller-owned scalar samples synchronously;
 * no dense three-dimensional edge/normal cache. Negative field gradient points outside.
 * Exactly equal samples are outside; equal-edge endpoints use a shared canonical corner.
 * Degenerate zero-area triangles are not emitted. Open domain boundaries are not capped.
 */
export class AirMarchingCubes {
    public readonly resolution: number;
    private readonly mode: 'indexed' | 'reference';
    private readonly maxVertices: number;
    private readonly maxIndices: number;
    private readonly stride: number;
    private readonly planes: Plane[];
    private positions = new Float32Array(1024 * 3);
    private normals = new Float32Array(1024 * 3);
    private indices = new Uint32Array(2048);
    private vertexCount = 0;
    private indexCount = 0;
    private field!: Float32Array;
    private iso = 0;
    private evaluatedNormals = 0;
    private readonly values = new Float64Array(8);
    private readonly ids = new Int32Array(12);
    private readonly normalA = new Float32Array(3);
    private readonly normalB = new Float32Array(3);
    private readonly offsets: number[];
    constructor(options: AirMarchingCubesOptions) {
        const { resolution: n, mode = 'indexed', maxVertices = 2000000, maxIndices = 6000000 } = options;
        if (
            !Number.isInteger(n) ||
            n < 2 ||
            n > 128 ||
            !['indexed', 'reference'].includes(mode) ||
            !Number.isSafeInteger(maxVertices) ||
            maxVertices < 3 ||
            maxVertices > 12000000 ||
            !Number.isSafeInteger(maxIndices) ||
            maxIndices < 3 ||
            maxIndices > 36000000
        )
            failure('invalid resolution/mode/capacity');
        this.resolution = n;
        this.mode = mode;
        this.maxVertices = maxVertices;
        this.maxIndices = maxIndices;
        this.stride = Math.ceil(n / 32) + 1;
        this.planes = [makePlane(n, this.stride), makePlane(n, this.stride)];
        this.offsets = corners.map((c) => c[0] + n * c[1] + n * n * c[2]);
    }
    private pack(z: number, p: Plane): void {
        resetPlane(p);
        const n = this.resolution,
            plane = n * n,
            field = this.field,
            iso = this.iso;
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++) {
                const value = field[z * plane + y * n + x];
                if (!Number.isFinite(value)) failure('scalar samples must be finite');
                if (value > iso) p.bits[y * this.stride + (x >>> 5)] |= 1 << (x & 31);
            }
    }
    private growVertices(): void {
        if (this.vertexCount >= this.maxVertices) failure('vertex capacity exceeded');
        if ((this.vertexCount + 1) * 3 <= this.positions.length) return;
        const count = Math.min(this.maxVertices, Math.max(this.vertexCount + 1, (this.positions.length / 3) * 2));
        const p = new Float32Array(count * 3),
            n = new Float32Array(count * 3);
        p.set(this.positions);
        n.set(this.normals);
        this.positions = p;
        this.normals = n;
    }
    private pushTriangle(a: number, b: number, c: number): void {
        if (a === b || a === c || b === c) return;
        const p = this.positions,
            n = this.normals,
            i = a * 3,
            j = b * 3,
            k = c * 3;
        const x = p[j] - p[i],
            y = p[j + 1] - p[i + 1],
            z = p[j + 2] - p[i + 2],
            u = p[k] - p[i],
            v = p[k + 1] - p[i + 1],
            w = p[k + 2] - p[i + 2];
        const nx = y * w - z * v,
            ny = z * u - x * w,
            nz = x * v - y * u;
        if (nx === 0 && ny === 0 && nz === 0) return;
        if (
            nx * (n[i] + n[j] + n[k]) + ny * (n[i + 1] + n[j + 1] + n[k + 1]) + nz * (n[i + 2] + n[j + 2] + n[k + 2]) <
            0
        )
            [b, c] = [c, b];
        if (this.indexCount + 3 > this.maxIndices) failure('index capacity exceeded');
        if (this.indexCount + 3 > this.indices.length) {
            const next = new Uint32Array(Math.min(this.maxIndices, this.indices.length * 2));
            next.set(this.indices);
            this.indices = next;
        }
        this.indices[this.indexCount++] = a;
        this.indices[this.indexCount++] = b;
        this.indices[this.indexCount++] = c;
    }
    private normal(x: number, y: number, z: number, p: Plane | null, out: Float32Array): void {
        const n = this.resolution,
            plane = n * n,
            i = y * n + x,
            q = z * plane + i,
            f = this.field;
        if (p?.ready[i]) {
            out[0] = p.normals[i * 3];
            out[1] = p.normals[i * 3 + 1];
            out[2] = p.normals[i * 3 + 2];
            return;
        }
        const dx = (f[q - (x > 0 ? 1 : 0)] - f[q + (x < n - 1 ? 1 : 0)]) / (x === 0 || x === n - 1 ? 1 : 2),
            dy = (f[q - (y > 0 ? n : 0)] - f[q + (y < n - 1 ? n : 0)]) / (y === 0 || y === n - 1 ? 1 : 2),
            dz = (f[q - (z > 0 ? plane : 0)] - f[q + (z < n - 1 ? plane : 0)]) / (z === 0 || z === n - 1 ? 1 : 2);
        const len = Math.hypot(dx, dy, dz);
        out[0] = len ? dx / len : 0;
        out[1] = len ? dy / len : 0;
        out[2] = len ? dz / len : 0;
        this.evaluatedNormals++;
        if (p) {
            p.ready[i] = 1;
            p.normals.set(out, i * 3);
        }
    }
    private vertex(cx: number, cy: number, cz: number, edge: number, p0: Plane | null, p1: Plane | null): number {
        const [a, b, axis] = edges[edge],
            ca = corners[a],
            cb = corners[b],
            n = this.resolution,
            step = 2 / (n - 1);
        const ax = cx + ca[0],
            ay = cy + ca[1],
            az = cz + ca[2],
            bx = cx + cb[0],
            by = cy + cb[1],
            bz = cz + cb[2];
        const va = this.values[a],
            vb = this.values[b],
            t = Math.max(0, Math.min(1, -va / (vb - va)));
        const pa = ca[2] ? p1 : p0,
            pb = cb[2] ? p1 : p0;
        const ai = ay * n + ax,
            bi = by * n + bx,
            cache = t === 0 ? pa?.corners : t === 1 ? pb?.corners : pa?.edges[axis],
            key = t === 1 ? bi : ai;
        if (cache && cache[key] >= 0) return cache[key];
        this.growVertices();
        const id = this.vertexCount++,
            offset = id * 3;
        this.positions[offset] = -1 + (ax + (bx - ax) * t) * step;
        this.positions[offset + 1] = -1 + (ay + (by - ay) * t) * step;
        this.positions[offset + 2] = -1 + (az + (bz - az) * t) * step;
        this.normal(ax, ay, az, pa, this.normalA);
        this.normal(bx, by, bz, pb, this.normalB);
        let nx = this.normalA[0] * (1 - t) + this.normalB[0] * t,
            ny = this.normalA[1] * (1 - t) + this.normalB[1] * t,
            nz = this.normalA[2] * (1 - t) + this.normalB[2] * t;
        const len = Math.hypot(nx, ny, nz);
        if (len) {
            nx /= len;
            ny /= len;
            nz /= len;
        } else {
            const side = va > 0 ? 1 : -1;
            nx = axis === 0 ? side : 0;
            ny = axis === 1 ? side : 0;
            nz = axis === 2 ? side : 0;
        }
        this.normals[offset] = nx;
        this.normals[offset + 1] = ny;
        this.normals[offset + 2] = nz;
        if (cache) cache[key] = id;
        return id;
    }
    private cell(x: number, y: number, z: number, mask: number, p0: Plane | null, p1: Plane | null): void {
        const n = this.resolution,
            q = (z * n + y) * n + x;
        for (let i = 0; i < 8; i++) this.values[i] = this.field[q + this.offsets[i]] - this.iso;
        const tris = cases[mask] ?? polygon(mask, this.values);
        if (p0) {
            this.ids.fill(-1);
            for (let t = 0; t < tris.length; t += 3) {
                let a = tris[t],
                    b = tris[t + 1],
                    c = tris[t + 2];
                if (this.ids[a] < 0) this.ids[a] = this.vertex(x, y, z, a, p0, p1);
                if (this.ids[b] < 0) this.ids[b] = this.vertex(x, y, z, b, p0, p1);
                if (this.ids[c] < 0) this.ids[c] = this.vertex(x, y, z, c, p0, p1);
                this.pushTriangle(this.ids[a], this.ids[b], this.ids[c]);
            }
        } else {
            // Dense reference re-evaluates each triangle corner without any shared cache.
            for (let t = 0; t < tris.length; t += 3)
                this.pushTriangle(
                    this.vertex(x, y, z, tris[t], null, null),
                    this.vertex(x, y, z, tris[t + 1], null, null),
                    this.vertex(x, y, z, tris[t + 2], null, null),
                );
        }
    }
    extract(field: Float32Array, iso: number): AirIsosurface {
        const n = this.resolution,
            n2 = n * n;
        if (!(field instanceof Float32Array) || field.length !== n * n2 || !Number.isFinite(iso))
            failure('expected finite threshold and cubic Float32 scalar samples');
        // Greater/lesser than Float32 max is a valid extreme threshold, with no active cells.
        this.field = field;
        this.iso = iso;
        this.vertexCount = this.indexCount = this.evaluatedNormals = 0;
        try {
            let activeCells = 0,
                visitedCells = 0;
            if (this.mode === 'reference') {
                for (const value of field) if (!Number.isFinite(value)) failure('scalar samples must be finite');
                for (let z = 0; z < n - 1; z++)
                    for (let y = 0; y < n - 1; y++)
                        for (let x = 0; x < n - 1; x++) {
                            visitedCells++;
                            const q = (z * n + y) * n + x;
                            let mask = 0;
                            for (let i = 0; i < 8; i++) if (field[q + this.offsets[i]] > iso) mask |= 1 << i;
                            if (mask === 0 || mask === 255) continue;
                            activeCells++;
                            this.cell(x, y, z, mask, null, null);
                        }
            } else {
                let bottom = this.planes[0],
                    top = this.planes[1],
                    words = Math.ceil((n - 1) / 32);
                const stride = this.stride,
                    lastMask = (n - 1) % 32 ? 0xffffffff >>> (32 - ((n - 1) % 32)) : -1;
                this.pack(0, bottom);
                for (let z = 0; z < n - 1; z++) {
                    this.pack(z + 1, top);
                    for (let y = 0; y < n - 1; y++)
                        for (let w = 0; w < words; w++) {
                            const i = y * stride + w,
                                j = i + stride;
                            const A = bottom.bits[i],
                                B = bottom.bits[j],
                                C = top.bits[i],
                                D = top.bits[j],
                                a = (A >>> 1) | (bottom.bits[i + 1] << 31),
                                b = (B >>> 1) | (bottom.bits[j + 1] << 31),
                                c = (C >>> 1) | (top.bits[i + 1] << 31),
                                d = (D >>> 1) | (top.bits[j + 1] << 31);
                            let bits = (A | B | C | D | a | b | c | d) & ~(A & B & C & D & a & b & c & d);
                            if (w === words - 1) bits &= lastMask;
                            while (bits) {
                                const bit = bits & -bits,
                                    k = 31 - Math.clz32(bit);
                                bits ^= bit;
                                const mask =
                                    ((A >>> k) & 1) |
                                    (((a >>> k) & 1) << 1) |
                                    (((b >>> k) & 1) << 2) |
                                    (((B >>> k) & 1) << 3) |
                                    (((C >>> k) & 1) << 4) |
                                    (((c >>> k) & 1) << 5) |
                                    (((d >>> k) & 1) << 6) |
                                    (((D >>> k) & 1) << 7);
                                activeCells++;
                                visitedCells++;
                                this.cell((w << 5) + k, y, z, mask, bottom, top);
                            }
                        }
                    const swap = bottom;
                    bottom = top;
                    top = swap;
                }
            }
            const scratchBytes = this.planes.reduce(
                (sum, p) =>
                    sum +
                    p.edges.reduce((v, e) => v + e.byteLength, 0) +
                    p.corners.byteLength +
                    p.normals.byteLength +
                    p.ready.byteLength +
                    p.bits.byteLength,
                0,
            );
            // Drop the caller array reference after synchronous extraction.
            return {
                positions: this.positions.subarray(0, this.vertexCount * 3),
                normals: this.normals.subarray(0, this.vertexCount * 3),
                indices: this.indices.subarray(0, this.indexCount),
                activeCells,
                visitedCells,
                vertices: this.vertexCount,
                triangles: this.indexCount / 3,
                scratchBytes,
                normalEvaluations: this.evaluatedNormals,
            };
        } finally {
            this.field = new Float32Array(0);
        }
    }
}
