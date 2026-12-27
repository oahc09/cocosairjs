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
/**
 * Cocos Air — 扁平动画轨道（D10-03 原型，opt-in）。
 *
 * 审计结论（2026-12-12）：原生 KeyframeCurve 的时间是 number[]，值是每关键帧
 * 一个对象（RealKeyframeValue 含 value/左右切线/权重/flags，QuatTrack 每帧一个
 * Quat 对象）；glTF 导入逐分量逐帧建对象（realKeys）。大批量角色/长动画下对象
 * 膨胀真实存在，但原生曲线同时承担编辑可变性、序列化与 easing 语义，不能直接
 * 替换。本模块是导入后编译的不可变 SoA 快照：时间/值/切线为 Float32Array，
 * 插值模式为 Uint8Array，采样写入调用方提供的 out 数组、零分配；编辑仍走原生
 * 曲线，改完以 generation 递增重新编译，旧快照显式失效。事件/对象轨道不进
 * 本模块，保留原语义（事件仅提供扁平时间表 + 每实例游标）。
 *
 * 语义与原生/glTF 对齐：STEP 取段首值；LINEAR 分量插值；CUBIC 为 glTF
 * CUBICSPLINE 的分量 Hermite（切线乘 dt），四元数 cubic 后归一化（与
 * sampleCubicQuaternion 一致）；四元数 linear 为最短弧 slerp 并归一化。
 * 重复时间戳：精确命中时最后一帧胜出，零宽段不参与插值。采样时间在范围外
 * clamp 到端点（循环/倒放由游标层处理）。
 */

// @air-element none:AirFlatTrack —— 原生曲线为对象数组且承担编辑/序列化语义；AIR 自持导入后扁平快照与无分配采样
export type AirFlatInterpolation = 'step' | 'linear' | 'cubic';

const MODE_STEP = 0;
const MODE_LINEAR = 1;
const MODE_CUBIC = 2;

export interface AirFlatTrackSource {
    /** 非递减关键帧时间（秒），允许重复。 */
    times: ArrayLike<number>;
    /** 每帧 components 个分量，行优先。 */
    values: ArrayLike<number>;
    components: number;
    /** 全轨统一插值，或逐帧模式（取段首帧模式，与原生一致）。默认 linear。 */
    interpolation?: AirFlatInterpolation | readonly AirFlatInterpolation[];
    /** CUBIC 入切线，布局同 values；缺省为 0。 */
    inTangents?: ArrayLike<number>;
    /** CUBIC 出切线，布局同 values；缺省为 0。 */
    outTangents?: ArrayLike<number>;
    /** 编译来源 generation；编辑后递增，旧快照据此判定失效。 */
    generation?: number;
}

const modeCode = (mode: AirFlatInterpolation): number => {
    if (mode === 'step') return MODE_STEP;
    if (mode === 'linear') return MODE_LINEAR;
    if (mode === 'cubic') return MODE_CUBIC;
    throw new Error(`AirFlatTrack: unknown interpolation ${String(mode)}`);
};

export class AirFlatTrack {
    public readonly times: Float32Array;
    public readonly values: Float32Array;
    public readonly inTangents: Float32Array | null;
    public readonly outTangents: Float32Array | null;
    public readonly modes: Uint8Array;
    public readonly components: number;
    public readonly generation: number;

