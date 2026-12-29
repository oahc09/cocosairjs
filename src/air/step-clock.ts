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
 * Cocos Air — 确定性单时钟测试驱动（W08，Code First 与 Web 可靠性任务清单）。
 *
 * `game.step()` 只做 `director.tick(fixedDT)`，不会先暂停主循环——运行中直接调用等于
 * 真实 rAF 与手动步进双时钟并发（任务书明令禁止）。本封装把三步合同固化：
 *
 *   begin()  — 停真实 pacer；被观察的 Game 使用独占 lease，不等同 application pause
 *   step(dt) — director.tick(dt ?? 1/frameRate)，等待本帧 AFTER_DRAW 后返回；
 *              未处于暂停态调用直接抛错（反双时钟门卫）
 *   end()    — 释放自己的时钟原因；只有没有其他暂停原因才恢复 pacer
 *
 * 未观察路径保留原 game.pause/resume 与 Promise 行为。被观察路径等完整 tick 返回才确认 AFTER_DRAW。
 *
 * 用法（测试/验收页）：
 *   const clock = createStepClock();
 *   clock.begin();
 *   for (let i = 0; i < 60; i++) { await clock.step(); readMidValues(); }
 *   clock.end();
 *
 * 本文件为 Air 原创（上游 cocos4 无同名文件）。
 */

import { game, director, Director } from '../cocos/game';
import { createGameClockClient } from '../cocos/game/game-clock-control';

/** @en Single stepped frame receipt. @zh 一次手动步进的回执。 */
export interface AirStepFrame {
    /** 步进序号（本次 begin() 起）。 */
    step: number;
    /** 本帧 dt（秒）。 */
    dt: number;
    /** AFTER_DRAW 已触发（画面已提交）。 */
    afterDraw: true;
}

/** @en Deterministic single-clock test driver. @zh 确定性单时钟测试驱动句柄。 */
export interface AirStepClock {
    /** 进入手动步进（暂停真实时钟；幂等）。 */
    begin(): void;
    /**
     * @en Advance exactly one frame with the given dt (default 1/frameRate) and wait for
     * its AFTER_DRAW. Throws if the real clock is running (dual-clock guard).
     * @zh 以给定 dt（默认 1/frameRate）精确步进一帧并等待其 AFTER_DRAW。
     * 真实时钟未暂停时抛错（禁止双时钟并发）。
     */
    step(dt?: number): Promise<AirStepFrame>;
    /** 退出手动步进，恢复真实时钟（幂等）。 */
    end(): void;
    readonly stepping: boolean;
    /** Successful frames over the lifetime of this clock, across manual sessions. */
    readonly stepped: number;
}

/** @en Options for [[createStepClock]]. @zh 步进时钟选项。 */
export interface AirStepClockOptions {
    /** 默认帧率（默认 60，步进 dt 缺省值 = 1/frameRate）。 */
    frameRate?: number;
    /** 单步 AFTER_DRAW 等待超时毫秒（默认 2000；超时抛错而非静默成功）。 */
    stepTimeoutMs?: number;
}

/**
 * @en Create a deterministic single-clock test driver bound to the running game.
 * @zh 创建绑定当前 game 的确定性单时钟测试驱动。
 */
