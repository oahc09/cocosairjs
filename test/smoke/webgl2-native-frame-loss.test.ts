import { API, deviceManager } from '../../src/cocos/gfx';
import { Game } from '../../src/cocos/game/game';
import { director } from '../../src/cocos/game/director';
import { assertWebGL2ContextActive } from '../../src/air/rendering/webgl2-context-health';

describe('native clock frame admission during WebGL2 context loss', () => {
    const frame = () => {
        const calculate = jest.fn(() => 1 / 60);
        const owner = { _inited: true, _shouldLoadLaunchScene: false, _calculateDT: calculate };
        const callback = () => (Game.prototype as any)._updateCallback.call(owner);
        return { calculate, callback };
    };

    afterEach(() => jest.restoreAllMocks());

    test('native loss is visible before the event and restored stale contexts remain inadmissible', () => {
        let lost = true;
        const gl = { isContextLost: () => lost };
        const active = jest.spyOn(deviceManager, 'gfxDevice', 'get').mockReturnValue({ gfxAPI: API.WEBGL2, gl } as any);
        const tick = jest.spyOn(director, 'tick').mockImplementation(() => undefined);
        const { calculate, callback } = frame();
        callback();
        expect(tick).not.toHaveBeenCalled();
        expect(calculate).not.toHaveBeenCalled();
        lost = false;
        callback();
        expect(tick).not.toHaveBeenCalled();
        expect(() => assertWebGL2ContextActive(gl)).toThrow(expect.objectContaining({ code: 'WEBGL2_CONTEXT_LOST' }));
        active.mockReturnValue({ gfxAPI: API.WEBGL2, gl: { isContextLost: () => false } } as any);
        callback();
        expect(tick).toHaveBeenCalledTimes(1);
        expect(calculate).toHaveBeenCalledTimes(1);
    });

    test('live WebGL2 and non-WebGL2 native frames retain existing behavior', () => {
        const active = jest.spyOn(deviceManager, 'gfxDevice', 'get').mockReturnValue({
            gfxAPI: API.WEBGL2,
            gl: { isContextLost: () => false },
        } as any);
        const tick = jest.spyOn(director, 'tick').mockImplementation(() => undefined);
        const { callback } = frame();
        callback();
        active.mockReturnValue({ gfxAPI: API.WEBGPU } as any);
        callback();
        expect(tick).toHaveBeenCalledTimes(2);
        tick.mockImplementation(() => {
            throw new Error('unrelated render error');
        });
        expect(callback).toThrow('unrelated render error');
    });
});
