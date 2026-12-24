// AIR startup lifecycle adaptations. Frozen vendor sources remain byte-identical.
// Every anchor has an exact occurrence count so an upstream change cannot silently skip binding.
function replaceExactly(source, before, after, label, count = 1) {
    const actual = source.split(before).length - 1;
    if (actual !== count) throw Error(`PAL startup patch ${label}: expected ${count} anchors, found ${actual}`);
    return source.split(before).join(after);
}
exports.replaceExactly = replaceExactly;
exports.patchStartupBinding = (source, file) => {
    const replace = (before, after, count = 1) => {
        source = replaceExactly(source, before, after, file + ': ' + before.slice(0, 60), count);
    };
    if (file === 'pal/screen-adapter/web/screen-adapter.ts') {
        replace(
            '    constructor () {\n        super();\n        // TODO:',
            `    private _canvasBound = false;
    private _canvasWaiters: Array<() => void> = [];

    public onCanvasBound (callback: () => void): void {
        if (this._canvasBound) callback();
        else this._canvasWaiters.push(callback);
    }

    constructor () {
        super();
    }

    // Explicit startup boundary: no DOM lookup, wrappers or listeners at module import.
    public bindCanvas (): void {
        const canvas = ((globalThis as any).__CC_CANVAS__ || document.getElementById('GameCanvas')) as HTMLCanvasElement;
        if (this._canvasBound) {
            if (canvas !== this._gameCanvas) throw new Error('[AIR_E_CANVAS_CONFLICT] Screen adapter already owns another canvas.');
            return;
        }
        if (!canvas) throw new Error('[AIR_E_CANVAS] Startup requires a canvas.');
        // TODO:`,
        );
        replace(
            '                this._gameCanvas?.parentNode?.insertBefore(this._gameFrame, this._gameCanvas);\n                this._gameFrame.appendChild(this._gameCanvas);',
            '                const anchor = this._gameContainer || this._gameCanvas;\n                anchor?.parentNode?.insertBefore(this._gameFrame, anchor);\n                this._gameFrame.appendChild(anchor);',
        );
        replace(
            '        this._registerEvent();\n    }\n\n    public init',
            `        this._registerEvent();
        this._canvasBound = true;
        const waiters = this._canvasWaiters.splice(0);
        for (const callback of waiters) callback();
    }

    public init`,
        );
        replace(
            '        this._cbToUpdateFrameBuffer = cbToRebuildFrameBuffer;',
            '        this.bindCanvas();\n        this._cbToUpdateFrameBuffer = cbToRebuildFrameBuffer;',
        );
    }
    if (/pal\/input\/web\/(keyboard|mouse|touch)-input\.ts$/.test(file)) {
        if (file.endsWith('/keyboard-input.ts')) {
            replace(
                "import { KeyboardCallback } from 'pal/input';",
                "import { KeyboardCallback } from 'pal/input';\nimport { screenAdapter } from 'pal/screen-adapter';",
            );
            // Ownership is local to the selected canvas. Explicit input injection bypasses this DOM policy.
            replace(
                `        canvas?.addEventListener('keydown', this._handleKeyboardDown.bind(this));
        canvas?.addEventListener('keyup', this._handleKeyboardUp.bind(this));`,
                `        if (!canvas) return;
        const browserTabs = (): boolean => canvas.getAttribute?.('data-air-tab-navigation') === 'browser';
        const held = new Set<string>();
        const retired = new Set<string>();
        let tabOwner: 'browser' | 'game' | null = null;
        canvas.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.target === canvas) {
                if (event.code === 'Tab' || event.key === 'Tab') {
                    if (!event.repeat || tabOwner === null) tabOwner = browserTabs() ? 'browser' : 'game';
                    if (tabOwner === 'browser') return;
                }
                if (event.repeat && retired.has(event.code)) return;
                retired.delete(event.code);
                held.add(event.code);
            }
            this._handleKeyboardDown(event);
        });
        canvas.addEventListener('keyup', (event: KeyboardEvent) => {
            const owned = held.delete(event.code);
            if (event.code === 'Tab' || event.key === 'Tab') {
                const browserOwned = tabOwner === 'browser' || (tabOwner === null && browserTabs() && !owned);
                tabOwner = null;
                if (browserOwned) return;
            }
            if (retired.delete(event.code) || (browserTabs() && !owned)) return;
            this._handleKeyboardUp(event);
        });
        canvas.addEventListener('blur', () => {
            const release = tabOwner === 'browser' || browserTabs();
            tabOwner = null;
            if (!release) { held.clear(); return; }
            const codes = Array.from(held);
            held.clear();
            // The physical keyup can now target a sibling control; retire engine state exactly once.
            for (const code of codes) {
                retired.add(code);
                const up = this._getInputEvent({ code }, InputEventType.KEY_UP);
                this._eventTarget.emit(InputEventType.KEY_UP, up);
            }
        });`,
            );
            replace(
                '    private _handleKeyboardDown (event: KeyboardEvent): void {',
                `    // Native HTML-in-Canvas descendants keep their browser keyboard defaults.
    private _isDOMDescendant (event: KeyboardEvent): boolean {
        const host = event.currentTarget as HTMLCanvasElement | null;
        return host?.tagName === 'CANVAS' && event.target !== host && host.contains(event.target as Node);
    }

    private _handleKeyboardDown (event: KeyboardEvent): void {
        if (this._isDOMDescendant(event)) return;`,
            );
            replace(
                `        const inputEvent = this._getInputEvent(event, InputEventType.KEY_UP);
        event.stopPropagation();
        event.preventDefault();`,
                `        const inputEvent = this._getInputEvent(event, InputEventType.KEY_UP);
        if (!this._isDOMDescendant(event)) {
            event.stopPropagation();
            event.preventDefault();
        }
        // Preserve keyup delivery so keys held before DOM focus still retire.`,
            );
        }
        replace(
            '    constructor () {',
            `    constructor () {
        (screenAdapter as any).onCanvasBound(() => this._bindCanvas());
    }

    private _bindCanvas (): void {`,
        );
    }
    return source;
};
