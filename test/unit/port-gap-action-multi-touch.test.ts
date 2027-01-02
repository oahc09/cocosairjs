// Real PAL -> Input dispatch -> adapter, with only the UI swallow boundary controlled.
// The browser fixture verifies the same case against actual UITransform hit testing.
describe('native per-contact dispatch with a partly swallowed touch batch', () => {
    test('the globally dispatched contact cannot import a UI-owned sibling into action state', () => {
        jest.isolateModules(() => {
            (document.documentElement as any).ontouchstart = null;
            require('../../src/cocos/game');
            const { input, Input } = require('../../src/cocos/input');
            const { createActionInput } = require('../../src/air/input/action-input');
            const { createActionState } = require('../../src/air/input/action-state');
            const state = createActionState({
                actions: { point: { sources: [{ backend: 'native', pointerId: '*' }] } },
            });
            const adapter = createActionInput({ state, backend: 'native' });
            input._registerEventDispatcher({
                priority: 1,
                dispatchEvent: (event: any) => event.touch?.getID() !== 11,
                onThrowException: () => {},
            });
            const canvas = document.getElementById('GameCanvas')!;
            const dispatch = (type: string, ids: number[]) => {
                const changed = ids.map((identifier) => ({ identifier, clientX: 10, clientY: 20 }));
                canvas.dispatchEvent(
                    new TouchEvent(type, {
                        bubbles: true,
                        cancelable: true,
                        changedTouches: changed as any,
                        touches: changed as any,
                    }),
                );
            };
            adapter.attach();
            const rawTouchStart = jest.fn();
            input.on(Input.EventType.TOUCH_START, rawTouchStart);
            dispatch('touchstart', [11, 12, 13]);
            expect(rawTouchStart).not.toHaveBeenCalled();
            expect(state.heldSources('point')).toEqual([]);
            expect(state.consumeTick().transitions).toEqual([]);
            // Each isolated PAL graph needs the same explicit bind as app startup.
            const { screenAdapter } = require('pal/screen-adapter');
            screenAdapter.bindCanvas();
            screenAdapter.bindCanvas();
            dispatch('touchstart', [11, 12, 13]);
            expect(rawTouchStart).toHaveBeenCalledTimes(2);
            expect(state.heldSources('point').map((s: any) => s.pointerId)).toEqual([12, 13]);
            expect(state.consumeTick().transitions.map((e: any) => e.source.pointerId)).toEqual([12, 13]);
            dispatch('touchend', [11, 12]);
            expect(state.heldSources('point').map((s: any) => s.pointerId)).toEqual([13]);
            expect(state.consumeTick().transitions.map((e: any) => e.source.pointerId)).toEqual([12]);
            dispatch('touchcancel', [13]);
            expect(state.held('point')).toBe(false);
            expect(state.consumeTick().transitions.map((e: any) => e.source.pointerId)).toEqual([13]);
            const events: Array<[string, number, number[]]> = [];
            const watch = (type: string) => (event: any) => {
                events.push([type, event.touch.getID(), event.getAllTouches().map((touch: any) => touch.getID())]);
            };
            const watchers = [Input.EventType.TOUCH_MOVE, Input.EventType.TOUCH_END, Input.EventType.TOUCH_CANCEL]
                .map((type) => [type, watch(type)] as const);
            for (const [type, listener] of watchers) input.on(type, listener);
            const blockStart = (event: Event) => event.stopImmediatePropagation();
            canvas.addEventListener('touchstart', blockStart, { capture: true, once: true });
            dispatch('touchstart', [41]); // Capture-phase transition shield admits no owner.
            dispatch('touchcancel', [41]);
            dispatch('touchmove', [42]);
            dispatch('touchend', [43]);
            expect(events).toEqual([]);
            dispatch('touchstart', [41]); // A new gesture can reuse the ID.
            dispatch('touchmove', [42, 41]);
            dispatch('touchcancel', [42, 41]);
            dispatch('touchstart', [44]);
            dispatch('touchend', [44]);
            expect(events).toEqual([
                [Input.EventType.TOUCH_MOVE, 41, [41]],
                [Input.EventType.TOUCH_CANCEL, 41, []],
                [Input.EventType.TOUCH_END, 44, []],
            ]);
            for (const [type, listener] of watchers) input.off(type, listener);
            input.off(Input.EventType.TOUCH_START, rawTouchStart);
            adapter.dispose();
        });
    });
});
