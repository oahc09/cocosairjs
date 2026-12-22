/* D12-02 independent CPU voxel-probe research. Not a runtime baker or GPU result. */
'use strict';
const SH = require('./upstream-probe-sh-reference.js');
const MAX_CELLS = 1 << 20;
const MAX_PROBES = 4096;
function integer(n, min, max, label) {
    if (!Number.isInteger(n) || n < min || n > max) throw new RangeError(label);
    return n;
}
function rgb(value) {
    if (!value || value.length !== 3 || !Array.from(value).every((v) => Number.isFinite(v) && v >= 0 && v <= 65504))
        throw new RangeError('VOXEL_LINEAR_RGB');
    return Array.from(value);
}
function gridData(size, solid, radiance) {
    if (!size || size.length !== 3) throw new RangeError('VOXEL_SIZE');
    const dims = Array.from(size, (n) => integer(n, 1, MAX_CELLS, 'VOXEL_SIZE'));
    const count = dims[0] * dims[1] * dims[2];
    if (
        !Number.isSafeInteger(count) ||
        count > MAX_CELLS ||
        !solid ||
        solid.length !== count ||
        !radiance ||
        radiance.length !== 3 * count
    )
        throw new RangeError('VOXEL_STORAGE');
    if (
        !Array.from(solid).every((v) => v === 0 || v === 1) ||
        !Array.from(radiance).every((v) => Number.isFinite(v) && v >= 0 && v <= 65504)
    )
        throw new RangeError('VOXEL_CONTENT');
    return { dims, solid: Uint8Array.from(solid), radiance: Float32Array.from(radiance) };
}
const index = (dims, x, y, z) => x + dims[0] * (y + dims[1] * z);
const inside = (v, dims) => v.every((p, i) => p >= 0 && p < dims[i]);
function checkProbe(grid, origin) {
    const p = Array.from(origin || []);
    if (
        p.length !== 3 ||
        !p.every(Number.isFinite) ||
        !inside(p, grid.dims) ||
        grid.solid[index(grid.dims, ...p.map(Math.floor))]
    )
        throw new RangeError('VOXEL_PROBE');
    return p;
}
/**
 * Grid-space DDA; unit voxels, half-open domain. Returns first opaque voxel index or -1.
 * Ray contacts of zero length (edge/corner crossings) do not count as occupied voxels.
 * Probe origin is inside an empty voxel; outside and inside-solid origins are rejected.
 */
function trace(grid, origin, direction) {
    const p = checkProbe(grid, origin);
    const raw = Array.from(direction || []);
    if (raw.length !== 3 || !raw.every(Number.isFinite)) throw new RangeError('VOXEL_DIRECTION');
    const scale = Math.max(...raw.map(Math.abs));
    if (scale === 0) throw new RangeError('VOXEL_DIRECTION');
    const d = SH.unit(raw.map((v) => v / scale));
    let cell = p.map((v, i) => Math.floor(v) - (d[i] < 0 && Number.isInteger(v) ? 1 : 0));
    const step = d.map(Math.sign);
    const delta = d.map((v) => (v === 0 ? Infinity : Math.abs(1 / v)));
    const next = d.map((v, i) => (v === 0 ? Infinity : (cell[i] + (v > 0 ? 1 : 0) - p[i]) / v));
    for (let count = 0; count <= grid.dims.reduce((a, b) => a + b, 0); count++) {
        if (!inside(cell, grid.dims)) return -1;
        const i = index(grid.dims, ...cell);
        if (grid.solid[i]) return i;
        const t = Math.min(...next);
        // Advance all axes tied at the crossing: no phantom blocks at corners.
        const epsilon = 8 * Number.EPSILON * Math.max(1, Math.abs(t));
        for (let axis = 0; axis < 3; axis++) {
            if (next[axis] <= t + epsilon) {
                cell[axis] += step[axis];
                next[axis] += delta[axis];
            }
        }
    }
    throw new Error('VOXEL_DDA_PROGRESS');
}
function sampleDirections(n) {
    const directions = [];
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
        const z = 1 - (2 * (i + 0.5)) / n;
        const r = Math.sqrt(Math.max(0, 1 - z * z));
        const a = i * goldenAngle;
        directions.push([r * Math.cos(a), r * Math.sin(a), z]);
    }
    return directions;
}
/**
 * Sparse caller-supplied probe positions. Linear incident radiance is supplied per occupied voxel;
 * sky is constant. No triangle voxelization, indirect bounce, interpolation or lighting integration.
 * Work is sliced by a ray budget; a finished capture has canonical L2 SH and Cocos packing.
 */
class VoxelProbeBaker {
    constructor({ size, solid, radiance, probes, sky, samples = 128 }) {
        this.grid = gridData(size, solid, radiance);
        if (!Array.isArray(probes) || probes.length < 1 || probes.length > MAX_PROBES)
            throw new RangeError('VOXEL_PROBE_COUNT');
        this.probes = probes.map((p) => checkProbe(this.grid, p));
        this.sky = rgb(sky);
        this.samples = integer(samples, 1, 1024, 'VOXEL_SAMPLES');
        this.directions = sampleDirections(this.samples);
        this.bases = this.directions.map(SH.basis);
        this.coefficients = this.probes.map(() => Array.from({ length: 9 }, () => [0, 0, 0]));
        this.totalRays = this.probes.length * this.samples;
        this.rays = 0;
    }
    step(budget) {
        integer(budget, 1, this.totalRays, 'VOXEL_BUDGET');
        const end = Math.min(this.totalRays, this.rays + budget);
        const weight = (4 * Math.PI) / this.samples;
        while (this.rays < end) {
            const probe = Math.floor(this.rays / this.samples);
            const sample = this.rays % this.samples;
            const hit = trace(this.grid, this.probes[probe], this.directions[sample]);
            const color = hit < 0 ? this.sky : this.grid.radiance.subarray(hit * 3, hit * 3 + 3);
            for (let k = 0; k < 9; k++)
                for (let c = 0; c < 3; c++) this.coefficients[probe][k][c] += color[c] * this.bases[sample][k] * weight;
            this.rays++;
        }
        return { rays: this.rays, total: this.totalRays, done: this.rays === this.totalRays };
    }
    result() {
        if (this.rays !== this.totalRays) throw new Error('VOXEL_BAKE_INCOMPLETE');
        return this.coefficients.map((c) => ({
            radianceSH: c.map((row) => Array.from(row)),
            packedCocos: SH.packCocosUBO(SH.toCocosCoefficients(c)),
        }));
    }
}
module.exports = { gridData, trace, VoxelProbeBaker };