    constructor(source: AirFlatTrackSource) {
        const { times, values, components } = source;
        if (!Number.isInteger(components) || components <= 0) {
            throw new Error(`AirFlatTrack: components must be a positive integer, got ${components}`);
        }
        if (times.length === 0) {
            throw new Error('AirFlatTrack: at least one keyframe is required');
        }
        if (values.length !== times.length * components) {
            throw new Error(
                `AirFlatTrack: values length ${values.length} != keys ${times.length} * components ${components}`,
            );
        }
        this.times = Float32Array.from(times as ArrayLike<number>);
        for (let i = 0; i < this.times.length; i++) {
            if (!Number.isFinite(this.times[i])) {
                throw new Error(`AirFlatTrack: time[${i}] is not finite`);
            }
            if (i > 0 && this.times[i] < this.times[i - 1]) {
                throw new Error(`AirFlatTrack: times must be non-decreasing (index ${i})`);
            }
        }
        this.values = Float32Array.from(values as ArrayLike<number>);
        const tangent = (input: ArrayLike<number> | undefined, name: string): Float32Array | null => {
            if (input === undefined) return null;
            if (input.length !== values.length) {
                throw new Error(`AirFlatTrack: ${name} length ${input.length} != values length ${values.length}`);
            }
            return Float32Array.from(input as ArrayLike<number>);
        };
        this.inTangents = tangent(source.inTangents, 'inTangents');
        this.outTangents = tangent(source.outTangents, 'outTangents');
        this.modes = new Uint8Array(times.length);
        const interpolation = source.interpolation ?? 'linear';
        if (typeof interpolation === 'string') {
            this.modes.fill(modeCode(interpolation));
        } else {
            if (interpolation.length !== times.length) {
                throw new Error('AirFlatTrack: per-key interpolation length must equal key count');
            }
            interpolation.forEach((mode, i) => {
                this.modes[i] = modeCode(mode);
            });
        }
        this.components = components;
        this.generation = source.generation ?? 0;
    }

    public get keyCount(): number {
        return this.times.length;
    }

    public get duration(): number {
        return this.times[this.times.length - 1] - this.times[0];
    }

    /** SoA 数据总字节数（不含对象头），与对象轨道 retained heap 对照用。 */
    public get byteLength(): number {
        return (
            this.times.byteLength +
            this.values.byteLength +
            this.modes.byteLength +
            (this.inTangents?.byteLength ?? 0) +
            (this.outTangents?.byteLength ?? 0)
        );
    }

    /** 快照是否已因源编辑（generation 递增）失效。 */
    public isStale(currentGeneration: number): boolean {
        return currentGeneration !== this.generation;
    }

    /**
     * 无分配采样：结果写入 out[offset..offset+components)，返回 out。
     * hint 为上次段索引（游标用），顺序播放时避免二分；传 -1 走二分。
     */
    public sample(time: number, out: Float32Array | number[], offset = 0, hint = -1): number {
        const { times, values, components } = this;
        const last = times.length - 1;
        if (time <= times[0]) {
            // 精确命中首个重复时间戳时最后一帧胜出
            let index = 0;
            if (time === times[0]) {
                while (index < last && times[index + 1] === times[0]) index++;
            }
            this.copyKey(index, out, offset);
            return index;
        }
        if (time >= times[last]) {
            this.copyKey(last, out, offset);
            return last;
        }
        let segment = hint;
        if (segment < 0 || segment >= last || time < times[segment] || time >= times[segment + 1]) {
            // upper bound: 第一个 > time 的索引减一，重复时间戳取最后一帧为段首
            let lo = 0;
            let hi = last;
            while (lo < hi) {
                const mid = (lo + hi + 1) >>> 1;
                if (times[mid] <= time) lo = mid;
                else hi = mid - 1;
            }
            segment = lo;
        } else {
            while (segment + 1 < last && times[segment + 1] <= time) segment++;
        }
        const next = segment + 1;
        const dt = times[next] - times[segment];
        const mode = this.modes[segment];
        if (mode === MODE_STEP || dt <= 0) {
            this.copyKey(segment, out, offset);
            return segment;
        }
        const t = (time - times[segment]) / dt;
        const baseA = segment * components;
        const baseB = next * components;
        if (mode === MODE_LINEAR) {
            for (let c = 0; c < components; c++) {
                const a = values[baseA + c];
                out[offset + c] = a + (values[baseB + c] - a) * t;
            }
        } else {
            const t2 = t * t;
            const t3 = t2 * t;
            const h00 = 2 * t3 - 3 * t2 + 1;
            const h10 = t3 - 2 * t2 + t;
            const h01 = -2 * t3 + 3 * t2;
            const h11 = t3 - t2;
            for (let c = 0; c < components; c++) {
                const outTangent = this.outTangents ? this.outTangents[baseA + c] : 0;
                const inTangent = this.inTangents ? this.inTangents[baseB + c] : 0;
                out[offset + c] =
                    h00 * values[baseA + c] + h10 * dt * outTangent + h01 * values[baseB + c] + h11 * dt * inTangent;
            }
        }
        return segment;
    }

