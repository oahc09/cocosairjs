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
import { Button } from '../../cocos/ui/button';
import { isValid } from '../../cocos/core/data/object';
import type { AirActionTick } from './action-state';

/** An existing native Button and one logical command, owned by this menu. */
export interface AirMenuItem {
    readonly id: string;
    readonly button: Button;
    readonly activate: () => void;
}
export interface AirMenuLayer {
    readonly id: string;
    readonly items: readonly AirMenuItem[];
    readonly initial?: string;
    readonly fallback?: string;
    readonly back?: () => void;
}
export interface AirMenuFocusOptions {
    readonly focusChanged: (item: AirMenuItem | null, layerId: string | null) => void;
    readonly actions?: Partial<{ previous: string; next: string; confirm: string; back: string }>;
}
interface LayerState {
    definition: AirMenuLayer;
    focused: string | null;
    listeners: Array<() => void>;
}
export interface AirMenuFocus {
    readonly layerId: string | null;
    readonly focusedId: string | null;
    open(layer: AirMenuLayer): void;
    replace(layer: AirMenuLayer): void;
    close(): void;
    refresh(): void;
    consume(tick: AirActionTick): void;
    dispose(): void;
}
function eligible(item: AirMenuItem): boolean {
    return isValid(item.button, true) && isValid(item.button.node, true)
        && item.button.node.activeInHierarchy && item.button.enabledInHierarchy && item.button.interactable;
}

/**
 * Linear focus navigation over native controls, with a stack for modal menus.
 * The caller supplies one activate callback for both native pointer click and
 * action confirmation, and renders the focus indicator in focusChanged.
 */
export function createMenuFocus(options: AirMenuFocusOptions): AirMenuFocus {
    const layers: LayerState[] = [];
    const actions = { previous: 'previous', next: 'next', confirm: 'confirm', back: 'back', ...options.actions };
    if (new Set(Object.values(actions)).size !== 4 || Object.values(actions).some(a => !a)) throw new Error('menu actions must be distinct and nonempty');
    let disposed = false;
    const top = (): LayerState | undefined => layers[layers.length - 1];
    const checkLive = (): void => { if (disposed) throw new Error('menu focus disposed'); };
    const normalized = (layer: AirMenuLayer, replacing?: LayerState): AirMenuLayer => {
        if (!layer.id || layers.some(l => l !== replacing && l.definition.id === layer.id)) throw new Error('duplicate menu layer');
        const ids = new Set<string>();
        const buttons = new Set<Button>();
        for (const it of layer.items) {
            if (!it.id || ids.has(it.id) || buttons.has(it.button)) throw new Error('duplicate menu item');
            if (layers.some(l => l !== replacing && l.definition.items.some(other => other.button === it.button))) throw new Error('button already owned by another layer');
            ids.add(it.id);
            buttons.add(it.button);
        }
        return Object.freeze({ ...layer, items: Object.freeze(layer.items.map(it => Object.freeze({ ...it }))) });
    };
    const choose = (layer: LayerState, id: string | null): AirMenuItem | null => {
        const items = layer.definition.items;
        for (const preferred of [id, layer.definition.fallback, layer.definition.initial]) {
            const found = items.find(item => item.id === preferred && eligible(item));
            if (found) return found;
        }
        return items.find(eligible) ?? null;
    };
    const focus = (layer: LayerState | undefined, preferred: string | null = null): void => {
        if (!layer) { options.focusChanged(null, null); return; }
        const item = choose(layer, preferred);
        layer.focused = item?.id ?? null;
        options.focusChanged(item, layer.definition.id);
    };
    const unbind = (layer: LayerState): void => {
        for (const off of layer.listeners) off();
        layer.listeners.length = 0;
    };
    const activate = (layer: LayerState, item: AirMenuItem): void => {
        if (disposed || top() !== layer || !eligible(item)) return;
        // Pointer and action confirmation share this single command. The native
        // Button click is never synthesized by an action or re-emitted here.
        const definition = layer.definition;
        focus(layer, item.id);
        // A focus observer can replace the commands on this same layer.
        if (top() === layer && layer.definition === definition && eligible(item)) item.activate();
    };
    const bind = (layer: LayerState): void => {
        for (const item of layer.definition.items) {
            const node = item.button.node;
            if (!isValid(node, true)) continue;
            const click = (): void => activate(layer, item);
            node.on(Button.EventType.CLICK, click);
            layer.listeners.push(() => { if (isValid(node, true)) node.off(Button.EventType.CLICK, click); });
        }
    };
    const navigate = (layer: LayerState, step: number): void => {
        const items = layer.definition.items.filter(eligible);
        if (!items.length) { focus(layer); return; }
        const index = items.findIndex(it => it.id === layer.focused);
        const next = index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length;
        focus(layer, items[next].id);
    };

    return {
        get layerId() { return top()?.definition.id ?? null; },
        get focusedId() { return top()?.focused ?? null; },
        open(layer) {
            checkLive();
            const next: LayerState = { definition: normalized(layer), focused: null, listeners: [] };
            layers.push(next);
            bind(next);
            focus(next, next.definition.initial ?? null);
        },
        replace(layer) {
            checkLive();
            const existing = layers.find(l => l.definition.id === layer.id);
            if (!existing) throw new Error('unknown menu layer');
            const next = normalized(layer, existing);
            unbind(existing);
            existing.definition = next;
            bind(existing);
            if (top() === existing) focus(existing, existing.focused);
        },
        close() {
            checkLive();
            const old = layers.pop();
            if (old) unbind(old);
            const current = top();
            focus(current, current?.focused ?? null);
        },
        refresh() {
            checkLive();
            const current = top();
            focus(current, current?.focused ?? null);
        },
        consume(tick) {
            checkLive();
            const current = top();
            if (!current) return;
            // One logical command per consumed tick. Pointer ownership is the
            // existing native Button, not a duplicate mapped action.
            for (const edge of tick.transitions) {
                if (edge.kind !== 'press' || edge.source.pointerId !== undefined) continue;
                if (edge.action === actions.previous) { navigate(current, -1); return; }
                if (edge.action === actions.next) { navigate(current, 1); return; }
                if (edge.action === actions.back) {
                    if (current.definition.back) current.definition.back();
                    else if (layers.length > 1) this.close();
                    return;
                }
                if (edge.action === actions.confirm) {
                    const item = current.definition.items.find(it => it.id === current.focused && eligible(it));
                    // A button invalidated since focus was shown must not activate
                    // a newly selected fallback on the same Confirm.
                    if (item) activate(current, item);
                    else focus(current, current.focused);
                    return;
                }
            }
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const layer of layers) unbind(layer);
            layers.length = 0;
            focus(undefined);
        },
    };
}
