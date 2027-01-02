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
import { Animation } from '../../cocos/animation/animation-component';
import { SkinnedMeshRenderer } from '../../cocos/3d/skinned-mesh-renderer/skinned-mesh-renderer';
import type { Node } from '../../cocos/scene-graph/node';
import type { GLTFAsset, GLTFInstance } from '../assets/gltf/asset';

export interface AirSkinnedGroupOptions {
    parent: Node;
    asset: GLTFAsset;
    count: number;
    sceneIndex?: number;
    /** Optional initial looping clip. */
    clip?: string;
    /** Offset adjacent instances by this fraction of a clip, in [0, 1]. */
    phaseStep?: number;
}

export interface AirSkinnedGroup {
    readonly instances: readonly GLTFInstance[];
    readonly animations: readonly Animation[];
    readonly rendererCount: number;
    play(clip: string, fadeSeconds?: number): void;
    pause(): void;
    resume(): void;
    dispose(): void;
}

/** Native glTF real-time skinning with independent animation states and shared mesh data.
 * Each renderer still submits its own draws. The caller owns the source asset. */
export function createAirSkinnedGroup(options: AirSkinnedGroupOptions): AirSkinnedGroup {
    const { parent, asset, count, sceneIndex, clip, phaseStep = 0 } = options;
    if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(phaseStep) || phaseStep < 0 || phaseStep > 1)
        throw new RangeError('Expected a positive instance count and phaseStep in [0,1]');
    if (!parent?.isValid || !parent.activeInHierarchy) throw new Error('Mount the parent in a running scene first');
    const instances: GLTFInstance[] = [];
    const animations: Animation[] = [];
    let rendererCount = 0;
    let disposed = false;
    function dispose() {
        if (disposed) return;
        disposed = true;
        for (const instance of instances) instance.dispose();
    }
    function ensureLive() {
        if (disposed || animations.some((animation) => !animation.isValid))
            throw new Error('Skinned group is no longer active');
    }
    function play(name: string, fadeSeconds = 0) {
        ensureLive();
        if (!Number.isFinite(fadeSeconds) || fadeSeconds < 0) throw new RangeError('Invalid cross-fade duration');
        const states = animations.map((animation) => animation.getState(name));
        if (!name || states.some((state) => !state)) throw new Error('Unknown skinned animation: ' + name);
        for (const [index, animation] of animations.entries()) {
            animation.crossFade(name, fadeSeconds);
            const state = states[index];
            state.setTime(((index * phaseStep) % 1) * state.duration);
        }
    }
    try {
        for (let index = 0; index < count; index++) {
            const instance = asset.instantiate(sceneIndex);
            instances.push(instance);
            const renderers = instance.root.getComponentsInChildren(SkinnedMeshRenderer);
            const animation = instance.root.getComponent(Animation);
            if (!renderers.length || !animation || !instance.animations.length)
                throw new Error('The selected scene requires a skinned mesh and animation clips');
            parent.addChild(instance.root);
            instance.setAnimationLoop(true);
            animations.push(animation);
            rendererCount += renderers.length;
        }
        if (clip !== undefined) play(clip);
    } catch (error) {
        dispose();
        throw error;
    }
    return {
        instances: Object.freeze(instances),
        animations: Object.freeze(animations),
        rendererCount,
        play,
        pause() {
            ensureLive();
            for (const animation of animations) animation.pause();
        },
        resume() {
            ensureLive();
            for (const animation of animations) animation.resume();
        },
        dispose,
    };
}
