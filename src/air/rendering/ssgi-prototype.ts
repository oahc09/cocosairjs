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
 * D10-04 lightweight normal/depth prepass + screen-space GI (SSGI) prototype.
 *
 * Opt-in research prototype only: it is NOT exported from `src/air/index.ts`,
 * does not change default rendering, and is not a formal public API. The CPU
 * reference below freezes the contracts a future GPU integration must honour
 * (prepass attachments, normal encoding, history validity, energy bounds);
 * the GLSL strings at the bottom are for that future integration and are not
 * wired into the default pipeline. Screen-space GI only sees
 * on-screen radiance: off-screen/occluded emitters contribute nothing, so
 * this must never be presented as complete global illumination.
 *
 * Audited contracts reused (see docs/guides/ssgi-prototype.md):
 * - MRT (`mrt-options.ts`): colour whitelist RGBA8/SRGB8_A8/RGBA16F/RGBA32F/
 *   RG16F/R32UI/R32I (no RG8/R16F), depth only Format.DEPTH/DEPTH_STENCIL,
 *   backing-pixel dimensions, scale + resize on `AirMRTTarget`.
 * - Post (`post-process.ts`): linear RGBA16F capture, exposure/tonemap at
 *   output; SSGI therefore works in linear radiance before tonemapping.
 * - TAA (`builtin/taa-depth-clamp.ts`): history is reprojected from depth
 *   with the previous view-projection; behind-camera (clip w <= 0),
 *   off-screen, NaN/Inf and depth-discontinuous history is rejected, with a
 *   depth tolerance of max(0.01, 1.5% of eye depth). This prototype applies
 *   the same rejection rules to its own history (separate buffer; there is
 *   no SSR history in `src/air/rendering` to share or conflict with).
 */

export type SSGIMode = 'off' | 'single' | 'multi';
export type SSGINormalEncoding = 'oct8' | 'rgb8' | 'rg16f-oct' | 'rgba16f';
export type SSGIFormatName = 'RGBA8' | 'RG16F' | 'RGBA16F';

export function ssgiError(message: string): Error {
    return Object.assign(new TypeError('[AIR_E_SSGI_PROTOTYPE] ' + message), { code: 'AIR_E_SSGI_PROTOTYPE' });
}

function finite(value: number, name: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
        throw ssgiError(`${name} must be finite and within [${min}, ${max}]`);
    return value;
}
function dimension(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 1 || value > 16384)
        throw ssgiError(`${name} must be a positive integer backing-pixel dimension`);
    return value;
}
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

// ---------------------------------------------------------------------------
// Normal encoding: 8-bit octahedral / 8-bit RGB vs high-precision reference.
// ---------------------------------------------------------------------------

/** Octahedral encode a unit normal to [0,1]^2 (view or world space, caller's contract). */
export function ssgiOctEncode(nx: number, ny: number, nz: number): [number, number] {
    const inv = 1 / Math.max(1e-12, Math.abs(nx) + Math.abs(ny) + Math.abs(nz));
    let x = nx * inv;
    let y = ny * inv;
    if (nz < 0) {
        const ox = x;
        x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1);
        y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1);
    }
    return [x * 0.5 + 0.5, y * 0.5 + 0.5];
}
export function ssgiOctDecode(u: number, v: number, out: Float32Array | number[], offset = 0): void {
    const x = u * 2 - 1;
    const y = v * 2 - 1;
    const z = 1 - Math.abs(x) - Math.abs(y);
    let nx = x;
    let ny = y;
    if (z < 0) {
        nx = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
        ny = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    }
    const inv = 1 / Math.max(1e-12, Math.hypot(nx, ny, z));
    out[offset] = nx * inv;
    out[offset + 1] = ny * inv;
    out[offset + 2] = z * inv;
}
const quantize8 = (value: number): number => Math.round(clamp(value, 0, 1) * 255) / 255;
/** Round to the nearest IEEE-754 binary16 value (RG16F/RGBA16F storage model). */
export function ssgiQuantizeHalf(value: number): number {
    if (!Number.isFinite(value)) return value;
    if (value === 0) return 0;
    const sign = value < 0 ? -1 : 1;
    const abs = Math.abs(value);
    if (abs >= 65520) return sign * 65504;
    const exponent = Math.floor(Math.log2(abs));
    const step = exponent < -14 ? Math.pow(2, -24) : Math.pow(2, exponent - 10);
    return sign * Math.round(abs / step) * step;
}

export interface SSGINormalError {
    readonly encoding: SSGINormalEncoding;
    readonly samples: number;
    readonly meanDegrees: number;
    readonly p95Degrees: number;
    readonly maxDegrees: number;
}

