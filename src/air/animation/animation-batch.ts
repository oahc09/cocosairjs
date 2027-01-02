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

import { createMesh } from '../../cocos/3d/misc/create-mesh';
import { Mesh } from '../../cocos/3d/assets/mesh';
import { Material } from '../../cocos/asset/assets/material';
import { Texture2D } from '../../cocos/asset/assets/texture-2d';
import { TextureFilter, WrapMode } from '../../cocos/asset/assets/asset-enum';
import { Vec4 } from '../../cocos/core/math';
import { director } from '../../cocos/game/director';
import { API, Attribute, Format, FormatFeatureBit } from '../../cocos/gfx';
import { Node } from '../../cocos/scene-graph/node';
import { NodeEventType } from '../../cocos/scene-graph/node-event';
import { AirInstanceBatch, createAirInstanceBatch } from '../rendering/instance-batch';
import { instanceInteger } from '../rendering/instance-data';
import { AirJointAnimationClip, AirVertexAnimationClip, animationError, packAnimationAtlas } from './animation-atlas';
import { createAnimationMaterial } from './animation-material';

export type { AirJointAnimationClip, AirVertexAnimationClip } from './animation-atlas';

export interface AirAnimationBatchOptions {
    parent: Node;
    count: number;
    clip: AirVertexAnimationClip | AirJointAnimationClip;
    indices: readonly number[] | Uint16Array | Uint32Array;
    /** Mesh-local frame zero (VAT) or bind pose (skin) is used at freezeDistance. */
    lod?: { stepDistance: number; freezeDistance: number };
    /** Opaque, double-sided unlit linear color. */
    color?: Readonly<Vec4>;
    /** Padded RGBA32F atlas payload only. Defaults to 256 MiB. */
    maxAtlasBytes?: number;
    name?: string;
}

export interface AirAnimationBatch {
    readonly node: Node;
    readonly info: Readonly<{
        kind: 'vat' | 'skin';
        count: number;
        frameCount: number;
        duration: number;
        atlasBytes: number;
        instanceBytes: number;
        disposed: boolean;
    }>;
    setMatrix: AirInstanceBatch['setMatrix'];
    getWorldBounds: AirInstanceBatch['getWorldBounds'];
    /** Stage a phase in cycles [0,1) and speed multiplier; negative plays backward, zero holds the phase. */
    setPlayback(index: number, playback: { phase: number; speed: number }): void;
    commit: AirInstanceBatch['commit'];
    /** Absolute seconds on the application's clock. Only a material uniform is changed. */
    setTime(seconds: number): void;
    dispose(): void;
}

