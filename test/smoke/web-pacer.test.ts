import { Pacer } from '../../src/pal/pacer/pacer-web';

describe('Web rAF pacing', () => {
    let now: number;
    let pending: FrameRequestCallback | undefined;
    let pacer: Pacer;
    let tick: jest.Mock;

    beforeEach(() => {
        now = 0.4;
        jest.spyOn(performance, 'now').mockImplementation(() => now);
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            pending = callback;
            return 1;
        });
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
            pending = undefined;
        });
        pacer = new Pacer();
        tick = jest.fn();
        pacer.onTick = tick;
    });

    afterEach(() => {
        pacer.stop();
        jest.restoreAllMocks();
    });

    function deliver(stamp: number, delay = 0): void {
        now = stamp + delay;
        const callback = pending;
        expect(callback).toBeDefined();
        pending = undefined;
        callback!(stamp);
    }

    test('60 Hz browser timestamps do not lose slots when callback delivery jitters', () => {
        pacer.start();
        for (let i = 1; i <= 120; i++) {
            const stamp = Math.round(((i * 1000) / 60) * 10) / 10;
            deliver(stamp, i % 2 === 1 ? 0.8 : 0);
        }
        expect(tick).toHaveBeenCalledTimes(120);
    });

    test('lower rate remains capped and missed slots do not produce extra ticks', () => {
        pacer.targetFrameRate = 30;
        pacer.start();
        for (let i = 1; i <= 120; i++) deliver((i * 1000) / 120);
        expect(tick).toHaveBeenCalledTimes(30);
        deliver(5000);
        expect(tick).toHaveBeenCalledTimes(31);
        deliver(5008);
        expect(tick).toHaveBeenCalledTimes(31);
        pacer.stop();
        pacer.start();
        deliver(5016);
        expect(tick).toHaveBeenCalledTimes(32);
    });
});
