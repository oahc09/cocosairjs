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
/** Gaussian convolution is applied to linear premultiplied RGBA, never to encoded display RGB. */
export interface AirGaussianKernelOptions {
    sigma: number;
    /** Truncation radius in samples (1..32). */
    radius: number;
    /** Spacing in source texels; only unit spacing can pair adjacent source texels. */
    step?: number;
    mode?: 'reference' | 'paired';
    /** Must describe the real source sampler, not a requested but unsupported filter. */
    filter?: 'linear' | 'nearest';
    boundary?: 'clamp' | 'zero';
}
export interface AirGaussianTap {
    readonly offset: number;
    readonly weight: number;
}
export interface AirGaussianKernel {
    readonly taps: readonly AirGaussianTap[];
    readonly referenceTaps: number;
    readonly paired: boolean;
    /** Conservative support including one texel for linear reconstruction. */
    readonly support: number;
    readonly boundary: 'clamp' | 'zero';
}
export interface AirGlowWorldBounds {
    readonly center: Readonly<{ x: number; y: number; z: number }>;
    readonly halfExtents: Readonly<{ x: number; y: number; z: number }>;
    /** False for transparent/composite emitters; these force a full pass. */
    readonly opaque: boolean;
}
export interface AirGaussianGlowOptions {
    sigma: number;
    radius: number;
    step?: number;
    mode?: 'reference' | 'paired';
    /**
     * Optional complete set of conservative world-space bounds of ALL threshold-contributing
     * radiance in the capture, refreshed after the source camera renders. Return null if unknown,
     * including emissive background, transparent/composite materials, or missing bounds.
     * The caller owns this declaration; omitted bounds always use the exact full-screen path.
     */
    bounds?: () => readonly AirGlowWorldBounds[] | null;
}
export interface AirGlowRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}
export interface AirGlowCoverage {
    readonly prefilter: AirGlowRect;
    readonly horizontal: AirGlowRect;
    readonly vertical: AirGlowRect;
    readonly local: boolean;
    readonly reason: 'sparse' | 'dense' | 'unknown' | 'clipped' | 'transparent' | 'viewport';
}
export interface AirGlowProjection {
    readonly m00: number;
    readonly m01: number;
    readonly m02: number;
    readonly m03: number;
    readonly m04: number;
    readonly m05: number;
    readonly m06: number;
    readonly m07: number;
    readonly m08: number;
    readonly m09: number;
    readonly m10: number;
    readonly m11: number;
    readonly m12: number;
    readonly m13: number;
    readonly m14: number;
    readonly m15: number;
}
function failure(message: string): never {
    throw Object.assign(new TypeError('[AIR_E_GAUSSIAN_GLOW] ' + message), { code: 'AIR_E_GAUSSIAN_GLOW' });
}
export function createAirGaussianKernel(options: AirGaussianKernelOptions): AirGaussianKernel {
    const { sigma, radius, step = 1, mode = 'paired', filter = 'linear', boundary = 'clamp' } = options;
    if (
        !Number.isFinite(sigma) ||
        sigma <= 0 ||
        sigma > 32 ||
        !Number.isInteger(radius) ||
        radius < 1 ||
        radius > 32 ||
        !Number.isFinite(step) ||
        step <= 0 ||
        step > 4 ||
        !['reference', 'paired'].includes(mode) ||
        !['linear', 'nearest'].includes(filter) ||
        !['clamp', 'zero'].includes(boundary)
    )
        failure('invalid bounded Gaussian kernel');
    const exact = Array.from({ length: radius * 2 + 1 }, (_, i) => ({
        offset: (i - radius) * step,
        weight: Math.exp(-0.5 * ((i - radius) / sigma) ** 2),
    }));
    const sum = exact.reduce((n, tap) => n + tap.weight, 0);
    exact.forEach((tap) => {
        tap.weight /= sum;
    });
    const paired =
        mode === 'paired' &&
        filter === 'linear' &&
        step === 1 &&
        boundary === 'clamp' &&
        exact.every((tap) => tap.weight > 0);
    const taps: AirGaussianTap[] = [];
    if (paired) {
        for (let i = 0; i < exact.length; i += 2) {
            const a = exact[i],
                b = exact[i + 1];
            if (!b) {
                taps.push(a);
                break;
            }
            const weight = a.weight + b.weight;
            taps.push({ offset: (a.offset * a.weight + b.offset * b.weight) / weight, weight });
        }
    } else taps.push(...exact);
    return Object.freeze({
        taps: Object.freeze(taps.map((tap) => Object.freeze(tap))),
        referenceTaps: exact.length,
        paired,
        support: Math.ceil(radius * step) + (filter === 'linear' ? 1 : 0),
        boundary,
    });
}
/** Static GLSL kernel used by the existing native screen-effect/material path. The source is
 * premultiplied RGBA and remains premultiplied. A non-unit or nonfilterable reference never pairs. */
