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
import type { AirGlassLayer, AirGlassSurface, AirGlassSurfaceOptions } from './glass-layer';

type Box = Pick<AirGlassSurfaceOptions, 'x' | 'y' | 'width' | 'height'>;
type Style = Omit<AirGlassSurfaceOptions, keyof Box>;

export interface AirGlassDOMBindingOptions {
    style?: Style;
    /** Follow a different element with the same surface. The fallback uses data-air-glass-lens. */
    travel?: boolean;
}

export interface AirGlassDOMBinding {
    readonly bounds: Readonly<Box> | null;
    readonly targetBounds: Readonly<Box> | null;
    setTarget(element: HTMLElement | null): void;
    setOptions(style: Partial<Style>): void;
    dispose(): void;
}

export interface AirGlassDOMAdapter {
    readonly mode: 'native' | 'fallback';
    readonly reducedMotion: boolean;
    bind(element: HTMLElement, options?: AirGlassDOMBindingOptions): AirGlassDOMBinding;
    /** Pass null to release the adapter's surfaces and expose CSS fallback markers. */
    setLayer(layer: AirGlassLayer | null): void;
    /** Recheck target layout on the next update. */
    invalidate(): void;
    /** Call before rendering. Delta is in seconds. */
    update(delta: number): void;
    dispose(): void;
}

interface Entry {
    element: HTMLElement | null;
    bounds: Box | null;
    target: Box | null;
    surface: AirGlassSurface | null;
    style: Style;
    travel: boolean;
}

function fail(message: string): never {
    throw Object.assign(new Error(`[AIR_E_GLASS_DOM] ${message}`), { code: 'AIR_E_GLASS_DOM' });
}