    /**
     * 四元数采样（components 必须为 4，xyz w 布局）：linear 最短弧 slerp，
     * cubic 分量 Hermite 后归一化，step 取段首。结果归一化写入 out。
     */
    public sampleQuat(time: number, out: Float32Array | number[], offset = 0, hint = -1): number {
        if (this.components !== 4) {
            throw new Error(`AirFlatTrack.sampleQuat: components must be 4, got ${this.components}`);
        }
        const { times, values } = this;
        const last = times.length - 1;
        const segment = this.sample(time, out, offset, hint);
        const mode = time > times[0] && time < times[last] ? this.modes[segment] : MODE_STEP;
        if (mode === MODE_LINEAR && segment < last) {
            const dt = times[segment + 1] - times[segment];
            if (dt > 0) {
                const t = (time - times[segment]) / dt;
                const baseA = segment * 4;
                const baseB = (segment + 1) * 4;
                let dot = 0;
                for (let c = 0; c < 4; c++) dot += values[baseA + c] * values[baseB + c];
                const sign = dot < 0 ? -1 : 1;
                dot = Math.min(1, Math.abs(dot));
                if (dot > 0.9995) {
                    for (let c = 0; c < 4; c++) {
                        const a = values[baseA + c];
                        out[offset + c] = a + (sign * values[baseB + c] - a) * t;
                    }
                } else {
                    const theta = Math.acos(dot);
                    const sinTheta = Math.sin(theta);
                    const wa = Math.sin((1 - t) * theta) / sinTheta;
                    const wb = (sign * Math.sin(t * theta)) / sinTheta;
                    for (let c = 0; c < 4; c++) {
                        out[offset + c] = wa * values[baseA + c] + wb * values[baseB + c];
                    }
                }
            }
        }
        let length = 0;
        for (let c = 0; c < 4; c++) length += out[offset + c] * out[offset + c];
        length = Math.sqrt(length);
        if (!(length > 1e-12)) {
            throw new Error('AirFlatTrack.sampleQuat: sampled zero quaternion');
        }
        for (let c = 0; c < 4; c++) out[offset + c] /= length;
        return segment;
    }

    private copyKey(index: number, out: Float32Array | number[], offset: number): void {
        const base = index * this.components;
        for (let c = 0; c < this.components; c++) {
            out[offset + c] = this.values[base + c];
        }
    }
}

/** 从原生 RealCurve 形状（keyframes 迭代器）编译快照，不修改源曲线。 */
export function compileAirFlatRealTrack(
    curve: {
        keyframes(): Iterable<
            readonly [
                number,
                {
                    value: number;
                    interpolationMode?: number;
                    leftTangent?: number;
                    rightTangent?: number;
                },
            ]
        >;
    },
    generation = 0,
): AirFlatTrack {
    const times: number[] = [];
    const values: number[] = [];
    const inTangents: number[] = [];
    const outTangents: number[] = [];
    const interpolation: AirFlatInterpolation[] = [];
    // RealInterpolationMode: LINEAR=0, CONSTANT=1, CUBIC=2（与原生枚举一致）
    for (const [time, key] of curve.keyframes()) {
        times.push(time);
        values.push(key.value);
        inTangents.push(key.leftTangent ?? 0);
        outTangents.push(key.rightTangent ?? 0);
        interpolation.push(key.interpolationMode === 1 ? 'step' : key.interpolationMode === 2 ? 'cubic' : 'linear');
    }
    return new AirFlatTrack({ times, values, components: 1, interpolation, inTangents, outTangents, generation });
}

/**
 * 每实例游标：共享不可变轨道，游标/时间/事件状态独立。
 * advance 支持正放、倒放与循环，跨越的事件按方向顺序回调。
 */
