/*
 Copyright (c) 2022-2023 Xiamen Yaji Software Co., Ltd.

 https://www.cocos.com/

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights to
 use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to do so,
 subject to the following conditions:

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
import { screenAdapter } from 'pal/screen-adapter';
import { KeyCode, EventKeyboard } from '../../../cocos/input/types';
import { EventTarget } from '../../../cocos/core/event';
import { InputEventType } from '../../../cocos/input/types/event-enum';
import { code2KeyCode } from '../keycodes';
function getKeyCode(code) {
    return code2KeyCode[code] || KeyCode.NONE;
}
export class KeyboardInputSource {
    constructor() {
        this._eventTarget = new EventTarget();
        screenAdapter.onCanvasBound(() => this._bindCanvas());
    }
    _bindCanvas() {
        this._registerEvent();
    }
    dispatchKeyboardDownEvent(nativeKeyboardEvent) { this._handleKeyboardDown(nativeKeyboardEvent); }
    dispatchKeyboardUpEvent(nativeKeyboardEvent) { this._handleKeyboardUp(nativeKeyboardEvent); }
    on(eventType, callback, target) {
        this._eventTarget.on(eventType, callback, target);
    }
    _registerEvent() {
        const canvas = (globalThis.__CC_CANVAS__ || document.getElementById('GameCanvas'));
        if (!canvas)
            return;
        const browserTabs = () => canvas.getAttribute?.('data-air-tab-navigation') === 'browser';
        const held = new Set();
        const retired = new Set();
        let tabOwner = null;
        canvas.addEventListener('keydown', (event) => {
            if (event.target === canvas) {
                if (event.code === 'Tab' || event.key === 'Tab') {
                    if (!event.repeat || tabOwner === null)
                        tabOwner = browserTabs() ? 'browser' : 'game';
                    if (tabOwner === 'browser')
                        return;
                }
                if (event.repeat && retired.has(event.code))
                    return;
                retired.delete(event.code);
                held.add(event.code);
            }
            this._handleKeyboardDown(event);
        });
        canvas.addEventListener('keyup', (event) => {
            const owned = held.delete(event.code);
            if (event.code === 'Tab' || event.key === 'Tab') {
                const browserOwned = tabOwner === 'browser' || (tabOwner === null && browserTabs() && !owned);
                tabOwner = null;
                if (browserOwned)
                    return;
            }
            if (retired.delete(event.code) || (browserTabs() && !owned))
                return;
            this._handleKeyboardUp(event);
        });
        canvas.addEventListener('blur', () => {
            const release = tabOwner === 'browser' || browserTabs();
            tabOwner = null;
            if (!release) {
                held.clear();
                return;
            }
            const codes = Array.from(held);
            held.clear();
            // The physical keyup can now target a sibling control; retire engine state exactly once.
            for (const code of codes) {
                retired.add(code);
                const up = this._getInputEvent({ code }, InputEventType.KEY_UP);
                this._eventTarget.emit(InputEventType.KEY_UP, up);
            }
        });
    }
    _getInputEvent(event, eventType) {
        const keyCode = getKeyCode(event.code);
        const eventKeyboard = new EventKeyboard(keyCode, eventType);
        return eventKeyboard;
    }
    // Native HTML-in-Canvas descendants keep their browser keyboard defaults.
    _isDOMDescendant(event) {
        const host = event.currentTarget;
        return host?.tagName === 'CANVAS' && event.target !== host && host.contains(event.target);
    }
    _handleKeyboardDown(event) {
        if (this._isDOMDescendant(event))
            return;
        event.stopPropagation();
        event.preventDefault();
        if (!event.repeat) {
            const keyDownInputEvent = this._getInputEvent(event, InputEventType.KEY_DOWN);
            this._eventTarget.emit(InputEventType.KEY_DOWN, keyDownInputEvent);
        }
        else {
            const keyPressingInputEvent = this._getInputEvent(event, InputEventType.KEY_PRESSING);
            this._eventTarget.emit(InputEventType.KEY_PRESSING, keyPressingInputEvent);
        }
    }
    _handleKeyboardUp(event) {
        const inputEvent = this._getInputEvent(event, InputEventType.KEY_UP);
        if (!this._isDOMDescendant(event)) {
            event.stopPropagation();
            event.preventDefault();
        }
        // Preserve keyup delivery so keys held before DOM focus still retire.
        this._eventTarget.emit(InputEventType.KEY_UP, inputEvent);
    }
}
