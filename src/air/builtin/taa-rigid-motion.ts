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

import { Texture2D } from '../../cocos/asset/assets/texture-2d';
import type { MeshRenderer } from '../../cocos/3d/framework/mesh-renderer';
import { Mat4 } from '../../cocos/core/math/mat4';
import type { AABB } from '../../cocos/core/geometry/aabb';
import type { Camera } from '../../cocos/render-scene/scene/camera';
import { Model } from '../../cocos/render-scene/scene/model';

export const TAA_RIGID_LIMIT = 8;
type Rect = [number, number, number, number];
type Footprint = { model: Model; world: Mat4; rect: Rect | null };

function rigidFootprint (m: Mat4, bound: AABB, width: number, height: number): Rect | null {
    const { center, halfExtents } = bound;
    let left = Infinity;
    let bottom = Infinity;
    let right = -Infinity;
    let top = -Infinity;
    for (let i = 0; i < 8; ++i) {
        const x = center.x + ((i & 1) ? halfExtents.x : -halfExtents.x);
        const y = center.y + ((i & 2) ? halfExtents.y : -halfExtents.y);
        const z = center.z + ((i & 4) ? halfExtents.z : -halfExtents.z);
        const w = m.m03 * x + m.m07 * y + m.m11 * z + m.m15;
        const depth = m.m02 * x + m.m06 * y + m.m10 * z + m.m14;
        if (!(w > 0 && depth >= -w)) return null; // Near-plane clipping is outside this pilot.
        const u = (m.m00 * x + m.m04 * y + m.m08 * z + m.m12) / w * 0.5 + 0.5;
        const v = (m.m01 * x + m.m05 * y + m.m09 * z + m.m13) / w * 0.5 + 0.5;
        if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
        left = Math.min(left, u); bottom = Math.min(bottom, v);
        right = Math.max(right, u); top = Math.max(top, v);
    }
    // Include the filter footprint of the current/prior sample, not unrelated rows or objects.
    const rect: Rect = [Math.max(0, left - 1 / width), Math.max(0, bottom - 1 / height),
        Math.min(1, right + 1 / width), Math.min(1, top + 1 / height)];
    return rect[0] < rect[2] && rect[1] < rect[3] ? rect : null;
}

/** Explicitly registered opaque rigid objects only. No scene scan or mask render pass. */
export class TAARigidMotion {
    private previous = new Map<MeshRenderer, Footprint>();
    private next = new Map<MeshRenderer, Footprint>();
    private readonly rows = new Float32Array(TAA_RIGID_LIMIT * 8);
    texture: Texture2D | undefined;

    reset (): void {
        this.previous.clear();
        this.next.clear();
    }

    destroy (): void {
        this.reset();
        this.texture?.destroy();
        this.texture = undefined;
    }

    prepare (renderers: Iterable<MeshRenderer>, camera: Camera, width: number, height: number, valid: boolean): number {
        let current = 0;
        let prior = 0;
        this.next.clear();
        for (const renderer of renderers) {
            if (!renderer.isValid || !renderer.enabledInHierarchy || renderer.node.scene?.renderScene !== camera.scene) continue;
            const model = renderer.model;
            const bound = model?.worldBounds;
            if (!model?.enabled || model.constructor !== Model || !bound
                || (((camera.visibility & model.node.layer) !== model.node.layer)
                    && !(camera.visibility & model.visFlags))
                // The primary material pass must be opaque. Ignore later additive-light and shadow passes.
                || model.subModels.some((sub) => !sub.passes.length || sub.passes[0].blendState.targets[0]?.blend)) continue;
            const old = this.previous.get(renderer);
            const world = model.node.worldMatrix;
            const same = old?.model === model && Mat4.strictEquals(old.world, world);
            const rect = rigidFootprint(camera.matViewProj, bound, width, height);
            this.next.set(renderer, { model, world: same ? old.world : world.clone(), rect });
            if (valid && !same) {
                if (rect) this.rows.set(rect, current++ * 4);
                if (old?.rect) this.rows.set(old.rect, (TAA_RIGID_LIMIT + prior++) * 4);
            }
        }
        for (const [renderer, old] of this.previous) {
            if (valid && old.rect && !this.next.has(renderer)) this.rows.set(old.rect, (TAA_RIGID_LIMIT + prior++) * 4);
        }
        const swap = this.previous;
        this.previous = this.next;
        this.next = swap;
        this.next.clear();
        if (!current && !prior) return 0;
        if (!this.texture) {
            const tex = this.texture = new Texture2D();
            tex.reset({ width: TAA_RIGID_LIMIT * 2, height: 1, format: Texture2D.PixelFormat.RGBA32F });
            tex.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        }
        this.texture.uploadData(this.rows);
        // Negative mode; packed independent counts for this frame. 0 is the stock path.
        return -1 - current - prior * 16;
    }
}
