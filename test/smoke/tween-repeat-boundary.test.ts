import { createAirApp, game, tween, TweenSystem } from '../../src';

test('a cloned sequence neither rewinds at a repeat boundary nor loses the following partial cycle', async () => {
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    const app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    game.pause();
    const model = { x: 0, y: 0 };
    const template = tween({ x: 0, y: 0 }).by(0.2, { x: 1 }).by(0.2, { y: 2 }).union().repeat(3);
    const animation = template.clone(model).start();
    try {
        const tick = (dt: number) => TweenSystem.instance.update(dt);
        tick(0);
        tick(0.3);
        tick(0.1);
        expect(model.x).toBeCloseTo(1);
        expect(model.y).toBeCloseTo(2);
        tick(0.5);
        expect(model.x).toBeCloseTo(2.5);
        expect(model.y).toBeCloseTo(4);
        tick(0.31);
        expect(model).toEqual({ x: 3, y: 6 });
    } finally {
        animation.stop();
        await app.close?.();
    }
});