/** One indexed WebGL2 draw per visible batch per camera, using immutable, uniformly sampled animation data. */
export function createAirAnimationBatch(options: AirAnimationBatchOptions): AirAnimationBatch {
    const device = director.root?.device;
    if (
        !device ||
        device.gfxAPI !== API.WEBGL2 ||
        device.capabilities.maxVertexTextureUnits < 1 ||
        !(device.getFormatFeatures(Format.RGBA32F) & FormatFeatureBit.SAMPLED_TEXTURE)
    )
        animationError('requires WebGL2 with RGBA32F vertex texture sampling');
    const { parent, clip, indices, count, lod, color = new Vec4(1, 1, 1, 1) } = options;
    if (!(parent instanceof Node) || !parent.isValid) animationError('expected a valid parent node');
    instanceInteger(count, 'count', 1, 1048576);
    if (
        lod &&
        (![lod.stepDistance, lod.freezeDistance].every((x) => Number.isFinite(Math.fround(x))) ||
            lod.stepDistance < 0 ||
            lod.freezeDistance < lod.stepDistance)
    )
        animationError('expected 0 <= stepDistance <= freezeDistance');
    if (![color.x, color.y, color.z, color.w].every((x) => Number.isFinite(Math.fround(x)) && x >= 0) || color.w > 1)
        animationError('expected non-negative finite linear color and alpha in [0,1]');
    if (!indices?.length || indices.length % 3) animationError('expected indexed triangles');
    const packed = packAnimationAtlas(
        clip,
        device.capabilities.maxTextureSize,
        options.maxAtlasBytes ?? 256 * 1024 * 1024,
    );
    for (const i of indices) instanceInteger(i, 'vertex index', 0, packed.vertexCount - 1);
    const { frameCount, duration, kind } = clip;
    const timing = new Vec4(0, frameCount, packed.stride, 0);
    const atlasBytes = packed.data.byteLength;
    const atlas = new Texture2D();
    let mesh: Mesh | undefined;
    let material: Material | undefined;
    let batch: AirInstanceBatch | undefined;
    let disposed = false;
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        batch?.node.off(NodeEventType.NODE_DESTROYED, dispose);
        batch?.dispose();
        material?.destroy();
        atlas.destroy();
        mesh?.destroy();
    };
    try {
        atlas.setFilters(TextureFilter.NEAREST, TextureFilter.NEAREST);
        atlas.setWrapMode(WrapMode.CLAMP_TO_EDGE, WrapMode.CLAMP_TO_EDGE);
        atlas.reset({
            width: packed.width,
            height: packed.height,
            format: Texture2D.PixelFormat.RGBA32F,
            mipmapLevel: 1,
        });
        atlas.uploadData(packed.data);
        material = createAnimationMaterial(kind === 'skin');
        material.setProperty('animationAtlas', atlas);
        material.setProperty('baseColor', new Vec4(color.x, color.y, color.z, color.w));
        material.setProperty('timing', timing);
        material.setProperty('limits', new Vec4(lod?.stepDistance ?? 3e38, lod?.freezeDistance ?? 3e38, 0, 0));
        mesh = createMesh({
            positions: Array.from(clip.positions.subarray(0, packed.vertexCount * 3)),
            indices: Array.from(indices),
            minPos: packed.minPos,
            maxPos: packed.maxPos,
            customAttributes:
                clip.kind === 'skin'
                    ? [
                          {
                              attr: new Attribute('a_airJoint', Format.RGBA32F, false, 0, false, 1),
                              values: Array.from(clip.joints),
                          },
                          {
                              attr: new Attribute('a_airWeight', Format.RGBA32F, false, 0, false, 2),
                              values: Array.from(clip.weights),
                          },
                      ]
                    : undefined,
        });
        batch = createAirInstanceBatch({
            parent,
            mesh,
            material,
            capacity: count,
            count,
            name: options.name ?? 'Animation batch',
        });
        batch.node.on(NodeEventType.NODE_DESTROYED, dispose);
    } catch (error) {
        dispose();
        throw error;
    }
    const instances = batch;
    const controls = new Vec4();
    return {
        node: instances.node,
        get info() {
            return {
                kind,
                count: disposed ? 0 : count,
                frameCount,
                duration,
                atlasBytes: disposed ? 0 : atlasBytes,
                instanceBytes: instances.info.gpuBytes,
                disposed,
            };
        },
        setMatrix: instances.setMatrix,
        commit: instances.commit,
        getWorldBounds: instances.getWorldBounds,
        setPlayback(index, { phase, speed }) {
            if (!(phase >= 0 && phase < 1 && Number.isFinite(phase)) || !Number.isFinite(Math.fround(speed)))
                animationError('expected phase in [0,1) and finite speed');
            controls.set(phase, Math.abs(speed), 1, speed < 0 ? 0 : 1);
            instances.setColor(index, controls);
        },
        setTime(seconds) {
            if (disposed) animationError('batch is disposed');
            const cycles = seconds / duration;
            if (!Number.isFinite(seconds) || !Number.isFinite(Math.fround(cycles))) animationError('invalid time');
            timing.x = cycles;
            material!.setProperty('timing', timing);
        },
        dispose,
    };
}
