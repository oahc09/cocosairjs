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

import { AirRenderTarget, AirRenderTargetOptions, createAirRenderTarget } from './render-target';

/**
 * An exclusive borrow. Native handles remain valid only for the lifetime of the
 * lease. Clear or overwrite the target before sampling it. A lease deliberately
 * exposes no persistent camera or material bindings.
 */
export type AirPooledRenderTarget = Pick<
    AirRenderTarget,
    'info' | 'renderTexture' | 'texture' | 'depthTexture' | 'resolve' | 'readColor'
>;

export interface AirRenderTargetLease {
    readonly target: AirPooledRenderTarget;
    release(): void;
}

export interface AirRenderTargetPoolStats {
    readonly active: number;
    readonly idle: number;
    readonly created: number;
    readonly reused: number;
    readonly disposed: boolean;
}

interface Slot {
    target: AirRenderTarget;
    options: AirRenderTargetOptions;
}

// Compare exact descriptors including explicit undefined and unknown fields.
// A cache hit must never let an invalid request skip AirRenderTarget validation.
function compatible(a: AirRenderTargetOptions, b: AirRenderTargetOptions): boolean {
    const keys = Object.keys(a) as (keyof AirRenderTargetOptions)[];
    return (
        keys.length === Object.keys(b).length &&
        keys.every(
            (key) =>
                Object.prototype.hasOwnProperty.call(b, key) &&
                (key === 'width' || key === 'height' || a[key] === b[key]),
        )
    );
}

/** A WebGL2 target pool scoped to one active app. Dispose before closing the app. */
export class AirRenderTargetPool {
    private readonly idle: Slot[] = [];
    private readonly active = new Set<Slot>();
    private disposed = false;
    private created = 0;
    private reused = 0;

    constructor(private readonly maxIdle = 16) {
        if (!Number.isSafeInteger(maxIdle) || maxIdle < 0) {
            throw new RangeError('AIR_E_TARGET_POOL_LIMIT: maxIdle must be a non-negative integer');
        }
    }

    get stats(): AirRenderTargetPoolStats {
        return {
            active: this.active.size,
            idle: this.idle.length,
            created: this.created,
            reused: this.reused,
            disposed: this.disposed,
        };
    }

    acquire(options: AirRenderTargetOptions): AirRenderTargetLease {
        if (this.disposed) throw new Error('AIR_E_TARGET_POOL_DISPOSED');
        const request = { ...options };
        // Prefer exact sizes to avoid ping-pong allocations when two views share a pool.
        let index = -1;
        for (let i = this.idle.length - 1; i >= 0; --i) {
            const previous = this.idle[i].options;
            if (!compatible(previous, request)) continue;
            index = i;
            if (previous.width === request.width && previous.height === request.height) break;
        }
        let slot: Slot;
        if (index < 0) {
            slot = { target: createAirRenderTarget(request), options: request };
            this.created++;
        } else {
            slot = this.idle[index];
            // resize() validates and allocates before replacing the old framebuffer.
            // Keep this slot in the idle list until allocation succeeds.
            slot.target.resize(request.width, request.height);
            slot.options = request;
            this.idle.splice(index, 1);
            this.reused++;
        }
        this.active.add(slot);
        let released = false;
        const current = () => {
            if (released || this.disposed) throw new Error('AIR_E_TARGET_LEASE_RELEASED');
            return slot.target;
        };
        const target: AirPooledRenderTarget = {
            get info() {
                return current().info;
            },
            get renderTexture() {
                return current().renderTexture;
            },
            get texture() {
                return current().texture;
            },
            get depthTexture() {
                return current().depthTexture;
            },
            readColor: (region) => current().readColor(region),
            resolve: () => current().resolve(),
        };
        return {
            target,
            release: () => {
                if (released) return;
                released = true;
                if (!this.active.delete(slot)) return;
                this.idle.push(slot);
                if (this.idle.length > this.maxIdle) this.idle.shift()!.target.dispose();
            },
        };
    }

    /** Free cached framebuffers while preserving all outstanding borrows. */
    trim(): void {
        while (this.idle.length) this.idle.pop()!.target.dispose();
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        for (const slot of this.active) slot.target.dispose();
        this.active.clear();
        this.trim();
    }
}

export function createAirRenderTargetPool(maxIdle?: number): AirRenderTargetPool {
    return new AirRenderTargetPool(maxIdle);
}