export class AirFlatTrackCursor {
    public time: number;
    private segment = -1;
    private previousReverseArrival?: number;
    private eventIndex: number;

    constructor(
        public readonly track: AirFlatTrack,
        private readonly events?: { times: Float32Array; payloads: readonly unknown[] },
        startTime?: number,
    ) {
        this.time = startTime ?? track.times[0];
        this.eventIndex = events ? lowerBound(events.times, this.time) : 0;
    }

    public sample(out: Float32Array | number[], offset = 0): void {
        this.segment = this.track.sample(this.time, out, offset, this.segment);
    }

    public sampleQuat(out: Float32Array | number[], offset = 0): void {
        this.segment = this.track.sampleQuat(this.time, out, offset, this.segment);
    }

    /**
     * 推进 dt（可为负）。loop 时在 [start, end] 内回绕（多次回绕逐圈发事件）；
     * 非 loop 时 clamp 到端点。持续正放使用 (from, to]，持续倒放使用 [to, from)。
     * 首次倒放、换向或回绕到 end 时，保留原有的倒放起点事件。
     */
    public advance(dt: number, loop = false, onEvent?: (payload: unknown, time: number) => void): number {
        const start = this.track.times[0];
        const end = this.track.times[this.track.times.length - 1];
        const span = end - start;
        if (span <= 0 || dt === 0) {
            this.time = Math.min(end, Math.max(start, this.time));
            return this.time;
        }
        let remaining = dt;
        while (remaining !== 0) {
            const target = this.time + remaining;
            if (target >= start && target <= end) {
                this.fireBetween(this.time, target, onEvent);
                this.time = target;
                remaining = 0;
            } else if (!loop) {
                const clamped = target > end ? end : start;
                this.fireBetween(this.time, clamped, onEvent);
                this.time = clamped;
                remaining = 0;
            } else if (target > end) {
                this.fireBetween(this.time, end, onEvent);
                remaining = target - end;
                this.time = start;
                this.eventIndex = 0;
                // 回绕点事件（恰在 start）属于新一圈的起点，不重复触发
                if (this.events) this.eventIndex = upperBound(this.events.times, start);
            } else {
                this.fireBetween(this.time, start, onEvent);
                remaining = target - start;
                this.time = end;
                if (this.events) this.eventIndex = this.events.times.length;
            }
        }
        this.segment = -1;
        return this.time;
    }

    private fireBetween(from: number, to: number, onEvent?: (payload: unknown, time: number) => void): void {
        if (from === to) return;
        // A reverse step owns its arrival. The next step must not replay it.
        // Reversing direction, seeking elsewhere or wrapping to end starts a new leg.
        const includeReverseDeparture = this.previousReverseArrival !== from;
        this.previousReverseArrival = to < from ? to : undefined;
        if (!this.events || !onEvent) return;
        const { times, payloads } = this.events;
        if (to > from) {
            let index = upperBound(times, from);
            while (index < times.length && times[index] <= to) {
                onEvent(payloads[index], times[index]);
                index++;
            }
            this.eventIndex = index;
        } else {
            let index = (includeReverseDeparture ? upperBound(times, from) : lowerBound(times, from)) - 1;
            while (index >= 0 && times[index] >= to) {
                onEvent(payloads[index], times[index]);
                index--;
            }
            this.eventIndex = index + 1;
        }
    }
}

function lowerBound(times: Float32Array, value: number): number {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (times[mid] < value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** 扁平事件表：时间 SoA + 载荷引用数组（对象语义保留，不扁平化载荷）。 */
export function createAirFlatEvents(
    events: readonly { time: number; payload: unknown }[],
): { times: Float32Array; payloads: unknown[] } {
    const sorted = [...events].sort((a, b) => a.time - b.time);
    return {
        times: Float32Array.from(sorted.map((event) => event.time)),
        payloads: sorted.map((event) => event.payload),
    };
}

function upperBound(times: Float32Array, value: number): number {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (times[mid] <= value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}