/** Deterministic Fibonacci-sphere A/B of each encoding against the exact unit normal. */
export function measureSSGINormalError(encoding: SSGINormalEncoding, samples = 8192): SSGINormalError {
    if (!['oct8', 'rgb8', 'rg16f-oct', 'rgba16f'].includes(encoding)) throw ssgiError(`unknown encoding ${encoding}`);
    if (!Number.isSafeInteger(samples) || samples < 16) throw ssgiError('samples must be an integer >= 16');
    const errors = new Float64Array(samples);
    const decoded = [0, 0, 0];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < samples; i++) {
        const y = 1 - ((i + 0.5) / samples) * 2;
        const radius = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = golden * i;
        const n = [Math.cos(theta) * radius, y, Math.sin(theta) * radius];
        if (encoding === 'oct8' || encoding === 'rg16f-oct') {
            const [u, v] = ssgiOctEncode(n[0], n[1], n[2]);
            if (encoding === 'oct8') ssgiOctDecode(quantize8(u), quantize8(v), decoded);
            else ssgiOctDecode(ssgiQuantizeHalf(u), ssgiQuantizeHalf(v), decoded);
        } else if (encoding === 'rgb8') {
            for (let c = 0; c < 3; c++) decoded[c] = quantize8(n[c] * 0.5 + 0.5) * 2 - 1;
            const inv = 1 / Math.max(1e-12, Math.hypot(decoded[0], decoded[1], decoded[2]));
            decoded[0] *= inv;
            decoded[1] *= inv;
            decoded[2] *= inv;
        } else {
            for (let c = 0; c < 3; c++) decoded[c] = ssgiQuantizeHalf(n[c]);
            const inv = 1 / Math.max(1e-12, Math.hypot(decoded[0], decoded[1], decoded[2]));
            decoded[0] *= inv;
            decoded[1] *= inv;
            decoded[2] *= inv;
        }
        const dot = clamp(n[0] * decoded[0] + n[1] * decoded[1] + n[2] * decoded[2], -1, 1);
        errors[i] = (Math.acos(dot) * 180) / Math.PI;
    }
    const sorted = Float64Array.from(errors).sort();
    let sum = 0;
    for (const error of errors) sum += error;
    return {
        encoding,
        samples,
        meanDegrees: sum / samples,
        p95Degrees: sorted[Math.min(samples - 1, Math.floor(samples * 0.95))],
        maxDegrees: sorted[samples - 1],
    };
}

// ---------------------------------------------------------------------------
// Lightweight normal/depth prepass description (no lighting, no material work).
// ---------------------------------------------------------------------------

export interface SSGIPrepassAttachment {
    readonly role: 'normal' | 'velocity';
    /** Key of gfx.Format; every value is inside the audited MRT colour whitelist. */
    readonly format: SSGIFormatName;
    readonly bytesPerPixel: number;
    readonly filter: 'nearest';
    readonly clearValue: readonly [number, number, number, number];
    readonly layout: string;
}
export interface SSGIPrepassDescriptor {
    readonly width: number;
    readonly height: number;
    readonly encoding: SSGINormalEncoding;
    readonly colorAttachments: readonly SSGIPrepassAttachment[];
    /** gfx.Format.DEPTH (sampled depth texture); DEPTH_STENCIL only if stencil is also needed. */
    readonly depthFormat: 'DEPTH';
    readonly depthBytesPerPixel: number;
    readonly totalBytesPerPixel: number;
    readonly totalBytes: number;
    readonly notes: readonly string[];
}

const NORMAL_LAYOUT: Record<SSGINormalEncoding, { format: SSGIFormatName; bytes: number; layout: string }> = {
    // RG = octahedral normal, B = roughness (8-bit), A = validity (255 geometry / 0 background).
    oct8: { format: 'RGBA8', bytes: 4, layout: 'rg=oct(normal) b=roughness a=validity' },
    rgb8: { format: 'RGBA8', bytes: 4, layout: 'rgb=normal*0.5+0.5 a=validity' },
    // Validity comes from depth < far; no spare channel exists in RG16F.
    'rg16f-oct': { format: 'RG16F', bytes: 4, layout: 'rg=oct(normal); validity from depth' },
    rgba16f: { format: 'RGBA16F', bytes: 8, layout: 'rgb=normal a=roughness; validity from depth' },
};

/**
 * Describe (and validate) the prepass an `AirMRTTarget` would allocate.
 * Dimensions are backing pixels. Velocity is opt-in: the audited TAA path
 * derives motion from depth reprojection plus rigid-object masks, so SSGI
 * does not require a velocity attachment for static/rigid scenes.
 */