/** Bind ordinary DOM bounds to a borrowed screen-space layer without intercepting input. */
export function createAirGlassDOMAdapter(
    canvas: HTMLCanvasElement,
    initialLayer: AirGlassLayer | null = null,
): AirGlassDOMAdapter {
    if (!canvas?.ownerDocument?.defaultView) fail('provide a browser canvas');
    const win = canvas.ownerDocument.defaultView;
    const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
    const abort = new AbortController();
    const options = { signal: abort.signal };
    const entries = new Set<Entry>();
    const watched = new Map<HTMLElement, number>();
    let layer = initialLayer;
    let dirty = true;
    let lost = false;
    let disposed = false;
    const invalidate = () => {
        dirty = true;
    };
    const observer = new ResizeObserver(invalidate);
    observer.observe(canvas);
    motion.addEventListener('change', invalidate, options);
    win.addEventListener('resize', invalidate, options);
    win.addEventListener('scroll', invalidate, { ...options, capture: true, passive: true });
    canvas.addEventListener(
        'webglcontextlost',
        () => {
            lost = true;
            for (const entry of entries) applyFallback(entry);
            invalidate();
        },
        options,
    );

    function fallback(): boolean {
        return !layer || layer.disposed || lost;
    }
    function marker(entry: Entry): string {
        return entry.travel ? 'data-air-glass-lens' : 'data-air-glass-fallback';
    }
    function applyFallback(entry: Entry): void {
        entry.element?.toggleAttribute(marker(entry), fallback() && entry.style.visible !== false);
    }
    function watch(element: HTMLElement, add: boolean): void {
        const count = (watched.get(element) ?? 0) + (add ? 1 : -1);
        if (!count) {
            watched.delete(element);
            if (element !== canvas) observer.unobserve(element);
        } else {
            if (count === 1 && add) observer.observe(element);
            watched.set(element, count);
        }
    }
    function target(entry: Entry, element: HTMLElement | null): void {
        if (element === entry.element) return;
        if (element && element.ownerDocument !== canvas.ownerDocument) fail('target belongs to a different document');
        if (
            element &&
            [...entries].some((other) => other !== entry && other.element === element && other.travel === entry.travel)
        )
            fail('target already has this type of glass binding');
        if (entry.element) {
            entry.element.removeAttribute(marker(entry));
            watch(entry.element, false);
        }
        entry.element = element;
        entry.target = null;
        if (element) watch(element, true);
        applyFallback(entry);
        invalidate();
    }
    function retire(entry: Entry): void {
        entry.surface?.dispose();
        entry.surface = null;
    }
    function draw(entry: Entry): void {
        if (!layer || fallback()) return;
        const visible = entry.style.visible !== false && entry.target !== null;
        if (!visible || !entry.bounds) {
            entry.surface?.setOptions({ visible: false });
        } else if (entry.surface) {
            entry.surface.setOptions({ ...entry.style, ...entry.bounds, visible });
        } else {
            entry.surface = layer.addSurface({ ...entry.style, ...entry.bounds, visible });
        }
    }

    return {
        get mode() {
            return fallback() ? 'fallback' : 'native';
        },
        get reducedMotion() {
            return motion.matches;
        },
        bind(element, options = {}) {
            if (disposed) fail('adapter has been disposed');
            const entry: Entry = {
                element: null,
                bounds: null,
                target: null,
                surface: null,
                style: { ...options.style },
                travel: options.travel === true,
            };
            target(entry, element);
            entries.add(entry);
            const alive = () => {
                if (!entries.has(entry)) fail('binding has been disposed');
            };
            return {
                get bounds() {
                    return entry.bounds && { ...entry.bounds };
                },
                get targetBounds() {
                    return entry.target && { ...entry.target };
                },
                setTarget(element) {
                    alive();
                    target(entry, element);
                },
                setOptions(next) {
                    alive();
                    const previous = entry.style;
                    entry.style = { ...previous, ...next };
                    try {
                        draw(entry);
                        applyFallback(entry);
                    } catch (error) {
                        entry.style = previous;
                        throw error;
                    }
                },
                dispose() {
                    if (!entries.delete(entry)) return;
                    target(entry, null);
                    retire(entry);
                },
            };
        },
        setLayer(next) {
            if (disposed) fail('adapter has been disposed');
            if (next === layer && !lost) return;
            for (const entry of entries) retire(entry);
            layer = next;
            lost = false;
            for (const entry of entries) applyFallback(entry);
            invalidate();
        },
        invalidate,
        update(delta) {
            if (disposed) return;
            if (fallback()) {
                for (const entry of entries) applyFallback(entry);
                return;
            }
            const sync = dirty;
            if (sync) {
                const origin = canvas.getBoundingClientRect();
                if (origin.width < 1 || origin.height < 1) return;
                layer!.resize(origin.width, origin.height);
                for (const entry of entries) {
                    const rect = entry.element?.isConnected ? entry.element.getBoundingClientRect() : null;
                    entry.target =
                        rect && rect.width >= 0.01 && rect.height >= 0.01
                            ? {
                                  x: rect.left - origin.left,
                                  y: rect.top - origin.top,
                                  width: rect.width,
                                  height: rect.height,
                              }
                            : null;
                }
                dirty = false;
            }
            const dt = Number.isFinite(delta) ? Math.max(0, Math.min(delta, 0.05)) : 0;
            const weight = 1 - Math.exp(-13 * dt);
            for (const entry of entries) {
                const end = entry.target;
                if (!end) {
                    if (sync) draw(entry);
                    continue;
                }
                const previous = entry.bounds;
                if (!sync && previous === end) continue;
                const distance =
                    previous &&
                    Math.max(
                        Math.abs(previous.x - end.x),
                        Math.abs(previous.y - end.y),
                        Math.abs(previous.width - end.width),
                        Math.abs(previous.height - end.height),
                    );
                if (!entry.travel || !previous || !distance || distance < 0.05 || motion.matches) entry.bounds = end;
                else
                    entry.bounds = {
                        x: previous.x + (end.x - previous.x) * weight,
                        y: previous.y + (end.y - previous.y) * weight,
                        width: previous.width + (end.width - previous.width) * weight,
                        height: previous.height + (end.height - previous.height) * weight,
                    };
                draw(entry);
            }
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            abort.abort();
            observer.disconnect();
            for (const entry of entries) {
                entry.element?.removeAttribute(marker(entry));
                retire(entry);
            }
            entries.clear();
            watched.clear();
        },
    };
}
