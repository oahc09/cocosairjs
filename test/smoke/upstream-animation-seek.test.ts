import { AnimationClip } from '../../src/cocos/animation/animation-clip';
import { AnimationState, AnimationStateEventType } from '../../src/cocos/animation/animation-state';
import { WrapMode } from '../../src/cocos/animation/types';
import { PhysicsSystem2D } from '../../src/cocos/physics-2d/framework/physics-system';
import { director } from '../../src/cocos/game';

function create(wrap = WrapMode.Loop, range = { min: 0, max: 4 }) {
    const clip = new AnimationClip();
    clip.duration = 4;
    const state = new AnimationState(clip);
    state.duration = 4;
    state.wrapMode = wrap;
    state.repeatCount = Infinity;
    state.playbackRange = range;
    state.allowLastFrameEvent(true);
    const samples = jest.spyOn(state as any, '_sampleCurves').mockImplementation(() => {});
    const emit = jest.spyOn(state, 'emit').mockImplementation(() => {});
    return { state, samples, emit };
}

describe('upstream deterministic animation seek and range', () => {
    test.each([
        [1, 3, 1, 1],
        [1, 3, 3, 3],
        [0, 4, 4, 4],
    ])('loop range %s..%s at %s samples %s', (min, max, t, expected) => {
        const { state, samples } = create(WrapMode.Loop, { min, max });
        state.setTime(t);
        state.update(0);
        expect(samples).toHaveBeenLastCalledWith(expected);
        expect(state.current).toBe(expected);
    });

    test.each([
        [WrapMode.Loop, 3.2, 0.8],
        [WrapMode.PingPong, 0.8, 8.8],
    ])('seek in wrap %s never emits a synthetic loop', (wrap, from, to) => {
        const { state, emit } = create(wrap as WrapMode);
        state.setTime(from);
        state.update(0);
        state.setTime(to);
        state.update(0);
        expect(emit).not.toHaveBeenCalled();
        state.update(3.3);
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledWith(AnimationStateEventType.LASTFRAME, state);
    });

    test('fixed playback range samples the requested clip time', () => {
        const { state, samples } = create(WrapMode.PingPong, { min: 2, max: 2 });
        state.setTime(2);
        state.update(0);
        expect(samples).toHaveBeenLastCalledWith(2);
        expect(state.current).toBe(2);
    });

    test('reverse-time loop crossing emits once and samples current', () => {
        const { state, samples, emit } = create();
        state.speed = -1;
        state.setTime(-3.8);
        state.update(0);
        state.update(0.3);
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit).toHaveBeenCalledWith(AnimationStateEventType.LASTFRAME, state);
        expect(samples).toHaveBeenLastCalledWith(state.current);
    });
});

test('2D fixed step counts exact boundaries equally across render rates', () => {
    const dt = 1 / 60;
    const noEvent = jest.spyOn(director, 'emit').mockImplementation(() => {});
    try {
        const run = (deltas: number[]) => {
            const world = {
                step: jest.fn(),
                syncSceneToPhysics: jest.fn(),
                syncPhysicsToScene: jest.fn(),
                debugDrawFlags: 0,
            };
            const system = Object.create(PhysicsSystem2D.prototype) as PhysicsSystem2D;
            Object.assign(system, {
                _enable: true,
                _autoSimulation: true,
                _accumulator: 0,
                _fixedTimeStep: dt,
                _maxSubSteps: 2,
                velocityIterations: 10,
                positionIterations: 10,
                _delayEvents: [],
            });
            Object.defineProperty(system, 'physicsWorld', { value: world });
            for (const delta of deltas) system.postUpdate(delta);
            return world.step.mock.calls.length;
        };
        expect(run([dt])).toBe(1);
        expect([run(Array(30).fill(dt * 2)), run(Array(60).fill(dt)), run(Array(120).fill(dt * 0.5))]).toEqual([
            60, 60, 60,
        ]);
        expect(run([dt * 3])).toBe(2);
    } finally {
        noEvent.mockRestore();
    }
});