export function describeSSGIPrepass(options: {
    width: number;
    height: number;
    encoding?: SSGINormalEncoding;
    velocity?: boolean;
}): SSGIPrepassDescriptor {
    if (!options || typeof options !== 'object') throw ssgiError('prepass options must be an object');
    const width = dimension(options.width, 'width');
    const height = dimension(options.height, 'height');
    const encoding = options.encoding ?? 'oct8';
    const spec = NORMAL_LAYOUT[encoding];
    if (!spec) throw ssgiError(`unknown normal encoding ${String(encoding)}`);
    if (options.velocity !== undefined && typeof options.velocity !== 'boolean')
        throw ssgiError('velocity must be boolean');
    const attachments: SSGIPrepassAttachment[] = [
        {
            role: 'normal',
            format: spec.format,
            bytesPerPixel: spec.bytes,
            filter: 'nearest',
            clearValue: encoding === 'oct8' || encoding === 'rgb8' ? [0.5, 0.5, 0, 0] : [0, 0, 0, 0],
            layout: spec.layout,
        },
    ];
    if (options.velocity)
        attachments.push({
            role: 'velocity',
            format: 'RG16F',
            bytesPerPixel: 4,
            filter: 'nearest',
            clearValue: [0, 0, 0, 0],
            layout: 'rg=screen-space velocity in UV/frame',
        });
    const depthBytesPerPixel = 4; // Logical DEPTH24 footprint; driver padding is not observable.
    const totalBytesPerPixel = attachments.reduce((sum, a) => sum + a.bytesPerPixel, depthBytesPerPixel);
    return {
        width,
        height,
        encoding,
        colorAttachments: attachments,
        depthFormat: 'DEPTH',
        depthBytesPerPixel,
        totalBytesPerPixel,
        totalBytes: totalBytesPerPixel * width * height,
        notes: [
            'Prepass writes geometry only: no material lighting, no transparent objects.',
            'RG8/R16F exist in gfx.Format but are outside the AirMRTTarget colour whitelist; oct8 therefore rides RGBA8.',
            'Normals are linear-space unit vectors in one declared space (view space recommended for SSGI).',
            'Depth convention must match the TAA depth texture (raw depth, clear 1, far plane is valid geometry).',
        ],
    };
}

// ---------------------------------------------------------------------------
// CPU G-buffer + single-bounce gather + multi-bounce fixed-point iteration.
// ---------------------------------------------------------------------------

export interface SSGIGBuffer {
    readonly width: number;
    readonly height: number;
    /** Linear albedo in [0,1], 3 floats/pixel. */
    readonly albedo: Float32Array;
    /** Linear outgoing direct+emissive radiance (pre-tonemap), 3 floats/pixel. */
    readonly direct: Float32Array;
    /** Unit normals (one declared space), 3 floats/pixel. */
    readonly normal: Float32Array;
    /** Positions in the same space as normals (camera at origin, +z forward), 3 floats/pixel. */
    readonly position: Float32Array;
    /** Eye depth; +Infinity marks background. */
    readonly depth: Float32Array;
    readonly valid: Uint8Array;
}

export function validateSSGIGBuffer(gbuffer: SSGIGBuffer): void {
    if (!gbuffer || typeof gbuffer !== 'object') throw ssgiError('gbuffer must be an object');
    const width = dimension(gbuffer.width, 'gbuffer.width');
    const height = dimension(gbuffer.height, 'gbuffer.height');
    const pixels = width * height;
    const check = (array: ArrayLike<number>, length: number, name: string): void => {
        if (!array || array.length !== length) throw ssgiError(`${name} must have length ${length}`);
    };
    check(gbuffer.albedo, pixels * 3, 'albedo');
    check(gbuffer.direct, pixels * 3, 'direct');
    check(gbuffer.normal, pixels * 3, 'normal');
    check(gbuffer.position, pixels * 3, 'position');
    check(gbuffer.depth, pixels, 'depth');
    check(gbuffer.valid, pixels, 'valid');
    for (let i = 0; i < pixels; i++) {
        if (!gbuffer.valid[i]) continue;
        for (const [array, name] of [
            [gbuffer.albedo, 'albedo'],
            [gbuffer.direct, 'direct'],
            [gbuffer.normal, 'normal'],
            [gbuffer.position, 'position'],
        ] as const)
            for (let c = 0; c < 3; c++)
                if (!Number.isFinite(array[i * 3 + c])) throw ssgiError(`${name} must be finite at valid pixel ${i}`);
        if (!Number.isFinite(gbuffer.depth[i]) || gbuffer.depth[i] <= 0)
            throw ssgiError(`depth must be finite and positive at valid pixel ${i}`);
        const length = Math.hypot(gbuffer.normal[i * 3], gbuffer.normal[i * 3 + 1], gbuffer.normal[i * 3 + 2]);
        if (length < 0.5 || length > 2) throw ssgiError(`normal must be near-unit at valid pixel ${i}`);
    }
}

export interface SSGIGatherOptions {
    /** Spiral taps per pixel, [4, 128]. Default 16. */
    samples?: number;
    /** Gather disk radius in pixels. Default 24. */
    radiusPixels?: number;
    /** Bounce strength in (0, 1); with albedo <= 1 this keeps iteration contractive. Default 0.85. */
    strength?: number;
    /** Per-channel indirect radiance cap (energy constraint). Default 4. */
    energyCap?: number;
    /** Deterministic pattern seed; vary per frame for temporal jitter. Default 0. */
    seed?: number;
}
interface ResolvedGather {
    samples: number;
    radiusPixels: number;
    strength: number;
    energyCap: number;
    seed: number;
}
function resolveGather(options: SSGIGatherOptions = {}): ResolvedGather {
    if (!options || typeof options !== 'object') throw ssgiError('gather options must be an object');
    const samples = options.samples ?? 16;
    if (!Number.isSafeInteger(samples) || samples < 4 || samples > 128)
        throw ssgiError('samples must be an integer in [4, 128]');
    const seed = options.seed ?? 0;
    if (!Number.isSafeInteger(seed)) throw ssgiError('seed must be an integer');
    return {
        samples,
        radiusPixels: finite(options.radiusPixels ?? 24, 'radiusPixels', 1, 4096),
        strength: finite(options.strength ?? 0.85, 'strength', 0.001, 0.999),
        energyCap: finite(options.energyCap ?? 4, 'energyCap', 0.001, 65504),
        seed,
    };
}

