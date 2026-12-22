/* D12-03 standalone CPU TAAU research witness, not part of runtime pass graph. */
'use strict';
const MAX_PIXELS = 1 << 20;
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
function dimensions(w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > MAX_PIXELS)
        throw new RangeError('TAAU_SIZE');
}
function array(data, length, nonnegative, label) {
    if (
        !(data instanceof Float32Array) ||
        data.length !== length ||
        !data.every((v) => Number.isFinite(v) && (!nonnegative || v >= 0))
    )
        throw new RangeError(label);
}
function lanczos2(x) {
    const d = Math.abs(x);
    if (d >= 2) return 0;
    if (d < 1e-8) return 1;
    const p = Math.PI * d;
    return (2 * Math.sin(p) * Math.sin(p / 2)) / (p * p);
}
function pixel(w, h, x, y) {
    return clamp(x, 0, w - 1) + clamp(y, 0, h - 1) * w;
}
/**
 * Signed filter uses clamped texel indices and weight normalization. Neighbor range is
 * computed only from depth-compatible samples within a 3x3 low-resolution neighborhood.
 * The single-pass reference stores full-resolution linear RGB and linear depth separately.
 */
class TemporalUpscaleReference {
    constructor(width, height, currentWeight = 0.1) {
        dimensions(width, height);
        if (!Number.isFinite(currentWeight) || currentWeight < 0 || currentWeight > 1)
            throw new RangeError('TAAU_WEIGHT');
        this.width = width;
        this.height = height;
        this.currentWeight = currentWeight;
        this.color = [new Float32Array(width * height * 3), new Float32Array(width * height * 3)];
        this.depth = [new Float32Array(width * height), new Float32Array(width * height)];
        this.front = 0;
        this.valid = false;
        this.inputWidth = 0;
        this.inputHeight = 0;
    }
    reset() {
        this.valid = false;
    }
    /**
     * Positive jitter means the current texture lookup moves by that many input texels.
     * Motion is current-to-prior normalized UV displacement, sampled nearest at current
     * raster phase. Depth is positive linear depth in mutually comparable view-space units
     * (0 = invalid; moving-camera inputs require caller-corrected reprojection).
     * Prior and current arrays are borrowed read-only until the next invocation.
     */
    render({ width, height, color, depth, motion, jitter = [0, 0], cameraCut = false }) {
        dimensions(width, height);
        if (width > this.width || height > this.height) throw new RangeError('TAAU_SCALE');
        array(color, width * height * 3, true, 'TAAU_COLOR');
        array(depth, width * height, true, 'TAAU_DEPTH');
        array(motion, width * height * 2, false, 'TAAU_MOTION');
        if ([color, depth, motion].some((a) => this.color.concat(this.depth).some((b) => a.buffer === b.buffer)))
            throw new RangeError('TAAU_ALIAS');
        if (
            !jitter ||
            jitter.length !== 2 ||
            !Array.from(jitter).every((v) => Number.isFinite(v) && Math.abs(v) <= 0.5)
        )
            throw new RangeError('TAAU_JITTER');
        if (typeof cameraCut !== 'boolean') throw new TypeError('TAAU_CUT');
        const canReuse = this.valid && !cameraCut && this.inputWidth === width && this.inputHeight === height;
        const prior = this.front,
            next = 1 - prior;
        const out = this.color[next],
            outDepth = this.depth[next];
        let accepted = 0;
        const ow = this.width,
            oh = this.height;
        const epsilon = (z) => Math.max(0.01, z * 0.015);
        for (let y = 0; y < oh; y++)
            for (let x = 0; x < ow; x++) {
                const u = (x + 0.5) / ow,
                    v = (y + 0.5) / oh;
                const sx = u * width - 0.5 + jitter[0],
                    sy = v * height - 0.5 + jitter[1];
                const cx = Math.floor(sx + 0.5),
                    cy = Math.floor(sy + 0.5);
                const center = pixel(width, height, cx, cy),
                    base = center * 3;
                const z = depth[center];
                const similar = (i) => z > 0 && depth[i] > 0 && Math.abs(depth[i] - z) <= epsilon(z);
                const lo = Array.from(color.subarray(base, base + 3));
                const hi = lo.slice();
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const i = pixel(width, height, cx + dx, cy + dy);
                        if (i !== center && !similar(i)) continue;
                        for (let c = 0; c < 3; c++) {
                            lo[c] = Math.min(lo[c], color[i * 3 + c]);
                            hi[c] = Math.max(hi[c], color[i * 3 + c]);
                        }
                    }
                let sumWeight = 0;
                const sum = [0, 0, 0];
                for (let iy = Math.floor(sy) - 1; iy <= Math.floor(sy) + 2; iy++) {
                    const wy = lanczos2(sy - iy);
                    for (let ix = Math.floor(sx) - 1; ix <= Math.floor(sx) + 2; ix++) {
                        const i = pixel(width, height, ix, iy);
                        if (i !== center && !similar(i)) continue;
                        const weight = wy * lanczos2(sx - ix);
                        sumWeight += weight;
                        for (let c = 0; c < 3; c++) sum[c] += weight * color[i * 3 + c];
                    }
                }
                const current = sum.map((value, c) =>
                    clamp(Math.abs(sumWeight) > 1e-8 ? value / sumWeight : color[base + c], lo[c], hi[c]),
                );
                const pu = u + motion[2 * center],
                    pv = v + motion[2 * center + 1];
                // Reject before index conversion; UV==1 belongs outside the half-open image.
                const inBounds = pu >= 0 && pu < 1 && pv >= 0 && pv < 1;
                const priorIndex = inBounds ? Math.floor(pu * ow) + Math.floor(pv * oh) * ow : -1;
                const pz = priorIndex >= 0 ? this.depth[prior][priorIndex] : 0;
                const reuse = canReuse && inBounds && z > 0 && pz > 0 && Math.abs(pz - z) <= epsilon(z);
                const coverage = (1 - Math.abs(sx - cx)) * (1 - Math.abs(sy - cy));
                const alpha = this.currentWeight + (1 - this.currentWeight) * 0.5 * coverage;
                const outputIndex = y * ow + x;
                if (reuse) accepted++;
                for (let c = 0; c < 3; c++) {
                    const history = reuse ? clamp(this.color[prior][priorIndex * 3 + c], lo[c], hi[c]) : current[c];
                    out[outputIndex * 3 + c] = alpha * current[c] + (1 - alpha) * history;
                }
                outDepth[outputIndex] = z;
            }
        this.front = next;
        this.valid = true;
        this.inputWidth = width;
        this.inputHeight = height;
        return { color: out, depth: outDepth, accepted, historyIndex: next };
    }
}
module.exports = { TemporalUpscaleReference };
