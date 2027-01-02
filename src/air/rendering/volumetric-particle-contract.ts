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
/** Volume atlas storage and normalized local-particle contract. No global voxel allocation. */
export const AIR_VOLUME_QUANTA = 65536;
export const AIR_VOLUME_MAX_PARTICLES = 50000;
export type AirVolumeProfile = 'smoke' | 'fire' | 'fog';
export type AirVolumeColorFormat = 'rgba8unorm' | 'rgba16float' | 'bgra8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm-srgb';
export interface AirVolumeAtlasLayout {
    readonly size: number;
    readonly slices: number;
    readonly columns: number;
    readonly rows: number;
    readonly width: number;
    readonly height: number;
    readonly voxels: number;
    readonly accumulatorBytes: number;
    readonly atlasBytes: number;
}
export interface AirVolumeBounds {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
}
export function volumeError(code: string, message: string): never {
    throw Object.assign(new Error('[' + code + '] ' + message), { code });
}
export function volumeNumber(n: number, lo: number, hi: number, name: string, integer = false): number {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi || (integer && !Number.isInteger(n)))
        volumeError(
            'AIR_E_VOLUME_OPTION',
            name + ' must be ' + (integer ? 'an integer ' : '') + 'in [' + lo + ',' + hi + ']',
        );
    return n;
}
export function makeAirVolumeAtlasLayout(size: number, slices: number): AirVolumeAtlasLayout {
    volumeNumber(size, 8, 64, 'sliceSize', true);
    volumeNumber(slices, 4, 48, 'slices', true);
    const columns = Math.ceil(Math.sqrt(slices)),
        rows = Math.ceil(slices / columns);
    const voxels = size * size * slices;
    return Object.freeze({
        size,
        slices,
        columns,
        rows,
        width: columns * size,
        height: rows * size,
        voxels,
        accumulatorBytes: voxels * 8,
        atlasBytes: columns * rows * size * size * 8,
    });
}
export function validateAirVolumeBounds(bounds: AirVolumeBounds): AirVolumeBounds {
    if (
        !bounds ||
        !Array.isArray(bounds.min) ||
        !Array.isArray(bounds.max) ||
        bounds.min.length !== 3 ||
        bounds.max.length !== 3
    )
        volumeError('AIR_E_VOLUME_BOUNDS', 'provide min and max world XYZ');
    for (let i = 0; i < 3; i++) {
        const a = bounds.min[i],
            b = bounds.max[i];
        if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 1e6 || Math.abs(b) > 1e6 || b - a < 0.001)
            volumeError(
                'AIR_E_VOLUME_BOUNDS',
                'bounds must be finite, ordered and at least 0.001 world units per axis',
            );
    }
    return bounds;
}
/** Analytical constant-density Beer-Lambert reference, independent of GPU discretization. */
export function airVolumeTransmittance(extinction: number, pathLength: number): number {
    if (!Number.isFinite(extinction) || extinction < 0 || !Number.isFinite(pathLength) || pathLength < 0)
        volumeError('AIR_E_VOLUME_OPTION', 'density and path length must be finite and nonnegative');
    return Math.exp(-extinction * pathLength);
}
/** Independent CPU slab intersection for the declared world AABB, incl. inside/parallel/depth. */
export function airVolumeRayInterval(
    origin: readonly number[],
    direction: readonly number[],
    bounds: AirVolumeBounds,
    depthDistance = Infinity,
): readonly [number, number] | null {
    validateAirVolumeBounds(bounds);
    if (
        origin.length !== 3 ||
        direction.length !== 3 ||
        ![...origin, ...direction].every(Number.isFinite) ||
        Math.abs(Math.hypot(...direction) - 1) > 1e-6
    )
        volumeError('AIR_E_VOLUME_RAY', 'origin must be finite and direction a unit vector');
    if (!(depthDistance >= 0)) volumeError('AIR_E_VOLUME_RAY', 'depth distance must be nonnegative');
    let enter = 0,
        exit = depthDistance;
    for (let j = 0; j < 3; j++) {
        if (direction[j] === 0) {
            if (origin[j] < bounds.min[j] || origin[j] > bounds.max[j]) return null;
        } else {
            const a = (bounds.min[j] - origin[j]) / direction[j],
                b = (bounds.max[j] - origin[j]) / direction[j];
            enter = Math.max(enter, Math.min(a, b));
            exit = Math.min(exit, Math.max(a, b));
        }
    }
    return exit > enter ? [enter, exit] : null;
}