function hash01(x: number, y: number, seed: number): number {
    let h = (x * 374761393 + y * 668265263 + seed * 974634211) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * One screen-space bounce: outgoing indirect = albedo * strength * weighted
 * average of source radiance over a jittered spiral disk. Weights are the
 * receiver/emitter cosine terms over squared distance; normalising by the
 * weight sum (plus a small floor) bounds the result by the brightest source,
 * so energy cannot accumulate without limit. Samples behind the receiver
 * plane or facing away contribute zero (no visibility raycast: thin
 * occluders inside the disk can leak, a documented SSGI limitation).
 */
export function gatherSSGIOnce(
    gbuffer: SSGIGBuffer,
    source: Float32Array,
    options: SSGIGatherOptions = {},
): Float32Array {
    validateSSGIGBuffer(gbuffer);
    if (!source || source.length !== gbuffer.width * gbuffer.height * 3)
        throw ssgiError('source radiance length must match the gbuffer');
    const { samples, radiusPixels, strength, energyCap, seed } = resolveGather(options);
    const { width, height } = gbuffer;
    const out = new Float32Array(width * height * 3);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (!gbuffer.valid[i]) continue;
            const i3 = i * 3;
            const nx = gbuffer.normal[i3];
            const ny = gbuffer.normal[i3 + 1];
            const nz = gbuffer.normal[i3 + 2];
            const px = gbuffer.position[i3];
            const py = gbuffer.position[i3 + 1];
            const pz = gbuffer.position[i3 + 2];
            const rotation = hash01(x, y, seed) * Math.PI * 2;
            let weightSum = 0;
            let r = 0;
            let g = 0;
            let b = 0;
            for (let s = 0; s < samples; s++) {
                const radius = radiusPixels * Math.sqrt((s + 0.5) / samples);
                const angle = rotation + golden * s;
                const sx = Math.round(x + Math.cos(angle) * radius);
                const sy = Math.round(y + Math.sin(angle) * radius);
                if (sx < 0 || sy < 0 || sx >= width || sy >= height || (sx === x && sy === y)) continue;
                const j = sy * width + sx;
                if (!gbuffer.valid[j]) continue;
                const j3 = j * 3;
                const dx = gbuffer.position[j3] - px;
                const dy = gbuffer.position[j3 + 1] - py;
                const dz = gbuffer.position[j3 + 2] - pz;
                const distance2 = dx * dx + dy * dy + dz * dz;
                if (!(distance2 > 1e-8) || !Number.isFinite(distance2)) continue;
                const invDistance = 1 / Math.sqrt(distance2);
                const receiverCos = (nx * dx + ny * dy + nz * dz) * invDistance;
                if (receiverCos <= 0) continue;
                const emitterCos =
                    -(gbuffer.normal[j3] * dx + gbuffer.normal[j3 + 1] * dy + gbuffer.normal[j3 + 2] * dz) *
                    invDistance;
                if (emitterCos <= 0) continue;
                const weight = (receiverCos * emitterCos) / (1 + distance2);
                const sr = source[j3];
                const sg = source[j3 + 1];
                const sb = source[j3 + 2];
                if (!Number.isFinite(sr + sg + sb)) continue;
                weightSum += weight;
                r += weight * Math.max(0, sr);
                g += weight * Math.max(0, sg);
                b += weight * Math.max(0, sb);
            }
            if (weightSum <= 0) continue;
            // Floor term: sparse/weak neighbourhoods fade to zero instead of
            // amplifying a single bright tap to full strength.
            const scale = strength / (weightSum + 0.02);
            out[i3] = clamp(gbuffer.albedo[i3], 0, 1) * Math.min(energyCap, r * scale);
            out[i3 + 1] = clamp(gbuffer.albedo[i3 + 1], 0, 1) * Math.min(energyCap, g * scale);
            out[i3 + 2] = clamp(gbuffer.albedo[i3 + 2], 0, 1) * Math.min(energyCap, b * scale);
        }
    }
    return out;
}

export interface SSGIBounceResult {
    readonly indirect: Float32Array;
    /** Mean absolute indirect change per iteration; must shrink (contraction). */
    readonly residuals: readonly number[];
}

/**
 * Multi-bounce fixed point: total_{k+1} = direct + gather(total_k), starting
 * from total_0 = direct (so iteration 1 is exactly the single bounce).
 * strength < 1 and albedo <= 1 make gather a contraction, hence residuals
 * decay geometrically and the result is bounded by energyCap.
 */
