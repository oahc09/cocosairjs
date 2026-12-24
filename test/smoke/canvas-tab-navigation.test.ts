// Use the production PAL and its real EventKeyboard translation, not a second implementation.
import { KeyboardInputSource } from '../../src/pal/input/web/keyboard-input';
import { InputEventType as T } from '../../src/cocos/input/types/event-enum';
import { KeyCode as K } from '../../src/cocos/input/types/key-code';

jest.mock('pal/screen-adapter', () => ({ screenAdapter: { onCanvasBound: (bind: () => void) => bind() } }));

function harness() {
    const canvas = document.createElement('canvas');
    (globalThis as any).__CC_CANVAS__ = canvas;
    const source = new KeyboardInputSource();
    delete (globalThis as any).__CC_CANVAS__;
    const log: [string, number][] = [];
    for (const type of [T.KEY_DOWN, T.KEY_PRESSING, T.KEY_UP])
        source.on(type, (ev: { keyCode: number }) => log.push([type, ev.keyCode]));
    const key = (type: string, code: string, repeat = false, target: HTMLElement = canvas) => {
        const ev = new KeyboardEvent(type, { code, repeat, bubbles: true, cancelable: true });
        target.dispatchEvent(ev);
        return ev.defaultPrevented;
    };
    return { canvas, source, log, key };
}

test('no setting, invalid setting, and runtime removal preserve game Tab', () => {
    const { canvas, key, log } = harness();
    for (const value of [undefined, 'false', 'browser', undefined]) {
        if (value === undefined) delete canvas.dataset.airTabNavigation;
        else canvas.dataset.airTabNavigation = value;
        log.length = 0;
        const game = value !== 'browser';
        expect(key('keydown', 'Tab')).toBe(game);
        expect(key('keydown', 'Tab', true)).toBe(game);
        expect(key('keyup', 'Tab')).toBe(game);
        expect(log).toEqual(
            game
                ? [
                      [T.KEY_DOWN, K.TAB],
                      [T.KEY_PRESSING, K.TAB],
                      [T.KEY_UP, K.TAB],
                  ]
                : [],
        );
    }
});

test('a setting change mid-press does not split Tab between owners', () => {
    const { canvas, key, log } = harness();
    key('keydown', 'Tab');
    canvas.dataset.airTabNavigation = 'browser';
    expect(key('keydown', 'Tab', true)).toBe(true);
    expect(key('keyup', 'Tab')).toBe(true);
    key('keydown', 'Tab');
    delete canvas.dataset.airTabNavigation;
    expect(key('keydown', 'Tab', true)).toBe(false);
    expect(key('keyup', 'Tab')).toBe(false);
    expect(log.map(([t]) => t)).toEqual([T.KEY_DOWN, T.KEY_PRESSING, T.KEY_UP]);
});

test('opt-in blur retires held keys once; later repeat/up in an editable does not rearm', () => {
    const { canvas, key, log } = harness();
    canvas.dataset.airTabNavigation = 'browser';
    const input = canvas.appendChild(document.createElement('input'));
    key('keydown', 'KeyQ');
    key('keydown', 'ShiftLeft');
    key('keydown', 'Tab');
    canvas.dispatchEvent(new Event('blur'));
    expect(key('keydown', 'KeyQ', true)).toBe(false);
    expect(key('keyup', 'KeyQ', false, input)).toBe(false);
    expect(key('keyup', 'ShiftLeft')).toBe(false);
    expect(key('keyup', 'Tab')).toBe(false);
    expect(log).toEqual([
        [T.KEY_DOWN, K.KEY_Q],
        [T.KEY_DOWN, K.SHIFT_LEFT],
        [T.KEY_UP, K.KEY_Q],
        [T.KEY_UP, K.SHIFT_LEFT],
    ]);
    key('keydown', 'KeyQ');
    key('keyup', 'KeyQ');
    expect(log.slice(-2)).toEqual([
        [T.KEY_DOWN, K.KEY_Q],
        [T.KEY_UP, K.KEY_Q],
    ]);
});

test('other canvases and explicit dispatch are independent of an opted-in host', () => {
    const a = harness();
    const b = harness();
    a.canvas.dataset.airTabNavigation = 'browser';
    expect(a.key('keydown', 'Tab')).toBe(false);
    expect(b.key('keydown', 'Tab')).toBe(true);
    expect(b.key('keyup', 'Tab')).toBe(true);
    const ev = new KeyboardEvent('keydown', { code: 'Tab', cancelable: true });
    a.source.dispatchKeyboardDownEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(a.log).toEqual([[T.KEY_DOWN, K.TAB]]);
});

test('a browser-reported semantic Tab without physical code stays native', () => {
    const { canvas, log } = harness();
    canvas.dataset.airTabNavigation = 'browser';
    for (const type of ['keydown', 'keyup']) {
        const e = new KeyboardEvent(type, { key: 'Tab', bubbles: true, cancelable: true });
        canvas.dispatchEvent(e);
        expect(e.defaultPrevented).toBe(false);
    }
    expect(log).toEqual([]);
});
