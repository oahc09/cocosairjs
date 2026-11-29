/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to
 do so, subject to the following conditions:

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
import { ImageAsset } from '../../cocos/asset/assets/image-asset';
import { MipmapMode, TextureCube } from '../../cocos/asset/assets/texture-cube';
import { PixelFormat, TextureFilter } from '../../cocos/asset/assets/asset-enum';
import { validateAirPrefilteredEnvironment } from './color-contract';
import type { AirPrefilteredEnvironmentContract } from './color-contract';

export interface AirEnvironmentPrefilterInput {
    readonly width: number;
    readonly height: number;
    /** Row-major, top row at +Y; equirectangular linear RGB with no alpha. */
    readonly radiance: Float32Array;
}
export interface AirEnvironmentPrefilterOptions {
    readonly source: string;
    /** Power-of-two cube face size between 4 and 128. */
    readonly faceSize?: number;
    /** Deterministic GGX sample count per filtered texel, 16 through 128. */
    readonly samples?: number;
    readonly signal?: AbortSignal;
}
const faceNames = ['right', 'left', 'top', 'bottom', 'front', 'back'] as const;
type Face = (typeof faceNames)[number];
type BytesByFace = Record<Face, Uint8Array>;
export interface AirEnvironmentPrefilterData {
    readonly faceSize: number;
    readonly faces: readonly Readonly<BytesByFace>[];
    readonly contract: AirPrefilteredEnvironmentContract;
}
function fail(message: string): never {
    throw Object.assign(new Error(`[AIR_E_ENV_PREFILTER] ${message}`), { code: 'AIR_E_ENV_PREFILTER' });
}
function radicalInverse(i: number): number {
    let result = 0;
    for (let f = 0.5; i; i >>>= 1, f *= 0.5) result += (i & 1) * f;
    return result;
}
function sample(
    input: AirEnvironmentPrefilterInput,
    x: number,
    y: number,
    z: number,
    weight: number,
    out: Float64Array,
): void {
    const { width, height, radiance } = input;
    const u = (Math.atan2(z, x) / (2 * Math.PI) + 0.5) * width - 0.5;
    const v = Math.min(height - 1, Math.max(0, (Math.acos(Math.max(-1, Math.min(1, y))) / Math.PI) * height - 0.5));
    const i = Math.floor(u),
        y0 = Math.floor(v);
    const x0 = (i + width) % width,
        x1 = (x0 + 1) % width,
        y1 = Math.min(y0 + 1, height - 1);
    const a = u - i,
        b = v - y0;
    const r00 = (y0 * width + x0) * 3,
        r10 = (y0 * width + x1) * 3;
    const r01 = (y1 * width + x0) * 3,
        r11 = (y1 * width + x1) * 3;
    for (let c = 0; c < 3; c++) {
        out[c] +=
            weight *
            ((radiance[r00 + c] * (1 - a) + radiance[r10 + c] * a) * (1 - b) +
                (radiance[r01 + c] * (1 - a) + radiance[r11 + c] * a) * b);
    }
}
/** Native Cocos RGBE is base 1.1, not the Radiance file's base 2 encoding. */
function pack(out: Uint8Array, offset: number, sum: Float64Array, weight: number): void {
    const peak = Math.max(sum[0], sum[1], sum[2]) / weight;
    const exponent = peak > 0 ? Math.max(-128, Math.min(127, Math.ceil(Math.log(peak) / Math.log(1.1)))) : 0;
    const scale = 255 / (1.1 ** exponent * weight);
    for (let c = 0; c < 3; c++) out[offset + c] = Math.min(255, Math.round(sum[c] * scale));
    out[offset + 3] = exponent + 128;
}
function cubeRay(face: number, u: number, v: number): [number, number, number] {
    // Order and orientation are those of native samplerCube (+X,-X,+Y,-Y,+Z,-Z).
    switch (face) {
        case 0:
            return [1, -v, -u];
        case 1:
            return [-1, -v, u];
        case 2:
            return [u, 1, v];
        case 3:
            return [u, -1, -v];
        case 4:
            return [u, -v, 1];
        default:
            return [-u, -v, -1];
    }
}
function makeKernel(roughness: number, samples: number): ReadonlyArray<readonly [number, number, number]> {
    const a2 = roughness ** 4;
    const result: Array<[number, number, number]> = [];
    for (let i = 0; i < samples; i++) {
        const phi = 2 * Math.PI * ((i + 0.5) / samples);
        const h = radicalInverse(i);
        const z = Math.sqrt((1 - h) / (1 + (a2 - 1) * h));
        const lz = 2 * z * z - 1;
        if (lz <= 0) continue;
        const radius = 2 * z * Math.sqrt(Math.max(0, 1 - z * z));
        result.push([Math.cos(phi) * radius, Math.sin(phi) * radius, lz]);
    }
    return result;
}