export function iterateSSGIBounces(
    gbuffer: SSGIGBuffer,
    bounces: number,
    options: SSGIGatherOptions = {},
): SSGIBounceResult {
    if (!Number.isSafeInteger(bounces) || bounces < 1 || bounces > 16)
        throw ssgiError('bounces must be an integer in [1, 16]');
    validateSSGIGBuffer(gbuffer);
    let total = Float32Array.from(gbuffer.direct);
    let indirect: Float32Array = new Float32Array(total.length);
    const residuals: number[] = [];
    for (let bounce = 0; bounce < bounces; bounce++) {
        const next = gatherSSGIOnce(gbuffer, total, options);
        let change = 0;
        for (let i = 0; i < next.length; i++) change += Math.abs(next[i] - indirect[i]);
        residuals.push(change / next.length);
        indirect = next;
        total = Float32Array.from(gbuffer.direct);
        for (let i = 0; i < total.length; i++) total[i] += indirect[i];
    }
    return { indirect, residuals };
}

// ---------------------------------------------------------------------------
// Temporal accumulation with reprojection + validity mask (TAA-style rules).
// ---------------------------------------------------------------------------

export interface SSGIOptions extends SSGIGatherOptions {
    mode?: SSGIMode;
    /** Iterations for mode 'multi'. Default 3. */
    bounces?: number;
    /** History length cap; alpha floor is 1/maxHistoryFrames. Default 32. */
    maxHistoryFrames?: number;
    /** Normal agreement threshold dot(n, nPrev). Default 0.5. */
    normalThreshold?: number;
}
export interface SSGIFrameOptions {
    /** Camera cut / scene switch: drop all history this frame. */
    cut?: boolean;
    /**
     * Screen-space camera motion in pixels since the previous frame
     * (CPU stand-in for depth reprojection with the previous view-projection;
     * history is sampled at pixel - shift - velocity).
     */
    cameraShiftPixels?: readonly [number, number];
    /** Per-pixel velocity in pixels/frame, 2 floats/pixel (velocity attachment model). */
    velocity?: Float32Array;
    /** Jitter seed override; defaults to the frame index. */
    seed?: number;
}
export interface SSGIFrameResult {
    readonly indirect: Float32Array;
    /** direct + indirect, linear, pre-tonemap. */
    readonly composite: Float32Array;
    /** 1 where history was accepted for this pixel, else 0. */
    readonly validityMask: Uint8Array;
    readonly historyUsedFraction: number;
    readonly meanIndirectLuminance: number;
    readonly meanCompositeLuminance: number;
    readonly frameIndex: number;
    readonly residuals: readonly number[];
}

const luminance = (array: Float32Array, pixels: number): number => {
    let sum = 0;
    for (let i = 0; i < pixels; i++)
        sum += 0.2126 * array[i * 3] + 0.7152 * array[i * 3 + 1] + 0.0722 * array[i * 3 + 2];
    return pixels ? sum / pixels : 0;
};

export class SSGIPrototype {
    private mode: SSGIMode;
    private readonly bounces: number;
    private readonly maxHistoryFrames: number;
    private readonly normalThreshold: number;
    private readonly gather: SSGIGatherOptions;
    private history: Float32Array | null = null;
    private historyDepth: Float32Array | null = null;
    private historyNormal: Float32Array | null = null;
    private historyValid: Uint8Array | null = null;
    private width = 0;
    private height = 0;
    private age = 0;
    private frameIndex = 0;

    constructor(options: SSGIOptions = {}) {
        if (!options || typeof options !== 'object') throw ssgiError('options must be an object');
        this.mode = options.mode ?? 'single';
        if (!['off', 'single', 'multi'].includes(this.mode)) throw ssgiError(`unknown mode ${String(this.mode)}`);
        this.bounces = options.bounces ?? 3;
        if (!Number.isSafeInteger(this.bounces) || this.bounces < 1 || this.bounces > 16)
            throw ssgiError('bounces must be an integer in [1, 16]');
        this.maxHistoryFrames = options.maxHistoryFrames ?? 32;
        if (!Number.isSafeInteger(this.maxHistoryFrames) || this.maxHistoryFrames < 1)
            throw ssgiError('maxHistoryFrames must be a positive integer');
        this.normalThreshold = finite(options.normalThreshold ?? 0.5, 'normalThreshold', -1, 1);
        resolveGather(options); // Validate eagerly; frame() re-resolves with its seed.
        this.gather = {
            samples: options.samples,
            radiusPixels: options.radiusPixels,
            strength: options.strength,
            energyCap: options.energyCap,
        };
    }

    get currentMode(): SSGIMode {
        return this.mode;
    }
    /** Switching mode drops history: off/single/multi estimates are not interchangeable. */
    setMode(mode: SSGIMode): void {
        if (!['off', 'single', 'multi'].includes(mode)) throw ssgiError(`unknown mode ${String(mode)}`);
        if (mode !== this.mode) {
            this.mode = mode;
            this.reset();
        }
    }
    reset(): void {
        this.history = null;
        this.historyDepth = null;
        this.historyNormal = null;
        this.historyValid = null;
        this.age = 0;
    }

