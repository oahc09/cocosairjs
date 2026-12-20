// Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT

// A DOM pointer event can reach the action adapter before the corresponding
// touch/mouse event reaches SceneStack. Track this boundary by canvas, not by
// an assumed shared browser pointer/touch identifier.
const inputBlocks = new WeakMap<HTMLCanvasElement, number>();

export function acquireSceneStackInputBlock (canvas: HTMLCanvasElement): () => void {
    inputBlocks.set(canvas, (inputBlocks.get(canvas) ?? 0) + 1);
    let active = true;
    return () => {
        if (!active) { return; }
        active = false;
        const count = inputBlocks.get(canvas) ?? 0;
        if (count <= 1) { inputBlocks.delete(canvas); }
        else { inputBlocks.set(canvas, count - 1); }
    };
}

export function hasSceneStackInputBlock (canvas: HTMLCanvasElement | null): boolean {
    return canvas !== null && inputBlocks.has(canvas);
}
