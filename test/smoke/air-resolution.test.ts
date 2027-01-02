import { computeAirResolution, createAirResolutionManager } from '../../src/air/rendering/resolution';
import { Rect } from '../../src/cocos/core/math';
import type { Camera } from '../../src/cocos/misc/camera-component';
import type { AirRenderTarget } from '../../src/air/rendering/render-target';
import type { AirApp } from '../../src/air/app';
import { createSessionScope } from '../../src/air/session-scope';

test('contain uses backing pixels and applies the scene budget once', () => {
    const info = computeAirResolution(3440, 1440, { aspectRatio: 21 / 9, maxRenderWidth: 1720 });
    expect([info.sceneWidth, info.sceneHeight]).toEqual([1720, 720]);
    expect(info.viewport.x * 3440).toBeCloseTo(40);
    expect(info.viewport.width * 3440).toBeCloseTo(3360);
    expect(computeAirResolution(900, 1600, { aspectRatio: 2 }).viewport.height * 1600).toBe(450);
    expect(() => computeAirResolution(800, 600, { sceneScale: NaN })).toThrow(RangeError);
});

test('two cameras share a viewport, failed reconfiguration rolls back and session release restores both', async () => {
    const session = createSessionScope();
    const app = { canvas: { width: 800, height: 600 }, session } as AirApp;
    const cameras = [0, 1].map(() => ({ rect: new Rect(0, 0, 1, 1), isValid: true }) as Camera);
    const resize = jest.fn();
    const info = { requested: { width: 800, height: 600 } };
    const target = { info, resize } as unknown as AirRenderTarget;
    const limited = {
        info,
        resize: (w: number) => {
            if (w < 500) throw Error('simulated allocation failure');
        },
    } as AirRenderTarget;
    const options = { cameras, targets: [target, limited], aspectRatio: 2 };
    const manager = createAirResolutionManager(app, options);
    expect(cameras.map((c) => c.rect.height)).toEqual([2 / 3, 2 / 3]);
    expect(() => createAirResolutionManager(app, options)).toThrow(/exclusive/);
    expect(() => manager.configure({ sceneScale: 0.5 })).toThrow(/allocation/);
    expect(resize).toHaveBeenLastCalledWith(800, 600);
    expect(manager.info.sceneWidth).toBe(800);
    await session.dispose();
    expect(cameras.map((c) => c.rect.height)).toEqual([1, 1]);
    expect(() => manager.configure({})).toThrow(/disposed/);
    manager.dispose();
});
