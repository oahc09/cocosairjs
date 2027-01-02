import type { Camera } from '../../cocos/render-scene/scene';
import type { Texture } from '../../cocos/gfx';
import { Mat4 } from '../../cocos/core/math/mat4';

/** Borrowed graph depth is valid only for the last submitted frame, never owned by AIR. */
interface Capture {
    readonly name: string;
    readonly scene: Camera['scene'];
    readonly window: Camera['window'];
    readonly width: number;
    readonly height: number;
    readonly inverseViewProjection: Float32Array;
    readonly rasterUVOffset: readonly [number, number];
    texture?: Texture;
}
interface Frame {
    readonly stamp: number;
    readonly captures: Map<Camera, Capture>;
    readonly windows: Map<Camera['window'], Camera>;
    readonly shared: Set<Camera['window']>;
    readonly depths: Map<string, Camera>;
    readonly sharedDepths: Set<string>;
    submitted: boolean;
}
const frames = new WeakMap<object, Frame>();

export function beginAirOpaqueDepthFrame (pipeline: object, stamp: number): void {
    frames.set(pipeline, { stamp, captures: new Map(), windows: new Map(), shared: new Set(), depths: new Map(), sharedDepths: new Set(), submitted: false });
}

/** Track all cameras, including unsupported ones, to reject ambiguous color/depth ownership. */
export function registerAirOpaqueDepth (pipeline: object, camera: Camera, name: string, rasterUVOffset: readonly [number, number]): void {
    const frame = frames.get(pipeline);
    if (!frame || frame.submitted) return;
    const window = camera.window;
    if (window.swapchain) return;
    const previous = frame.windows.get(window);
    if (previous) {
        frame.captures.delete(previous);
        frame.shared.add(window);
    }
    frame.windows.set(window, camera);
    if (name) {
        const priorDepth = frame.depths.get(name);
        if (priorDepth) {
            frame.captures.delete(priorDepth);
            frame.sharedDepths.add(name);
        }
        frame.depths.set(name, camera);
    }
    if (!name || frame.shared.has(window) || frame.sharedDepths.has(name)) return;
    frame.captures.set(camera, {
        name, scene: camera.scene, window, width: window.width, height: window.height,
        inverseViewProjection: Mat4.toArray(new Float32Array(16), camera.matViewProjInv),
        rasterUVOffset,
    });
}

export function finishAirOpaqueDepthFrame (pipeline: object, lookup: (name: string) => Texture | null | undefined): void {
    const frame = frames.get(pipeline);
    if (!frame) return;
    for (const [camera, capture] of frame.captures) {
        const texture = lookup(capture.name);
        if (texture) capture.texture = texture;
        else frame.captures.delete(camera);
    }
    frame.submitted = true;
}

export function borrowAirOpaqueDepth (pipeline: object, camera: Camera, stamp: number): {
    texture: Texture;
    inverseViewProjection: Float32Array;
    rasterUVOffset: readonly [number, number];
} | null {
    const frame = frames.get(pipeline);
    const capture = frame?.captures.get(camera);
    // During AFTER_DRAW/END_FRAME the frame counter is still the submitting frame;
    // after the synchronous tick returns its value is incremented once.
    if (!frame?.submitted || !capture?.texture || !camera.enabled || !camera.scene
        || (stamp !== frame.stamp && stamp !== frame.stamp + 1)
        || camera.window !== capture.window || camera.scene !== capture.scene
        || camera.window.width !== capture.width || camera.window.height !== capture.height) return null;
    return { texture: capture.texture, inverseViewProjection: capture.inverseViewProjection.slice(), rasterUVOffset: [...capture.rasterUVOffset] };
}
