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
import { AirActionError, forgetInterruptedActionSource } from './action-state';
import type { AirActionSource, AirActionState } from './action-state';

/** Standard Gamepad mapping only. Unknown layouts are not guessed. */
export interface AirGamepadBinding {
    readonly action: string;
    readonly control: 'button' | 'axis';
    readonly index: number;
    /** Restrict to a browser slot, otherwise all standard controllers. */
    readonly slot?: number;
    /** Axial dead zone, rescaled to the full remaining range. */
    readonly deadZone?: number;
    /** Button activation threshold. */
    readonly threshold?: number;
    /** Signed multiplier for an axis action driven by a button or axis. */
    readonly scale?: number;
}

export interface AirGamepadActionOptions {
    readonly state: AirActionState;
    readonly contexts: Readonly<Record<string, readonly AirGamepadBinding[]>>;
    readonly context: string;
    /** Injection for deterministic tests; defaults to navigator.getGamepads(). */
    readonly getGamepads?: () => readonly (Gamepad | null)[];
    /** Optional admission check, for example a session gate. */
    readonly active?: () => boolean;
}

export interface AirGamepadActionInput {
    readonly context: string;
    /** Call immediately before the business tick consumes state. */
    sample(): void;
    setContext(name: string): void;
    rebind(context: string, action: string, bindings: readonly AirGamepadBinding[]): void;
    /** Clear only this adapter's contributions, without synthetic gameplay edges. */
    suspend(): void;
    resume(): void;
    /** Detect capability only; does not trigger vibration. */
    supportsDualRumble(slot: number): boolean;
    dispose(): void;
}

type Binding = Readonly<Required<Pick<AirGamepadBinding, 'action' | 'control' | 'index' | 'deadZone' | 'threshold' | 'scale'>> & Pick<AirGamepadBinding, 'slot'>>;
type ControlState = { source: AirActionSource; action: string; armed: boolean };
let nextAdapter = 0;

function invalid(message: string): never {
    throw new AirActionError('AIR_E_INVALID_SOURCE', message);
}

function bounded(value: number, min: number, max: number, name: string): number {
    if (!Number.isFinite(value) || value < min || value > max) invalid(name);
    return value;
}

/**
 * Explicitly sampled standard controller adapter for the existing action reducer.
 * Gamepad contributions use the manual backend with private, per-adapter source
 * identities. Keyboard, pointer and HUD contributions remain independent.
 * A new slot, context or focus epoch must observe neutral before arming a control.
 */
