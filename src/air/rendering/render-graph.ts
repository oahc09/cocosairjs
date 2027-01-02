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

import type { AirRenderTargetOptions } from './render-target';
import { AirPooledRenderTarget, AirRenderTargetLease, AirRenderTargetPool } from './render-target-pool';

export interface AirRenderPassContext {
    /** Write the entire target before returning. */
    readonly output: AirPooledRenderTarget;
    /** Only declared dependencies may be sampled, and only during this callback. */
    read(name: string): AirPooledRenderTarget;
}

export interface AirRenderGraphPass {
    /** Unique output name. Dependencies may be registered in any order. */
    readonly name: string;
    readonly reads?: readonly string[];
    /** Width and height come from execute(); scale is relative to that reference size. */
    readonly target?: Omit<AirRenderTargetOptions, 'width' | 'height'>;
    /** Submit synchronous WebGL2 work. Deferred camera draws are not supported. */
    execute(context: AirRenderPassContext): void;
}

export interface AirRenderGraphPlan {
    readonly order: readonly string[];
    readonly culled: readonly string[];
    readonly outputs: readonly string[];
}

interface Step {
    pass: AirRenderGraphPass;
    release: string[];
}

function fail(message: string): never {
    throw new Error('[AIR_E_RENDER_GRAPH] ' + message);
}

/**
 * An offscreen graph for synchronous, immediate passes. Capture external inputs
 * in the pass callback. Each pass writes one target and is culled unless a
 * requested output depends on it. User-supplied pools remain caller-owned.
 */
export class AirRenderGraph {
    private readonly pool: AirRenderTargetPool;
    private readonly ownsPool: boolean;
    private readonly passes = new Map<string, AirRenderGraphPass>();
    private readonly live = new Map<string, AirRenderTargetLease>();
    private steps: Step[] | null = null;
    private compiled: AirRenderGraphPlan | null = null;
    private running = false;
    private disposed = false;

    constructor(pool?: AirRenderTargetPool) {
        this.pool = pool ?? new AirRenderTargetPool();
        this.ownsPool = !pool;
    }

    get plan(): AirRenderGraphPlan | null {
        return this.compiled;
    }

    get stats() {
        return this.pool.stats;
    }

    private assertIdle(): void {
        if (this.disposed) fail('graph is disposed');
        if (this.running) fail('graph is already executing');
    }

    private releaseAll(): void {
        for (const lease of this.live.values()) lease.release();
        this.live.clear();
    }

    addPass(pass: AirRenderGraphPass): this {
        this.assertIdle();
        if (typeof pass?.name !== 'string' || !pass.name.trim() || typeof pass.execute !== 'function')
            fail('provide a non-empty name and an execute callback');
        if (this.passes.has(pass.name)) fail('duplicate pass ' + pass.name);
        if (pass.reads !== undefined && !Array.isArray(pass.reads)) fail('invalid reads for ' + pass.name);
        const reads = [...new Set(pass.reads)];
        if (reads.some((name) => typeof name !== 'string' || !name.trim())) fail('invalid input for ' + pass.name);
        const target = { ...pass.target };
        if ('width' in target || 'height' in target) fail('set dimensions through execute()');
        this.passes.set(pass.name, { name: pass.name, target, reads, execute: pass.execute.bind(pass) });
        this.steps = this.compiled = null;
        this.releaseAll();
        return this;
    }

    /** Validate the whole graph, then retain only the requested dependency closure. */
    compile(outputs: readonly string[]): this {
        this.assertIdle();
        if (!Array.isArray(outputs) || !outputs.length) fail('at least one output is required');
        const roots = new Set<string>(outputs);
        const visiting = new Set<string>();
        const sorted = new Set<string>();
        const visit = (name: string): void => {
            if (sorted.has(name)) return;
            const pass = this.passes.get(name);
            if (!pass) fail('missing pass ' + name);
            if (visiting.has(name)) fail('dependency cycle at ' + name);
            visiting.add(name);
            pass.reads!.forEach(visit);
            visiting.delete(name);
            sorted.add(name);
        };
        roots.forEach(visit);
        const order = [...sorted];
        this.passes.forEach((_, name) => visit(name));
        const culled = [...sorted].slice(order.length);

        const steps = order.map((name): Step => ({ pass: this.passes.get(name)!, release: [] }));
        const lastUse = new Map<string, Step>();
        for (const step of steps) {
            for (const name of step.pass.reads!) if (!roots.has(name)) lastUse.set(name, step);
        }
        for (const [name, step] of lastUse) step.release.push(name);
        this.releaseAll();
        this.steps = steps;
        this.compiled = Object.freeze({
            order: Object.freeze(order),
            outputs: Object.freeze([...roots]),
            culled: Object.freeze(culled),
        });
        return this;
    }

    execute(width: number, height: number): void {
        this.assertIdle();
        if (!this.steps) fail('compile the graph before executing');
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0)
            fail('width and height must be positive integer backing-pixel dimensions');
        this.running = true;
        try {
            this.releaseAll();
            for (const { pass, release } of this.steps) {
                const lease = this.pool.acquire({ ...pass.target, width, height });
                this.live.set(pass.name, lease);
                let active = true;
                try {
                    const result: unknown = pass.execute({
                        output: lease.target,
                        read: (name) => {
                            if (!active || !pass.reads!.includes(name)) fail(pass.name + ' cannot read ' + name);
                            return this.live.get(name)!.target;
                        },
                    });
                    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
                        Promise.resolve(result).catch(() => {});
                        fail(pass.name + ' must submit synchronously');
                    }
                } finally {
                    active = false;
                }
                if (lease.target.info.resolveRequired || pass.target?.colorMipmaps) lease.target.resolve();
                for (const name of release) {
                    this.live.get(name)!.release();
                    this.live.delete(name);
                }
            }
        } catch (error) {
            this.releaseAll();
            throw error;
        } finally {
            this.running = false;
        }
    }

    /** Valid until the next execute, successful graph edit, recompile, or dispose. */
    output(name: string): AirPooledRenderTarget {
        this.assertIdle();
        const lease = this.live.get(name);
        if (!lease) fail('no completed output named ' + name);
        return lease.target;
    }

    dispose(): void {
        if (this.disposed) return;
        this.assertIdle();
        this.disposed = true;
        this.releaseAll();
        this.passes.clear();
        this.steps = this.compiled = null;
        if (this.ownsPool) this.pool.dispose();
    }
}

export function createAirRenderGraph(pool?: AirRenderTargetPool): AirRenderGraph {
    return new AirRenderGraph(pool);
}
