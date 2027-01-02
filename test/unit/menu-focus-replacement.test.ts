import { Button, createActionState, createAirApp, createMenuFocus, game, Node, Scene } from '../../src';

describe('menu activation when a focus observer rebuilds the active layer', () => {
    let app: Awaited<ReturnType<typeof createAirApp>>;
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    afterAll(async () => {
        await app.close?.();
    });

    test.each(['button', 'confirm'])('%s never dispatches a command from a replaced layer definition', (input) => {
        const node = new Node('slot');
        const button = node.addComponent(Button);
        const scene = new Scene('menu');
        scene.addChild(node);
        app.run(scene);
        game.pause();

        const calls: string[] = [];
        let replacing = false;
        const menu = createMenuFocus({
            focusChanged: () => {
                if (!replacing) return;
                replacing = false;
                // Same logical ID and live Button, but a different command now owns the slot.
                menu.replace({ id: 'root', items: [{ id: 'slot', button, activate: () => calls.push('new') }] });
            },
        });
        const state = createActionState({ actions: { confirm: {} } });
        const activate = (): void => {
            if (input === 'button') {
                node.emit(Node.EventType.TOUCH_START);
                node.emit(Node.EventType.TOUCH_END);
            } else {
                const source = { backend: 'manual' as const, physicalCode: 'Enter' };
                state.press('confirm', source);
                state.release('confirm', source);
                menu.consume(state.consumeTick());
            }
        };
        try {
            menu.open({ id: 'root', items: [{ id: 'slot', button, activate: () => calls.push('old') }] });
            expect(menu.focusedId).toBe('slot');
            replacing = true;
            activate();
            expect(calls).toEqual([]);
            expect(menu.focusedId).toBe('slot');
            activate();
            expect(calls).toEqual(['new']);
        } finally {
            menu.dispose();
        }
    });
});