export function airGaussianFragment(kernel: AirGaussianKernel): string {
    const number = (n: number) => n.toExponential(12);
    const lookup =
        kernel.boundary === 'zero'
            ? 'vec4 fetchTap(vec2 uv){return any(lessThan(uv,params.xy*0.5))||any(greaterThan(uv,vec2(1.0)-params.xy*0.5))?vec4(0.0):texture(sourceTexture,uv);}'
            : 'vec4 fetchTap(vec2 uv){return texture(sourceTexture,uv);}';
    return [
        lookup,
        'void main(){vec2 d=params.xy*params.zw;vec4 sum=vec4(0.0);',
        ...kernel.taps.map((tap) => 'sum+=fetchTap(v_uv+d*' + number(tap.offset) + ')*' + number(tap.weight) + ';'),
        'cc_FragColor=sum;}',
    ].join(String.fromCharCode(10));
}
/** Project complete, opaque bounds using the actual WebGL2 clip transform. Near/far intersections,
 * non-finite geometry and partial viewports do not guess at the hidden extent. */
export function planAirGlowCoverage(
    width: number,
    height: number,
    support: number,
    projection: AirGlowProjection,
    bounds: readonly AirGlowWorldBounds[] | null,
    fullViewport = true,
): AirGlowCoverage {
    if (
        !Number.isSafeInteger(width) ||
        width < 1 ||
        !Number.isSafeInteger(height) ||
        height < 1 ||
        !Number.isSafeInteger(support) ||
        support < 0
    )
        failure('invalid target dimensions or support');
    const full = { x: 0, y: 0, width, height };
    const fallback = (reason: AirGlowCoverage['reason']): AirGlowCoverage => ({
        prefilter: full,
        horizontal: full,
        vertical: full,
        local: false,
        reason,
    });
    if (!fullViewport) return fallback('viewport');
    if (!bounds || !Array.isArray(bounds)) return fallback('unknown');
    let left = Infinity,
        right = -Infinity,
        bottom = Infinity,
        top = -Infinity;
    for (const bound of bounds) {
        if (!bound || !bound.center || !bound.halfExtents) return fallback('unknown');
        if (!bound.opaque) return fallback('transparent');
        const { center: c, halfExtents: h } = bound;
        if (![c.x, c.y, c.z, h.x, h.y, h.z].every(Number.isFinite) || Math.min(h.x, h.y, h.z) < 0)
            return fallback('unknown');
        const m = projection;
        let l = Infinity,
            b = Infinity,
            r = -Infinity,
            t = -Infinity;
        for (let i = 0; i < 8; ++i) {
            const x = c.x + (i & 1 ? h.x : -h.x),
                y = c.y + (i & 2 ? h.y : -h.y),
                z = c.z + (i & 4 ? h.z : -h.z);
            const w = m.m03 * x + m.m07 * y + m.m11 * z + m.m15,
                depth = m.m02 * x + m.m06 * y + m.m10 * z + m.m14;
            if (!(w > 1e-7 && depth >= -w && depth <= w)) return fallback('clipped');
            const u = (((m.m00 * x + m.m04 * y + m.m08 * z + m.m12) / w) * 0.5 + 0.5) * width;
            const v = (((m.m01 * x + m.m05 * y + m.m09 * z + m.m13) / w) * 0.5 + 0.5) * height;
            if (!Number.isFinite(u) || !Number.isFinite(v)) return fallback('unknown');
            l = Math.min(l, u);
            r = Math.max(r, u);
            b = Math.min(b, v);
            t = Math.max(t, v);
        }
        if (r < 0 || l > width || t < 0 || b > height) continue;
        left = Math.min(left, l);
        right = Math.max(right, r);
        bottom = Math.min(bottom, b);
        top = Math.max(top, t);
    }
    const empty = { x: 0, y: 0, width: 0, height: 0 };
    if (left === Infinity)
        return { prefilter: empty, horizontal: empty, vertical: empty, local: true, reason: 'sparse' };
    // One texel of projection/raster conservatism before expanding by the actual separable kernel.
    const make = (dx: number, dy: number): AirGlowRect => {
        const x = Math.max(0, Math.floor(left) - 1 - dx),
            y = Math.max(0, Math.floor(bottom) - 1 - dy);
        const x1 = Math.min(width, Math.ceil(right) + 1 + dx),
            y1 = Math.min(height, Math.ceil(top) + 1 + dy);
        return { x, y, width: Math.max(0, x1 - x), height: Math.max(0, y1 - y) };
    };
    const vertical = make(support, support);
    if (vertical.width * vertical.height >= width * height * 0.6) return fallback('dense');
    return { prefilter: make(0, 0), horizontal: make(support, 0), vertical, local: true, reason: 'sparse' };
}