    frame(gbuffer: SSGIGBuffer, options: SSGIFrameOptions = {}): SSGIFrameResult {
        validateSSGIGBuffer(gbuffer);
        const { width, height } = gbuffer;
        const pixels = width * height;
        const shift = options.cameraShiftPixels ?? [0, 0];
        if (!Number.isFinite(shift[0]) || !Number.isFinite(shift[1]))
            throw ssgiError('cameraShiftPixels must be finite');
        if (options.velocity && options.velocity.length !== pixels * 2)
            throw ssgiError('velocity must have 2 floats per pixel');
        const frameIndex = this.frameIndex++;
        if (this.mode === 'off') {
            this.reset();
            const indirect = new Float32Array(pixels * 3);
            return {
                indirect,
                composite: Float32Array.from(gbuffer.direct),
                validityMask: new Uint8Array(pixels),
                historyUsedFraction: 0,
                meanIndirectLuminance: 0,
                meanCompositeLuminance: luminance(gbuffer.direct, pixels),
                frameIndex,
                residuals: [],
            };
        }
        // Resize / cut / first frame: no history may leak across.
        if (options.cut || width !== this.width || height !== this.height) this.reset();
        this.width = width;
        this.height = height;
        const seed = options.seed ?? frameIndex;
        const estimate =
            this.mode === 'single'
                ? { indirect: gatherSSGIOnce(gbuffer, gbuffer.direct, { ...this.gather, seed }), residuals: [] }
                : iterateSSGIBounces(gbuffer, this.bounces, { ...this.gather, seed });
        const indirect = new Float32Array(pixels * 3);
        const validityMask = new Uint8Array(pixels);
        const alpha = 1 / Math.min(this.age + 1, this.maxHistoryFrames);
        let accepted = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = y * width + x;
                const i3 = i * 3;
                let useHistory = false;
                let hx = 0;
                let hy = 0;
                if (this.history && gbuffer.valid[i]) {
                    const vx = options.velocity ? options.velocity[i * 2] : 0;
                    const vy = options.velocity ? options.velocity[i * 2 + 1] : 0;
                    hx = Math.round(x - shift[0] - vx);
                    hy = Math.round(y - shift[1] - vy);
                    if (hx >= 0 && hy >= 0 && hx < width && hy < height) {
                        const h = hy * width + hx;
                        const depthTolerance = Math.max(0.01, gbuffer.depth[i] * 0.015); // TAA depth-clamp rule.
                        const normalDot =
                            gbuffer.normal[i3] * this.historyNormal![h * 3] +
                            gbuffer.normal[i3 + 1] * this.historyNormal![h * 3 + 1] +
                            gbuffer.normal[i3 + 2] * this.historyNormal![h * 3 + 2];
                        useHistory =
                            this.historyValid![h] === 1 &&
                            Number.isFinite(this.historyDepth![h]) &&
                            Math.abs(gbuffer.depth[i] - this.historyDepth![h]) <= depthTolerance &&
                            normalDot >= this.normalThreshold;
                    }
                }
                if (useHistory) {
                    const h3 = (hy * width + hx) * 3;
                    validityMask[i] = 1;
                    accepted++;
                    for (let c = 0; c < 3; c++)
                        indirect[i3 + c] = this.history![h3 + c] * (1 - alpha) + estimate.indirect[i3 + c] * alpha;
                } else {
                    for (let c = 0; c < 3; c++) indirect[i3 + c] = estimate.indirect[i3 + c];
                }
                for (let c = 0; c < 3; c++)
                    if (!Number.isFinite(indirect[i3 + c])) indirect[i3 + c] = 0;
            }
        }
        this.history = Float32Array.from(indirect);
        this.historyDepth = Float32Array.from(gbuffer.depth);
        this.historyNormal = Float32Array.from(gbuffer.normal);
        this.historyValid = Uint8Array.from(gbuffer.valid);
        this.age++;
        const composite = Float32Array.from(gbuffer.direct);
        for (let i = 0; i < composite.length; i++) composite[i] += indirect[i];
        return {
            indirect,
            composite,
            validityMask,
            historyUsedFraction: pixels ? accepted / pixels : 0,
            meanIndirectLuminance: luminance(indirect, pixels),
            meanCompositeLuminance: luminance(composite, pixels),
            frameIndex,
            residuals: estimate.residuals,
        };
    }
}

// ---------------------------------------------------------------------------
// Synthetic indoor scene: coloured walls + ball pool (procedural G-buffer).
// ---------------------------------------------------------------------------

export interface SSGISceneOptions {
    /** Dark occluder box in the centre (disocclusion tests remove it). */
    occluder?: boolean;
}

const BALLS: readonly { x: number; y: number; r: number; albedo: readonly [number, number, number] }[] = [
    { x: -0.42, y: -0.48, r: 0.2, albedo: [0.85, 0.25, 0.2] },
    { x: -0.12, y: -0.55, r: 0.24, albedo: [0.9, 0.75, 0.25] },
    { x: 0.22, y: -0.5, r: 0.21, albedo: [0.25, 0.55, 0.9] },
    { x: 0.48, y: -0.58, r: 0.17, albedo: [0.3, 0.85, 0.4] },
    { x: -0.28, y: -0.18, r: 0.14, albedo: [0.85, 0.85, 0.88] },
    { x: 0.08, y: -0.22, r: 0.15, albedo: [0.8, 0.4, 0.85] },
    { x: 0.38, y: -0.16, r: 0.12, albedo: [0.9, 0.55, 0.2] },
];

