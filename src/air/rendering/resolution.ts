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
import { Director, director } from '../../cocos/game/director';
import { Rect } from '../../cocos/core/math';
import type { Camera } from '../../cocos/misc/camera-component';
import type { AirApp } from '../app';
import type { AirRenderTarget } from './render-target';
import type { AirPostProcess } from './post-process';
import { assertLensFlareViewport } from './post-process-settings';
import { AdaptiveQuality, type AirAdaptiveQualityInfo, type AirAdaptiveQualityOptions } from './adaptive-quality';
export type { AirAdaptiveQualityInfo, AirAdaptiveQualityOptions } from './adaptive-quality';

export interface AirResolutionOptions {
    /** Width divided by height. Omit to fill the canvas. */
    aspectRatio?: number;
    /** Scale of the 3D capture relative to actual backing pixels. */
    sceneScale?: number;
    maxRenderWidth?: number;
}

export interface AirResolutionInfo {
    readonly width: number;
    readonly height: number;
    readonly sceneWidth: number;
    readonly sceneHeight: number;
    readonly scale: number;
    /** Normalized, bottom-left origin. */
    readonly viewport: Readonly<Rect>;
}

export function computeAirResolution(
    width: number,
    height: number,
    options: AirResolutionOptions = {},
): AirResolutionInfo {
    const { aspectRatio = width / height, sceneScale = 1, maxRenderWidth = width } = options;
    if (
        ![width, height, maxRenderWidth].every((n) => Number.isSafeInteger(n) && n > 0) ||
        !Number.isFinite(aspectRatio) ||
        aspectRatio <= 0 ||
        !(sceneScale > 0 && sceneScale <= 1) ||
        !Number.isFinite(sceneScale)
    ) {
        throw new RangeError('Invalid backing size, aspect ratio, scene scale or render width');
    }
    const scale = Math.min(sceneScale, maxRenderWidth / width);
    const w = Math.max(1, Math.round(Math.min(width, height * aspectRatio)));
    const h = Math.max(1, Math.round(Math.min(height, width / aspectRatio)));
    const viewport = new Rect(
        Math.floor((width - w) / 2) / width,
        Math.floor((height - h) / 2) / height,
        w / width,
        h / height,
    );
    return Object.freeze({
        width,
        height,
        sceneWidth: Math.max(1, Math.floor(width * scale)),
        sceneHeight: Math.max(1, Math.floor(height * scale)),
        scale,
        viewport: Object.freeze(viewport),
    });
}

export interface AirResolutionManager {
    readonly info: AirResolutionInfo;
    readonly adaptive: AirAdaptiveQualityInfo | null;
    /** Replaces the quality preset. */
    configure(options: AirResolutionOptions): void;
    sync(): void;
    dispose(): void;
}

const managedResources = new WeakSet<object>();

/** Borrow cameras and targets. Leave full-screen HUD cameras out of cameras.
 * Targets keep their own relative scale. Post-process sources are managed by the post-process itself. */
export function createAirResolutionManager(
    app: AirApp,
    options: AirResolutionOptions & {
        cameras: readonly Camera[];
        targets?: readonly AirRenderTarget[];
        postProcesses?: readonly AirPostProcess[];
        adaptive?: AirAdaptiveQualityOptions;
    },
): AirResolutionManager {
    const { cameras, targets = [], postProcesses = [], adaptive, ...preset } = options;
    const original = new Map(cameras.map((camera) => [camera, camera.rect.clone()]));
    const posts = new Map(postProcesses.map((post) => [post, post.resolutionScale]));
    const outputs = [...new Set(targets)];
    const resources = [
        ...original.keys(),
        ...outputs,
        ...posts.keys(),
        ...Array.from(posts.keys(), (post) => post.source),
    ];
    if (!original.size || resources.some((resource) => managedResources.has(resource)))
        throw new Error('Resolution management requires cameras and exclusive output ownership');
    if (postProcesses.some((post) => outputs.includes(post.source))) throw new Error('Duplicate post-process source');
    if (adaptive && !outputs.length && !posts.size) throw new Error('Adaptive quality requires an offscreen output');
    const quality = adaptive ? new AdaptiveQuality(app.canvas.getContext('webgl2') ?? undefined, adaptive) : null;
    let disposed = false;
    let unregister: (() => void) | undefined;
    let settings = preset;
    let info: AirResolutionInfo;
    function apply(next: AirResolutionOptions, automatic = false) {
        if (disposed) throw new Error('Resolution manager disposed');
        const { width, height } = app.canvas;
        const candidate = computeAirResolution(width, height, next);
        if (!outputs.length && !posts.size && candidate.scale !== 1)
            throw new Error('Scene scaling requires an offscreen target or post-process');
        for (const post of posts.keys()) {
            if (post.info.disposed) throw new Error('Post-process disposed');
            assertLensFlareViewport(post.info.settings, candidate.viewport);
        }
        for (const camera of original.keys()) if (!camera.isValid) throw new Error('Camera destroyed');
        for (const target of outputs) if (target.info.disposed) throw new Error('Render target disposed');
        const previous = outputs.map((target) => target.info.requested);
        let resized = 0;
        try {
            for (const target of outputs) {
                target.resize(candidate.sceneWidth, candidate.sceneHeight);
                resized++;
            }
        } catch (error) {
            while (resized > 0) {
                const index = --resized;
                outputs[index].resize(previous[index].width, previous[index].height);
            }
            throw error;
        }
        for (const post of posts.keys()) post.setResolutionScale(candidate.scale);
        for (const camera of original.keys()) camera.rect = candidate.viewport.clone();
        info = candidate;
        if (!automatic) {
            settings = { ...next };
            quality?.reset();
        }
    }
    function sync() {
        const { width, height } = app.canvas;
        if (disposed || !width || !height) return;
        if (width !== info.width || height !== info.height) apply(settings);
        else if (quality) {
            const limit = Math.min(settings.sceneScale ?? 1, (settings.maxRenderWidth ?? width) / width);
            quality.update(info.scale, limit, (sceneScale) => apply({ ...settings, sceneScale }, true));
        }
    }
    function dispose() {
        if (disposed) return;
        disposed = true;
        unregister?.();
        director.off(Director.EVENT_BEFORE_DRAW, sync);
        if (quality) {
            director.off(Director.EVENT_BEFORE_DRAW, quality.begin);
            director.off(Director.EVENT_AFTER_DRAW, quality.end);
            quality.reset();
        }
        for (const resource of resources) managedResources.delete(resource);
        for (const [camera, rect] of original) {
            if (camera.isValid) camera.rect = rect;
        }
        for (const [post, scale] of posts) if (!post.info.disposed) post.setResolutionScale(scale);
    }
    unregister = app.session?.own(dispose, 'resolution manager');
    try {
        apply(preset);
    } catch (error) {
        unregister?.();
        throw error;
    }
    for (const resource of resources) managedResources.add(resource);
    director.on(Director.EVENT_BEFORE_DRAW, sync);
    if (quality) {
        director.on(Director.EVENT_BEFORE_DRAW, quality.begin);
        director.on(Director.EVENT_AFTER_DRAW, quality.end);
    }
    return {
        get adaptive() {
            return quality?.info ?? null;
        },
        get info() {
            return info;
        },
        configure: (next) => apply(next),
        sync,
        dispose,
    };
}
