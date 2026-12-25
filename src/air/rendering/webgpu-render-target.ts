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

import { director } from '../../cocos/game/director';
import { API } from '../../cocos/gfx/base/define';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import type { AirApp } from '../app';
import { airBootstrapRegistry } from '../app-config';
import { assertWebGPUDeviceActive, retireWebGPUResource } from './webgpu-resource-lifetime';

export interface AirWebGPURenderTargetOptions {
    name?: string;
    /** Integral backing pixels, not CSS dimensions. */
    width: number;
    height: number;
    /** Native shader-visible color format. Default rgba16float. */
    colorFormat?: 'rgba8unorm' | 'rgba16float';
    /** Native float32 depth; no stencil. Default depth32float. */
    depthFormat?: 'none' | 'depth32float';
}

export interface AirWebGPURenderAttachments {
    readonly width: number;
    readonly height: number;
    readonly generation: number;
    readonly color: GPUTexture;
    readonly colorView: GPUTextureView;
    readonly depth: GPUTexture | null;
    readonly depthView: GPUTextureView | null;
}

export interface AirWebGPURenderTarget {
    /** Borrowed native device; do not destroy it. */
    readonly device: GPUDevice;
    /** Current generation, or throws if disposed. Rebind views after resize. */
    readonly attachments: AirWebGPURenderAttachments;
    readonly disposed: boolean;
    /** Submit or abandon all borrowed native encoder work before resize/dispose.
     * Allocation failure leaves the previous generation usable. Concurrent resize rejects.
     */
    resize(width: number, height: number): Promise<void>;
    dispose(): void;
}

function fail(code: string, message: string): never {
    throw Object.assign(new Error(`[${code}] ${message}`), { code });
}

/**
 * A single-sample attachment pair for custom native WGSL passes on the active
 * AIR device. It is not a Cocos Camera/RenderTexture, and never acquires a
 * separate adapter or device. Both textures support render and shader sampling.
 */
export async function createAirWebGPURenderTarget(
    app: AirApp,
    options: AirWebGPURenderTargetOptions,
): Promise<AirWebGPURenderTarget> {
    const root = director.root;
    if (root?.device?.gfxAPI !== API.WEBGPU) fail('AIR_E_WEBGPU_TARGET_DEVICE', 'Initialize an AIR WebGPU app first.');
    const owner = root.device as WebGPUDevice;
    const device = assertWebGPUDeviceActive(owner);
    const liveOwner = (): void => {
        const registry = airBootstrapRegistry();
        if (
            registry.app !== app ||
            registry.status !== 'ready' ||
            director.root !== root ||
            root.device !== owner ||
            assertWebGPUDeviceActive(owner) !== device ||
            app.contextHealth.snapshot().state !== 'healthy'
        )
            fail('AIR_E_WEBGPU_TARGET_DEVICE', 'The active WebGPU app/device is unavailable.');
    };
    liveOwner();
    if (!options || typeof options !== 'object' || Array.isArray(options))
        fail('AIR_E_WEBGPU_TARGET_OPTION', 'Provide attachment options.');
    for (const key of Object.keys(options)) {
        if (
            !['name', 'width', 'height', 'colorFormat', 'depthFormat'].includes(key) ||
            (options as unknown as Record<string, unknown>)[key] === undefined
        )
            fail('AIR_E_WEBGPU_TARGET_OPTION', `Unknown or explicitly undefined option '${key}'.`);
    }
    const colorFormat = 'colorFormat' in options ? options.colorFormat! : 'rgba16float';
    const depthFormat = 'depthFormat' in options ? options.depthFormat! : 'depth32float';
    const label = 'name' in options ? options.name! : 'AIR native target';
    if (
        typeof label !== 'string' ||
        !['rgba8unorm', 'rgba16float'].includes(colorFormat) ||
        !['none', 'depth32float'].includes(depthFormat)
    )
        fail('AIR_E_WEBGPU_TARGET_OPTION', 'Unsupported name or format.');
    const validate = (width: number, height: number): void => {
        if (
            ![width, height].every(
                (value) => Number.isSafeInteger(value) && value > 0 && value <= device.limits.maxTextureDimension2D,
            )
        )
            fail('AIR_E_WEBGPU_TARGET_SIZE', 'Dimensions must be positive integral pixels within device limits.');
    };
    let current: AirWebGPURenderAttachments | null = null;
    let disposed = false;
    let resizing = false;
    let unregister: (() => void) | undefined;
    let unregisterScope: (() => void) | undefined;
    const retire = (attachments: AirWebGPURenderAttachments | null): void => {
        if (!attachments) return;
        retireWebGPUResource(owner, attachments.color);
        if (attachments.depth) retireWebGPUResource(owner, attachments.depth);
    };
    const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        unregister?.();
        unregister = undefined;
        unregisterScope?.();
        unregisterScope = undefined;
        const previous = current;
        current = null;
        retire(previous);
    };
    const alive = (): void => {
        if (disposed) fail('AIR_E_WEBGPU_TARGET_DISPOSED', 'The target is disposed.');
        liveOwner();
    };
    const resize = async (width: number, height: number): Promise<void> => {
        alive();
        validate(width, height);
        if (resizing) fail('AIR_E_WEBGPU_TARGET_BUSY', 'Await the pending resize first.');
        if (current?.width === width && current.height === height) return;
        resizing = true;
        const allocated: GPUTexture[] = [];
        try {
            const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
            const make = (format: GPUTextureFormat, suffix: string): GPUTexture => {
                const texture = device.createTexture({
                    label: `${label} ${suffix}`,
                    size: [width, height],
                    format,
                    usage,
                    sampleCount: 1,
                    mipLevelCount: 1,
                });
                allocated.push(texture);
                return texture;
            };
            // Push/pop synchronously (before awaiting either scope), so another
            // target or engine frame cannot interleave error-scope stack entries.
            device.pushErrorScope('out-of-memory');
            device.pushErrorScope('validation');
            let next: AirWebGPURenderAttachments | undefined;
            let thrown: unknown;
            let rejected = false;
            try {
                const color = make(colorFormat, 'color');
                const depth = depthFormat === 'none' ? null : make(depthFormat, 'depth');
                next = Object.freeze({
                    width,
                    height,
                    generation: (current?.generation ?? 0) + 1,
                    color,
                    colorView: color.createView(),
                    depth,
                    depthView: depth?.createView() ?? null,
                });
            } catch (error) {
                thrown = error;
                rejected = true;
            }
            const validation = device.popErrorScope(),
                memory = device.popErrorScope();
            const [validationError, memoryError] = await Promise.all([validation, memory]);
            if (rejected) throw thrown;
            if (!next || validationError || memoryError)
                fail(
                    'AIR_E_WEBGPU_TARGET_ALLOCATION',
                    validationError?.message || memoryError?.message || 'Allocation failed.',
                );
            alive(); // close/dispose/device loss during the asynchronous error scopes must not publish handles
            const previous = current;
            current = next;
            allocated.length = 0;
            retire(previous);
        } finally {
            for (const texture of allocated) texture.destroy();
            resizing = false;
        }
    };
    try {
        unregister = app.contextHealth.onChange((state) => {
            if (state.state !== 'healthy') dispose();
        });
        unregisterScope = app.session?.own(dispose, label);
        await resize(options.width, options.height);
        return {
            device,
            get attachments() {
                alive();
                return current!;
            },
            get disposed() {
                return disposed;
            },
            resize,
            dispose,
        };
    } catch (error) {
        dispose();
        throw error;
    }
}