/**
 * Procedural room in view space (camera at origin, +z forward): red left
 * wall, green right wall, warm floor, emissive ceiling strip, neutral back
 * wall and a pool of coloured spheres. Direct radiance is a single point
 * light plus the emissive strip; all values linear, pre-tonemap.
 */
export function createSSGIIndoorScene(width = 64, height = 48, options: SSGISceneOptions = {}): SSGIGBuffer {
    dimension(width, 'width');
    dimension(height, 'height');
    const pixels = width * height;
    const albedo = new Float32Array(pixels * 3);
    const direct = new Float32Array(pixels * 3);
    const normal = new Float32Array(pixels * 3);
    const position = new Float32Array(pixels * 3);
    const depth = new Float32Array(pixels);
    const valid = new Uint8Array(pixels).fill(1);
    const light: [number, number, number] = [0, 1.7, 2.2];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            const i3 = i * 3;
            const nx = width > 1 ? (x / (width - 1)) * 2 - 1 : 0;
            const ny = height > 1 ? 1 - (y / (height - 1)) * 2 : 0;
            let alb: [number, number, number] = [0.78, 0.78, 0.8]; // Back wall.
            let n: [number, number, number] = [0, 0, -1];
            let p: [number, number, number] = [nx * 3, ny * 2.2, 6];
            let emissive: [number, number, number] = [0, 0, 0];
            if (ny > 0.72) {
                const t = (ny - 0.72) / 0.28;
                alb = [0.85, 0.85, 0.85];
                n = [0, -0.85, -0.53];
                p = [nx * 3, 1.9, 6 - t * 3.5];
                if (Math.abs(nx) < 0.35 && ny > 0.85) emissive = [2.6, 2.45, 2.1];
            } else if (ny < -0.62) {
                const t = (-0.62 - ny) / 0.38;
                alb = [0.72, 0.58, 0.42];
                n = [0, 0.85, -0.53];
                p = [nx * 3, -1.7, 6 - t * 3.5];
            } else if (nx < -0.55) {
                const t = (-0.55 - nx) / 0.45;
                alb = [0.82, 0.12, 0.1];
                n = [0.85, 0, -0.53];
                p = [-3, ny * 2.2, 6 - t * 4];
            } else if (nx > 0.55) {
                const t = (nx - 0.55) / 0.45;
                alb = [0.12, 0.72, 0.22];
                n = [-0.85, 0, -0.53];
                p = [3, ny * 2.2, 6 - t * 4];
            }
            for (const ball of BALLS) {
                const dx = (nx - ball.x) / ball.r;
                const dy = ((ny - ball.y) * height) / width / ball.r;
                const d2 = dx * dx + dy * dy;
                if (d2 < 1) {
                    const dz = Math.sqrt(1 - d2);
                    alb = [ball.albedo[0], ball.albedo[1], ball.albedo[2]];
                    n = [dx * 0.8, dy * 0.8, -dz];
                    p = [ball.x * 3 + dx * ball.r * 1.6, ball.y * 2.2 + dy * ball.r * 1.6, 4.4 - dz * 0.55];
                    emissive = [0, 0, 0];
                }
            }
            if (options.occluder && Math.abs(nx) < 0.3 && Math.abs(ny) < 0.35) {
                alb = [0.06, 0.06, 0.07];
                n = [0, 0, -1];
                p = [nx * 2, ny * 1.6, 3];
                emissive = [0, 0, 0];
            }
            const nLength = Math.hypot(n[0], n[1], n[2]) || 1;
            n = [n[0] / nLength, n[1] / nLength, n[2] / nLength];
            const lx = light[0] - p[0];
            const ly = light[1] - p[1];
            const lz = light[2] - p[2];
            const lightDistance2 = lx * lx + ly * ly + lz * lz;
            const diffuse =
                0.22 + (1.35 * Math.max(0, (n[0] * lx + n[1] * ly + n[2] * lz) / Math.sqrt(lightDistance2))) /
                    (1 + 0.06 * lightDistance2);
            for (let c = 0; c < 3; c++) {
                albedo[i3 + c] = alb[c];
                normal[i3 + c] = n[c];
                position[i3 + c] = p[c];
                direct[i3 + c] = alb[c] * diffuse + emissive[c];
            }
            depth[i] = p[2];
        }
    }
    return { width, height, albedo, direct, normal, position, depth, valid };
}

// ---------------------------------------------------------------------------
// GLSL fragments for a future GPU integration. NOT wired into
// the default pipeline or the Cocos effect system; uniform/sampler names are
// placeholders the integrator must bind through AirMRTTarget/screen-pass.
// ---------------------------------------------------------------------------

