import type { Touch } from './types';

type Take = (ids: readonly number[]) => readonly Touch[];
type Listener = (touches: readonly Touch[]) => void;
export const transitionTouchSources = new WeakMap<HTMLCanvasElement, Take>();
export const transitionActionListeners = new Set<Listener>();
let uiListener: Listener | undefined;

export function registerTransitionTouchUI (listener: Listener): void {
    uiListener = listener;
}

export function retireTransitionTouches (canvas: HTMLCanvasElement, changed?: TouchList): void {
    const take = transitionTouchSources.get(canvas);
    if (!take || !changed) return;
    const touches = take(Array.from(changed, (t) => t.identifier));
    if (!touches.length) return;
    // Clear physical ownership and action state before application callbacks.
    for (const listener of transitionActionListeners) listener(touches);
    uiListener?.(touches);
}
