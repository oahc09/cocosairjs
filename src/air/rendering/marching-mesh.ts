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
import { Mesh } from '../../cocos/3d/assets/mesh';
import { MeshRenderer } from '../../cocos/3d/framework/mesh-renderer';
import { MeshUtils } from '../../cocos/3d/misc';
import type { IDynamicGeometry } from '../../cocos/primitive/define';
import { AirMarchingCubes } from './marching-cubes';
import type { AirMarchingCubesOptions, AirIsosurface } from './marching-cubes';

export interface AirMarchingMeshUpdate {
    readonly geometry: AirIsosurface;
    readonly indexStride: 2 | 4;
    readonly rebuilt: boolean;
    readonly upload: Readonly<{ calls: number; bytes: number; paddedBytes: number }>;
    readonly allocationBytes: number;
}
function fail(message: string): never {
    throw Object.assign(new Error('[AIR_E_ISOSURFACE_MESH] ' + message), { code: 'AIR_E_ISOSURFACE_MESH' });
}
/** Owns the unique native dynamic Mesh of an empty renderer. Never mutate its raw buffers
 * outside this handle; on device loss recreate from the original scalar-field recipe. */
export class AirMarchingMesh {
    private extractor: AirMarchingCubes;
    private mesh: Mesh | null = null;
    private vertexCapacity = 0;
    private indexCapacity = 0;
    private stride: 2 | 4 = 2;
    private disposed = false;
    private resizePending = false;
    constructor(
        private readonly renderer: MeshRenderer,
        options: AirMarchingCubesOptions,
    ) {
        if (!(renderer instanceof MeshRenderer) || !renderer.isValid || renderer.mesh)
            fail('provide a live empty MeshRenderer');
        this.extractor = new AirMarchingCubes(options);
    }
    public get resolution(): number {
        return this.extractor.resolution;
    }
    private alive(): void {
        if (this.disposed || !this.renderer.isValid || this.renderer.mesh !== this.mesh)
            fail('renderer ownership changed or disposed');
    }
    resize(options: AirMarchingCubesOptions): void {
        this.alive();
        this.extractor = new AirMarchingCubes(options);
        this.resizePending = true;
    }
    update(field: Float32Array, iso: number): AirMarchingMeshUpdate {
        this.alive();
        const data = this.extractor.extract(field, iso);
        let maxIndex = 0;
        for (const index of data.indices) maxIndex = Math.max(maxIndex, index);
        const need32 = maxIndex >= 65535;
        const rebuild =
            !this.mesh ||
            this.resizePending ||
            data.vertices > this.vertexCapacity ||
            data.indices.length > this.indexCapacity ||
            (need32 && this.stride === 2);
        const capacity = (v: number) => Math.max(256, 2 ** Math.ceil(Math.log2(Math.max(1, v))));
        let vc = this.vertexCapacity,
            ic = this.indexCapacity,
            iw = this.stride;
        if (rebuild) {
            vc = capacity(data.vertices);
            ic = capacity(data.indices.length);
            if (vc > 65535 && data.vertices < 65536 && !need32) vc = 65535;
            iw = need32 || vc >= 65536 ? 4 : 2;
        }
        const geometry: IDynamicGeometry = {
            positions: data.positions,
            normals: data.normals,
            ...(iw === 2 ? { indices16: Uint16Array.from(data.indices) } : { indices32: data.indices }),
            // The scalar domain is a conservative AABB even for empty or changing geometry.
            minPos: { x: -1, y: -1, z: -1 },
            maxPos: { x: 1, y: 1, z: 1 },
        };
        let upload: { calls: number; bytes: number; paddedBytes: number };
        if (rebuild) {
            const next = MeshUtils.createDynamicMesh(0, geometry, undefined, {
                maxSubMeshes: 1,
                maxSubMeshVertices: vc,
                maxSubMeshIndices: ic,
            });
            const old = this.mesh;
            this.renderer.mesh = next;
            this.mesh = next;
            old?.destroy();
            this.vertexCapacity = vc;
            this.indexCapacity = ic;
            this.stride = iw;
            this.resizePending = false;
            const indexBytes = data.indices.length * iw,
                bytes = data.positions.byteLength + data.normals.byteLength + indexBytes;
            // Creation uploads live streams through the public dynamic constructor. Allocation
            // accounting is separate from the logical bytes submitted by these buffers.
            upload = {
                calls: (data.vertices ? 2 : 0) + (indexBytes ? 1 : 0),
                bytes,
                paddedBytes: bytes - indexBytes + Math.ceil(indexBytes / 4) * 4,
            };
        } else {
            upload = this.mesh!.updateSubMesh(0, geometry, { ownedRanges: true });
        }
        return { geometry: data, indexStride: iw, rebuilt: rebuild, upload, allocationBytes: vc * 24 + ic * iw };
    }
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        if (this.renderer.isValid && this.renderer.mesh === this.mesh) this.renderer.mesh = null;
        this.mesh?.destroy();
        this.mesh = null;
    }
}