export function createGamepadActionInput(options: AirGamepadActionOptions): AirGamepadActionInput {
    const { state } = options;
    const id = ++nextAdapter;
    const contexts = new Map<string, readonly Binding[]>();
    const controls = new Map<string, ControlState>();
    const provider = options.getGamepads ?? (() => (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []));
    let context = options.context;
    let disposed = false;
    let suspended = false;

    const validate = (bindings: readonly AirGamepadBinding[]): readonly Binding[] => {
        const result: Binding[] = [];
        for (const item of bindings) {
            const { action, control, index, slot } = item;
            if (!state.actions.includes(action)) invalid('unknown action: ' + action);
            if (control !== 'button' && control !== 'axis') invalid('invalid gamepad control');
            if (!Number.isInteger(index) || index < 0 || index > (control === 'button' ? 16 : 3)) invalid('invalid standard control index');
            if (slot !== undefined && (!Number.isInteger(slot) || slot < 0)) invalid('invalid gamepad slot');
            if (control === 'axis' && state.mode(action) !== 'axis') invalid('axis control requires an axis action');
            const deadZone = bounded(item.deadZone ?? 0.15, 0, 0.99, 'invalid dead zone');
            const threshold = bounded(item.threshold ?? 0.5, 0.01, 1, 'invalid threshold');
            const scale = bounded(item.scale ?? 1, -1, 1, 'invalid scale');
            if (result.some(b => b.control === control && b.index === index && (b.slot === undefined || slot === undefined || b.slot === slot))) {
                invalid('conflicting gamepad control in one context');
            }
            result.push(Object.freeze({ action, control, index, slot, deadZone, threshold, scale }));
        }
        return Object.freeze(result);
    };
    for (const [name, bindings] of Object.entries(options.contexts)) {
        if (!name) invalid('empty context');
        contexts.set(name, validate(bindings));
    }
    if (!contexts.has(context)) invalid('unknown context: ' + context);

    const ensureLive = (): void => {
        if (disposed) throw new AirActionError('AIR_E_DISPOSED', 'gamepad action input disposed');
    };
    const clear = (): void => {
        for (const control of controls.values()) forgetInterruptedActionSource(state, control.source);
        controls.clear();
    };
    const suspend = (): void => {
        if (disposed) return;
        suspended = true;
        clear();
    };
    const visible = (): boolean => typeof document === 'undefined' || !document.hidden;
    const onDeviceChange = (event: GamepadEvent): void => {
        // An observed event can separate two occupants even between sample calls.
        const prefix = event.gamepad.index + ':';
        for (const [key, control] of controls) {
            if (key.startsWith(prefix)) {
                forgetInterruptedActionSource(state, control.source);
                controls.delete(key);
            }
        }
    };
    const onBlur = (): void => suspend();
    const onVisibility = (): void => { if (!visible()) suspend(); };
    if (typeof window !== 'undefined') {
        window.addEventListener('blur', onBlur);
        window.addEventListener('gamepadconnected', onDeviceChange);
        window.addEventListener('gamepaddisconnected', onDeviceChange);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    const read = (): readonly (Gamepad | null)[] => {
        try { return provider(); } catch { return []; } // permission policy or unavailable hardware
    };
    const clamp = (x: number): number => Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;

    return {
        get context() { return context; },
        sample() {
            ensureLive();
            if (suspended || !visible() || options.active?.() === false) { clear(); return; }
            const bindings = contexts.get(context)!;
            const seen = new Set<string>();
            const pads = new Set<number>();
            for (const pad of read()) {
                if (!pad || !pad.connected || pad.mapping !== 'standard' || !Number.isInteger(pad.index) || pad.index < 0 || pads.has(pad.index)) continue;
                pads.add(pad.index);
                bindings.forEach((binding, i) => {
                    if (binding.slot !== undefined && binding.slot !== pad.index) return;
                    const key = pad.index + ':' + i;
                    seen.add(key);
                    let value: number;
                    if (binding.control === 'button') {
                        value = clamp(pad.buttons[binding.index]?.value ?? 0) >= binding.threshold ? 1 : 0;
                    } else {
                        const raw = clamp(pad.axes[binding.index] ?? 0);
                        value = Math.abs(raw) <= binding.deadZone ? 0 : Math.sign(raw) * (Math.abs(raw) - binding.deadZone) / (1 - binding.deadZone);
                    }
                    let entry = controls.get(key);
                    if (!entry) {
                        entry = { source: { backend: 'manual', physicalCode: 'air-gamepad:' + id + ':' + key }, action: binding.action, armed: false };
                        controls.set(key, entry);
                    }
                    if (!entry.armed) {
                        if (value === 0) entry.armed = true;
                        return;
                    }
                    if (state.mode(binding.action) === 'axis') {
                        state.setAxis(binding.action, entry.source, value * binding.scale);
                    } else if (value !== 0) {
                        state.press(binding.action, entry.source);
                    } else {
                        state.release(binding.action, entry.source);
                    }
                });
            }
            for (const [key, entry] of controls) {
                if (!seen.has(key)) {
                    forgetInterruptedActionSource(state, entry.source);
                    controls.delete(key);
                }
            }
        },
        setContext(name) {
            ensureLive();
            if (!contexts.has(name)) invalid('unknown context: ' + name);
            if (name === context) return;
            clear();
            context = name;
        },
        rebind(name, action, bindings) {
            ensureLive();
            const previous = contexts.get(name);
            if (!previous || !state.actions.includes(action) || bindings.some(b => b.action !== action)) invalid('invalid rebind target');
            // Validate fully before committing anything; a rejected conflict does not alter live input.
            const replacement = validate([...previous.filter(b => b.action !== action), ...bindings]);
            if (name === context) clear();
            contexts.set(name, replacement);
        },
        suspend,
        resume() { ensureLive(); clear(); suspended = false; },
        supportsDualRumble(slot) {
            ensureLive();
            const pad = read().find(p => p?.index === slot && p.connected && p.mapping === 'standard');
            // TS 4.9 DOM declarations omit the newer vibrationActuator/effects surface.
            const actuator = (pad as (Gamepad & { vibrationActuator?: {
                playEffect?: unknown; effects?: readonly string[]; type?: string;
            } }) | undefined)?.vibrationActuator;
            return typeof actuator?.playEffect === 'function'
                && (actuator.effects ? actuator.effects.includes('dual-rumble') : actuator.type === 'dual-rumble');
        },
        dispose() {
            if (disposed) return;
            clear();
            disposed = true;
            if (typeof window !== 'undefined') {
                window.removeEventListener('blur', onBlur);
                window.removeEventListener('gamepadconnected', onDeviceChange);
                window.removeEventListener('gamepaddisconnected', onDeviceChange);
            }
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        },
    };
}
