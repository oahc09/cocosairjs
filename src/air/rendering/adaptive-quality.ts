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
import { DrawTimer } from './draw-timer';

export interface AirAdaptiveQualityOptions {
    targetFPS?: number;
    minScale?: number;
    step?: number;
    /** Number of successful GPU measurements in a decision window. */
    samples?: number;
}

export interface AirAdaptiveQualityInfo {
    readonly gpuMs: number | null;
    readonly measurements: number;
    readonly adjustments: number;
    readonly reasons: readonly string[];
}

/** Decisions are applied only before a new frame, never inside a query callback. */
export class AdaptiveQuality {
    private readonly timer: DrawTimer;
    private readonly times: number[] = [];
    private readonly budget: number;
    private readonly floor: number;
    private readonly step: number;
    private readonly samples: number;
    private gpuMs: number | null = null;
    private measurements = 0;
    private adjustments = 0;
    private generation = 0;
    private headroom = false;
    constructor(gl: WebGL2RenderingContext | undefined, options: AirAdaptiveQualityOptions) {
        const { targetFPS = 60, minScale = 0.5, step = 0.1, samples = 30 } = options;
        if (
            ![targetFPS, minScale, step].every((v) => Number.isFinite(v) && v > 0) ||
            minScale > 1 ||
            step > 1 ||
            !Number.isInteger(samples) ||
            samples < 3 ||
            samples > 600
        )
            throw new RangeError('Invalid adaptive quality options');
        this.timer = new DrawTimer(gl);
        this.budget = 1000 / targetFPS;
        this.floor = minScale;
        this.step = step;
        this.samples = samples;
    }

    get info(): AirAdaptiveQualityInfo {
        return {
            gpuMs: this.gpuMs,
            measurements: this.measurements,
            adjustments: this.adjustments,
            reasons: [...this.timer.reasons],
        };
    }

    begin = (): void => {
        this.timer.begin();
    };
    end = (): void => {
        const generation = this.generation;
        this.timer.end((ms) => {
            if (generation !== this.generation) return;
            this.measurements++;
            if (this.times.length < this.samples) this.times.push(ms);
        });
    };

    reset(): void {
        this.generation++;
        this.times.length = 0;
        this.headroom = false;
        this.timer.dispose();
    }

    update(scale: number, limit: number, apply: (next: number) => void): void {
        if (this.times.length < this.samples) return;
        this.times.sort((a, b) => a - b);
        const median = (this.gpuMs = this.times[Math.floor(this.times.length / 2)]);
        this.times.length = 0;
        let next = scale;
        if (median > this.budget * 1.08) next = Math.max(Math.min(scale, this.floor), scale - this.step);
        else if (median < this.budget * 0.75 && this.headroom) next = Math.min(limit, scale + this.step);
        this.headroom = median < this.budget * 0.75;
        if (Math.abs(next - scale) < 1e-6) return;
        apply(next);
        this.adjustments++;
        this.reset();
    }
}
