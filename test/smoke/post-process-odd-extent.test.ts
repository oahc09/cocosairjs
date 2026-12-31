import { PassContext } from '../../src/cocos/rendering/post-process/utils/pass-context';

describe('stock post-process integer raster dimensions', () => {
    test.each([
        [364, 384, 0.5, 182, 192],
        [364, 384, 0.25, 91, 96],
        [364, 384, 0.125, 45, 48],
        [364, 384, 0.0625, 22, 24],
        [273, 289, 0.5, 136, 144],
        [1, 3, 0.0625, 1, 1],
        [640, 400, 0.125, 80, 50],
        [640, 400, 1, 640, 400],
    ])('maps %i×%i at %f to actual positive integer attachment %i×%i', (w, h, scale, expectedW, expectedH) => {
        const context = new PassContext();
        context.viewport.width = w;
        context.viewport.height = h;
        context.updatePassViewPort(scale);
        expect([context.passViewport.width, context.passViewport.height]).toEqual([expectedW, expectedH]);
    });
});
