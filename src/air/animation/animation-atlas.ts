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

import { Vec3 } from '../../cocos/core/math';

interface SampledClip {
    /** Uniform loop samples, excluding the duplicate endpoint. */
    frameCount: number;
    /** Seconds per cycle at speed 1. */
    duration: number;
}

export interface AirVertexAnimationClip extends SampledClip {
    kind: 'vat';
    /** Frame-major absolute mesh-local xyz values, in indexed vertex order. */
    positions: Float32Array;
}

export interface AirJointAnimationClip extends SampledClip {
    kind: 'skin';
    /** Mesh-local xyz bind positions; four joint indices and weights per vertex. */
    positions: Float32Array;
    joints: Uint16Array | Uint8Array;
    weights: Float32Array;
    /** Frame-major column-major affine mat4s, including inverse bind and mesh space correction. */
    jointMatrices: Float32Array;
}

export function animationError(message: string): never {
    throw new RangeError('[AIR_E_ANIMATION_BATCH] ' + message);
}

/** Pack both paths into one nearest-filtered linear RGBA32F atlas. */
export function packAnimationAtlas(
    clip: AirVertexAnimationClip | AirJointAnimationClip,
    maxSize: number,
    maxBytes: number,
) {
    if (!clip || (clip.kind !== 'vat' && clip.kind !== 'skin')) animationError('expected a vat or skin clip');
    const { frameCount, duration, positions } = clip;
    if (
        !Number.isSafeInteger(frameCount) ||
        frameCount < 1 ||
        frameCount > 0x1000000 ||
        !Number.isFinite(Math.fround(duration)) ||
        Math.fround(duration) <= 0
    )
        animationError('invalid frameCount or duration');
    if (!(positions instanceof Float32Array)) animationError('expected Float32Array positions');
    const vertexCount = positions.length / (clip.kind === 'vat' ? frameCount : 1) / 3;
    if (!Number.isInteger(vertexCount) || vertexCount < 3) animationError('malformed xyz samples');
    if (
        clip.kind === 'skin' &&
        (!(clip.jointMatrices instanceof Float32Array) ||
            !(clip.weights instanceof Float32Array) ||
            clip.weights.length !== vertexCount * 4 ||
            !(clip.joints instanceof Uint16Array || clip.joints instanceof Uint8Array) ||
            clip.joints.length !== vertexCount * 4)
    )
        animationError('expected four influences per vertex and Float32Array joint matrices');
    const joints = clip.kind === 'skin' ? clip.jointMatrices.length / (frameCount * 16) : 0;
    if (clip.kind === 'skin' && (!Number.isInteger(joints) || joints < 1 || joints > 65536))
        animationError('invalid joint matrix count');
    const stride = clip.kind === 'vat' ? vertexCount : joints * 3;
    const texels = stride * frameCount;
    const width = Math.min(maxSize, texels);
    const height = Math.ceil(texels / width);
    if (
        !Number.isSafeInteger(maxSize) ||
        maxSize < 1 ||
        height > maxSize ||
        texels > 0x7fffffff ||
        stride > 0x1000000 ||
        !Number.isSafeInteger(maxBytes) ||
        width * height * 16 > maxBytes
    )
        animationError('atlas exceeds texture size or byte budget');
    const data = new Float32Array(width * height * 4);
    const minPos = new Vec3(Infinity, Infinity, Infinity);
    const maxPos = new Vec3(-Infinity, -Infinity, -Infinity);
    const point = new Vec3();
    function include(x: number, y: number, z: number) {
        Vec3.set(point, x, y, z);
        Vec3.min(minPos, minPos, point);
        Vec3.max(maxPos, maxPos, point);
    }
    for (let p = 0; p < positions.length; p += 3) {
        include(positions[p], positions[p + 1], positions[p + 2]);
        if (clip.kind === 'vat') data.set(positions.subarray(p, p + 3), (p / 3) * 4);
    }
    if (clip.kind === 'skin') {
        const m = clip.jointMatrices;
        // Include bind pose and all transformed influences. Each weighted pose
        // and temporal interpolation lies in this convex envelope.
        const lo = Array.from({ length: joints }, () => new Vec3(Infinity, Infinity, Infinity));
        const hi = Array.from({ length: joints }, () => new Vec3(-Infinity, -Infinity, -Infinity));
        for (let v = 0; v < vertexCount; v++) {
            let sum = 0;
            Vec3.set(point, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
            for (let k = v * 4; k < v * 4 + 4; k++) {
                const index = clip.joints[k],
                    weight = clip.weights[k];
                if (index >= joints || !Number.isFinite(weight) || weight < 0) animationError('invalid influence');
                sum += weight;
                if (!weight) continue;
                Vec3.min(lo[index], lo[index], point);
                Vec3.max(hi[index], hi[index], point);
            }
            if (Math.abs(sum - 1) > 1e-4) animationError('weights must sum to one');
        }
        for (let p = 0; p < m.length; p += 16) {
            if (m[p + 3] !== 0 || m[p + 7] !== 0 || m[p + 11] !== 0 || m[p + 15] !== 1)
                animationError('expected affine joint matrices');
            for (let row = 0; row < 3; ++row) {
                for (let col = 0; col < 4; ++col) {
                    const value = m[p + 4 * col + row];
                    if (!Number.isFinite(value)) animationError('invalid joint matrix');
                    data[(p / 16) * 12 + 4 * row + col] = value;
                }
            }
            const index = (p / 16) % joints;
            const a = lo[index],
                b = hi[index];
            if (a.x === Infinity) continue;
            for (let corner = 0; corner < 8; corner++) {
                const x = corner & 1 ? b.x : a.x,
                    y = corner & 2 ? b.y : a.y,
                    z = corner & 4 ? b.z : a.z;
                include(
                    x * m[p] + y * m[p + 4] + z * m[p + 8] + m[p + 12],
                    x * m[p + 1] + y * m[p + 5] + z * m[p + 9] + m[p + 13],
                    x * m[p + 2] + y * m[p + 6] + z * m[p + 10] + m[p + 14],
                );
            }
        }
    }
    if (![minPos.x, minPos.y, minPos.z, maxPos.x, maxPos.y, maxPos.z].every((v) => Number.isFinite(Math.fround(v))))
        animationError('non-finite positions or transformed bounds');
    return { data, width, height, vertexCount, stride, minPos, maxPos };
}