// GLSL sign(0.0) is zero; the fold must choose the positive side at zero,
// like the TypeScript reference, or -Z collapses onto the +Z encoding.
export const SSGI_PREPASS_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// Prepass: geometry only, no lighting. Depth comes from the depth attachment.
layout(location = 0) out vec4 fragNormal; // rg=oct(normal) b=roughness a=validity
in vec3 v_viewNormal;
in float v_roughness;
vec2 octSignNotZero(vec2 v) {
    return vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
}
vec2 octEncode(vec3 n) {
    n /= (abs(n.x) + abs(n.y) + abs(n.z));
    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * octSignNotZero(n.xy);
    return n.xy * 0.5 + 0.5;
}
void main() {
    fragNormal = vec4(octEncode(normalize(v_viewNormal)), clamp(v_roughness, 0.0, 1.0), 1.0);
}
`;

export const SSGI_GATHER_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// Single-bounce gather + history blend. Multi-bounce feeds direct+indirect
// back as u_sourceRadiance and iterates; energy is bounded by u_energyCap.
uniform sampler2D u_sourceRadiance; // linear HDR, pre-tonemap
uniform sampler2D u_normal;         // prepass RGBA8, a=validity
uniform sampler2D u_depth;          // raw depth, clear 1
uniform sampler2D u_history;        // previous indirect (own buffer, not TAA/SSR)
uniform sampler2D u_historyValidity; // current-pixel mask: normalized R=0 or 1
uniform bool u_useHistoryValidity;   // enabled only when an aligned mask is bound
uniform sampler2D u_albedo;
uniform vec2 u_texel;
uniform vec2 u_cameraShiftUv;       // from previous view-projection reprojection
uniform float u_radiusPixels;
uniform float u_strength;           // (0,1): contraction with albedo <= 1
uniform float u_energyCap;
uniform float u_historyAlpha;       // weight of the current estimate; 1 for a full reset
uniform mat4 u_invProjection;       // depth -> view position
in vec2 v_uv;
layout(location = 0) out vec4 fragIndirect;
vec3 octDecode(vec2 f) {
    vec2 e = f * 2.0 - 1.0;
    vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * sign(n.xy);
    return normalize(n);
}
// Packed octahedral coordinates and the validity bit are not filterable.
vec4 samplePackedNormal(vec2 uv) {
    ivec2 size = textureSize(u_normal, 0);
    ivec2 pixel = clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1);
    return texelFetch(u_normal, pixel, 0);
}
vec3 viewPosition(vec2 uv) {
    float depth = texture(u_depth, uv).r;
    vec4 view = u_invProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return view.xyz / view.w;
}
void main() {
    vec4 packed = samplePackedNormal(v_uv);
    if (packed.a < 0.5) { fragIndirect = vec4(0.0); return; }
    vec3 n = octDecode(packed.rg);
    vec3 p = viewPosition(v_uv);
    vec3 sum = vec3(0.0);
    float weightSum = 0.0;
    const int SAMPLES = 16;
    float rotation = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
    for (int s = 0; s < SAMPLES; s++) {
        float radius = u_radiusPixels * sqrt((float(s) + 0.5) / float(SAMPLES));
        float angle = rotation + float(s) * 2.3999632; // golden angle
        vec2 sampleUv = v_uv + vec2(cos(angle), sin(angle)) * radius * u_texel;
        if (any(lessThan(sampleUv, vec2(0.0))) || any(greaterThan(sampleUv, vec2(1.0)))) continue;
        vec4 samplePacked = samplePackedNormal(sampleUv);
        if (samplePacked.a < 0.5) continue;
        vec3 delta = viewPosition(sampleUv) - p;
        float distance2 = dot(delta, delta);
        if (!(distance2 > 1e-8)) continue;
        float invDistance = inversesqrt(distance2);
        float receiverCos = dot(n, delta) * invDistance;
        float emitterCos = -dot(octDecode(samplePacked.rg), delta) * invDistance;
        if (receiverCos <= 0.0 || emitterCos <= 0.0) continue;
        float weight = receiverCos * emitterCos / (1.0 + distance2);
        sum += weight * max(texture(u_sourceRadiance, sampleUv).rgb, vec3(0.0));
        weightSum += weight;
    }
    vec3 indirect = texture(u_albedo, v_uv).rgb *
        min(vec3(u_energyCap), sum * (u_strength / (weightSum + 0.02)));
    // Depth/normal validity is resolved by the caller for the *current* pixel.
    // Only history radiance is sampled at the reprojected coordinates.
    vec2 historyUv = v_uv - u_cameraShiftUv;
    bool acceptHistory = u_historyAlpha < 1.0 &&
        all(greaterThanEqual(historyUv, vec2(0.0))) && all(lessThan(historyUv, vec2(1.0)));
    if (acceptHistory && u_useHistoryValidity) {
        ivec2 maskSize = textureSize(u_historyValidity, 0);
        acceptHistory = all(greaterThan(maskSize, ivec2(0))) && all(equal(maskSize, textureSize(u_normal, 0)));
        if (acceptHistory) {
            ivec2 pixel = ivec2(v_uv * vec2(maskSize));
            acceptHistory = texelFetch(u_historyValidity, pixel, 0).r >= 0.5;
        }
    }
    if (acceptHistory) {
        vec3 history = texture(u_history, historyUv).rgb;
        indirect = mix(history, indirect, max(u_historyAlpha, 0.0));
    }
    fragIndirect = vec4(indirect, 1.0);
}
`;