/** Produces explicit six-face mip data on the CPU, yielding between row batches. */
export async function prefilterAirEnvironment(
    input: AirEnvironmentPrefilterInput,
    options: AirEnvironmentPrefilterOptions,
): Promise<AirEnvironmentPrefilterData> {
    const faceSize = options?.faceSize ?? 32,
        samples = options?.samples ?? 64;
    if (!Number.isInteger(faceSize) || faceSize < 4 || faceSize > 128 || (faceSize & (faceSize - 1)) !== 0)
        fail('faceSize must be a power of two in [4, 128]');
    if (!Number.isInteger(samples) || samples < 16 || samples > 128) fail('samples must be in [16, 128]');
    if (typeof options?.source !== 'string' || !options.source.trim()) fail('source identity is required');
    if (
        !input ||
        !Number.isInteger(input.width) ||
        !Number.isInteger(input.height) ||
        input.width !== 2 * input.height ||
        input.height < 2 ||
        input.width > 4096 ||
        !(input.radiance instanceof Float32Array) ||
        input.radiance.length !== input.width * input.height * 3
    )
        fail('provide finite linear Float32 RGB data for a 2:1 source, up to 4096x2048');
    const abort = (): void => {
        if (options.signal?.aborted)
            throw Object.assign(new Error('Environment prefilter aborted'), { name: 'AbortError' });
    };
    const yieldToHost = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
    abort();
    // Own a stable snapshot while the prefilter yields to the host.
    const image = { ...input, radiance: input.radiance.slice() };
    for (let i = 0; i < image.radiance.length; i++) {
        const value = image.radiance[i];
        if (!Number.isFinite(value) || value < 0 || value > 1.1 ** 127) fail('radiance is outside native RGBE range');
        if (i > 0 && i % 1048576 === 0) {
            await yieldToHost();
            abort();
        }
    }
    const count = 1 + Math.log2(faceSize);
    const roughnessLevels = Array.from({ length: count }, (_v, i) => i / count);
    const faces: BytesByFace[] = [];
    const sum = new Float64Array(3);
    for (let level = 0; level < count; level++) {
        const size = faceSize >> level;
        const kernel = makeKernel(roughnessLevels[level], samples);
        const row = {} as BytesByFace;
        for (let face = 0; face < 6; face++) {
            const rgb = new Uint8Array(size * size * 4);
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    const ray = cubeRay(face, (2 * (x + 0.5)) / size - 1, (2 * (y + 0.5)) / size - 1);
                    const inv = 1 / Math.hypot(...ray);
                    const nx = ray[0] * inv,
                        ny = ray[1] * inv,
                        nz = ray[2] * inv;
                    sum.fill(0);
                    let weight = 0;
                    if (level === 0) {
                        sample(image, nx, ny, nz, 1, sum);
                        weight = 1;
                    } else {
                        const side = Math.abs(nz) < 0.999;
                        const t = side ? 1 / Math.hypot(nx, ny) : 1 / Math.hypot(ny, nz);
                        const tx = side ? -ny * t : 0,
                            ty = side ? nx * t : -nz * t,
                            tz = side ? 0 : ny * t;
                        const bx = ny * tz - nz * ty,
                            by = nz * tx - nx * tz,
                            bz = nx * ty - ny * tx;
                        for (const [sx, sy, sz] of kernel) {
                            sample(
                                image,
                                tx * sx + bx * sy + nx * sz,
                                ty * sx + by * sy + ny * sz,
                                tz * sx + bz * sy + nz * sz,
                                sz,
                                sum,
                            );
                            weight += sz;
                        }
                    }
                    pack(rgb, (y * size + x) * 4, sum, weight);
                }
                if ((y & 7) === 7) {
                    await yieldToHost();
                    abort();
                }
            }
            row[faceNames[face]] = rgb;
        }
        faces.push(Object.freeze(row));
    }
    abort();
    return Object.freeze({
        faceSize,
        faces: Object.freeze(faces),
        contract: Object.freeze({
            encoding: 'rgbe',
            distribution: 'ggx',
            roughnessLevels: Object.freeze(roughnessLevels),
            source: options.source,
        }),
    });
}

/** Upload one prefiltered native cubemap. Caller owns the returned handle and must unbind before dispose. */
export function createAirPrefilteredEnvironment(data: AirEnvironmentPrefilterData): Readonly<{
    texture: TextureCube;
    contract: AirPrefilteredEnvironmentContract;
    dispose(): void;
}> {
    if (
        !data ||
        !Number.isInteger(data.faceSize) ||
        data.faceSize < 4 ||
        data.faceSize > 128 ||
        (data.faceSize & (data.faceSize - 1)) !== 0 ||
        data.faces?.length !== 1 + Math.log2(data.faceSize)
    )
        fail('expected data returned by prefilterAirEnvironment');
    const texture = new TextureCube();
    const images: ImageAsset[] = [];
    let disposed = false;
    const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        texture.destroy();
        for (const image of images) image.destroy();
    };
    try {
        texture.isRGBE = true;
        texture._mipmapMode = MipmapMode.BAKED_CONVOLUTION_MAP;
        texture.setFilters(TextureFilter.LINEAR, TextureFilter.LINEAR);
        texture.setMipFilter(TextureFilter.LINEAR);
        texture.mipmaps = data.faces.map((set, level) => {
            const size = data.faceSize >> level;
            const make = (key: Face): ImageAsset => {
                const source = set[key];
                if (!(source instanceof Uint8Array) || source.length !== size * size * 4)
                    fail('invalid mip face byte size');
                const asset = new ImageAsset({
                    _data: source,
                    _compressed: false,
                    width: size,
                    height: size,
                    format: PixelFormat.RGBA8888,
                });
                images.push(asset);
                return asset;
            };
            return {
                right: make('right'),
                left: make('left'),
                top: make('top'),
                bottom: make('bottom'),
                front: make('front'),
                back: make('back'),
            };
        });
        validateAirPrefilteredEnvironment(texture, data.contract);
        return Object.freeze({ texture, contract: data.contract, dispose });
    } catch (error) {
        dispose();
        throw error;
    }
}
