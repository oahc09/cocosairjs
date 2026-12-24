const { replaceExactly } = require('./startup-binding-patch.cjs');

function patchTouchContinuity(source, file) {
    const replace = (a, b) => {
        source = replaceExactly(source, a, b, file + ': touch continuity');
    };
    if (file === 'pal/input/touch-manager.ts') {
        // Capacity belongs to native input delivery, not to the game/render frame clock.
        replace(
            '    private readonly _maxTouches = 8;',
            '    private readonly _lastInputAt = new WeakMap<Touch, number>();\n    private readonly _maxTouches = 8;',
        );
        replace('        touch.setPoint(x, y);', '        touch.setPoint(x, y);\n        this._lastInputAt.set(touch, performance.now());');
        replace(
            '            if (now - touch.lastModified > macro.TOUCH_TIMEOUT) {',
            '            if (now - (this._lastInputAt.get(touch) ?? now) > macro.TOUCH_TIMEOUT) {',
        );
        // Preserve the merged ownership and timeout-slot fixes on regeneration.
        replace(
            '    /**\n     * Get all the current touches objects.',
            `    /**
     * Updates an existing contact without acquiring ownership of a new one.
     */
    public updateTouch (touchID: number, x: number, y: number): Touch | undefined {
        const touch = this.getTouch(touchID);
        if (touch) {
            this._updateTouch(touch, x, y);
        }
        return touch;
    }

    /**
     * Get all the current touches objects.`,
        );
        replace(
            '        return maxSize >= this._touchMap.size;',
            '        // Reject only if the timeout sweep did not free a slot.\n        return this._touchMap.size >= maxSize;',
        );
    } else if (file === 'pal/input/web/touch-input.ts') {
        replace(
            "import { touchManager } from '../touch-manager';",
            "import { transitionTouchSources } from '../../../cocos/input/transition-touch-retirement';\nimport { touchManager } from '../touch-manager';",
        );
        replace(
            '    private _eventTarget: EventTarget = new EventTarget();',
            '    private _eventTarget: EventTarget = new EventTarget();\n    private _physicalContacts = new WeakMap<Touch, HTMLCanvasElement>();',
        );
        replace(
            '                this._registerEvent();',
            `                this._registerEvent();
                const canvas = this._canvas;
                if (canvas) {
                    transitionTouchSources.set(canvas, (ids) => {
                        if (canvas !== this._canvas) return [];
                        const retired: Touch[] = [];
                        for (const id of ids) {
                            const touch = touchManager.getTouch(id);
                            // An intercepted START or mouse simulation is not an admitted physical contact.
                            if (!touch || this._physicalContacts.get(touch) !== canvas) continue;
                            this._physicalContacts.delete(touch);
                            touchManager.releaseTouch(id);
                            retired.push(touch);
                        }
                        return retired;
                    });
                }`,
        );
        replace(
            '                const touch = touchManager.getOrCreateTouch(touchID, location.x, location.y);',
            `                // A START may have been blocked before reaching PAL, e.g. during a
                // scene transition. Later events must not create an unowned touch.
                const old = eventType === InputEventType.TOUCH_START ? touchManager.getTouch(touchID) : undefined;
                const touch = eventType === InputEventType.TOUCH_START
                    ? touchManager.getOrCreateTouch(touchID, location.x, location.y)
                    : touchManager.updateTouch(touchID, location.x, location.y);`,
        );
        replace(
            '                if (eventType === InputEventType.TOUCH_END || eventType === InputEventType.TOUCH_CANCEL) {\n                    touchManager.releaseTouch(touchID);',
            `                if (eventType === InputEventType.TOUCH_START && !old && this._canvas) this._physicalContacts.set(touch, this._canvas);
                if (eventType === InputEventType.TOUCH_END || eventType === InputEventType.TOUCH_CANCEL) {
                    this._physicalContacts.delete(touch);
                    touchManager.releaseTouch(touchID);`,
        );
    }
    return source;
}

module.exports = { patchTouchContinuity };