export function createStepClock (options: AirStepClockOptions = {}): AirStepClock {
    const frameRate = options.frameRate ?? 60;
    const stepTimeoutMs = options.stepTimeoutMs ?? 2000;
    let stepping = false;
    let stepped = 0;
    let sessionStart = 0;
    let pending = false;
    const control = createGameClockClient(game);

    function assertPaused (): void {
        const paused = (game as unknown as { _paused?: boolean })._paused;
        if (paused !== true) {
            throw new Error(
                '[cocosair] step(): real clock is running — call begin() (game.pause()) first.'
                + ' Running rAF and manual stepping at the same time is forbidden (dual clock).');
        }
    }

    return {
        get stepping () { return stepping; },
        get stepped () { return stepped; },
        begin (): void {
            const owned = control.owned();
            if (pending) { throw new Error('[cocosair] begin(): a step is still pending.'); }
            if (stepping) {
                if (owned) { control.begin(); }
                return;
            }
            if (!control.begin()) { game.pause(); }
            sessionStart = stepped;
            stepping = true;
        },
        step (dt: number = 1 / frameRate): Promise<AirStepFrame> {
            // Admission precedes local stale/parallel rejection; no paused-owner escape.
            const owned = control.owned();
            if (!owned) {
                // Original no-observer Promise ordering is deliberately unchanged, except
                // that a nested/parallel step is rejected like the owned path: without
                // this guard a frame callback calling step() re-entered director.tick,
                // advancing extra frames under duplicate step numbers.
                assertPaused();
                if (pending) { throw new Error('[cocosair] step(): a step is still pending.'); }
                pending = true;
                const index = stepped + 1;
                return new Promise<AirStepFrame>((resolve, reject) => {
                    let drew = false;
                    const timer = setTimeout(() => {
                        director.off(Director.EVENT_AFTER_DRAW, onLegacyDraw);
                        pending = false;
                        reject(new Error(`[cocosair] step(): no AFTER_DRAW within ${stepTimeoutMs}ms`));
                    }, stepTimeoutMs);
                    function onLegacyDraw (): void {
                        director.off(Director.EVENT_AFTER_DRAW, onLegacyDraw);
                        clearTimeout(timer);
                        drew = true;
                        // A draw arriving after tick returned (late frame) also ends the step.
                        if (!ticking) { pending = false; }
                        stepped = index;
                        resolve({ step: index - sessionStart, dt, afterDraw: true });
                    }
                    director.on(Director.EVENT_AFTER_DRAW, onLegacyDraw);
                    let ticking = true;
                    try {
                        director.tick(dt);
                    } catch (error) {
                        director.off(Director.EVENT_AFTER_DRAW, onLegacyDraw);
                        clearTimeout(timer);
                        pending = false;
                        reject(error);
                    } finally {
                        ticking = false;
                        // Pending covers the whole tick, not just until AFTER_DRAW, so a
                        // step nested in an AFTER_DRAW/END_FRAME callback is still rejected.
                        if (drew) { pending = false; }
                    }
                });
            }
            if (pending) { throw new Error('[cocosair] step(): a step is still pending.'); }
            const index = stepped + 1;
            pending = true;
            const promise = new Promise<AirStepFrame>((resolve, reject) => {
                let timer: ReturnType<typeof setTimeout> | undefined;
                let listening = false, drew = false, returned = false, settled = false, ticking = false;
                const finish = (failed: boolean, error?: unknown): void => {
                    if (settled) { return; }
                    settled = true;
                    // Independent cleanup; preserve the first thrown value, including undefined.
                    if (timer !== undefined) {
                        try { clearTimeout(timer); } catch (cleanup) { if (!failed) { failed = true; error = cleanup; } }
                        timer = undefined;
                    }
                    if (listening) {
                        try { director.off(Director.EVENT_AFTER_DRAW, onDraw); }
                        catch (cleanup) { if (!failed) { failed = true; error = cleanup; } }
                        listening = false;
                    }
                    if (failed) { reject(error); }
                    else { stepped = index; resolve({ step: index - sessionStart, dt, afterDraw: true }); }
                };
                function onDraw (): void {
                    if (ticking) { drew = true; }
                }
                try {
                    timer = setTimeout(() => finish(true,
                        new Error(`[cocosair] step(): no AFTER_DRAW within ${stepTimeoutMs}ms`)), stepTimeoutMs);
                    // Mark entered before registration so an exceptional partial registration is cleaned.
                    listening = true;
                    director.on(Director.EVENT_AFTER_DRAW, onDraw);
                    ticking = true;
                    try {
                        control.frame(() => director.tick(dt));
                    } finally { ticking = false; }
                    returned = true;
                    // AFTER_DRAW is necessary, not sufficient: END_FRAME and frame disposal returned too.
                    if (returned && drew) { finish(false); }
                } catch (error) { finish(true, error); }
            });
            return promise.then(
                (receipt) => { pending = false; return receipt; },
                (error) => { pending = false; throw error; },
            );
        },
        end (): void {
            const owned = control.owned();
            if (pending) { throw new Error('[cocosair] end(): a step is still pending.'); }
            if (!stepping) {
                if (owned) { control.end(); }
                return;
            }
            if (owned) { control.end(); stepping = false; }
            else { stepping = false; control.end(); game.resume(); }
        },
    };
}
