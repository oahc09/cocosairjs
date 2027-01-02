import { packRGBE } from '../../src/cocos/core/math/color';
import { Vec3 } from '../../src/cocos/core/math/vec3';

describe('reflection probe RGBE clear colors', () => {
    test.each([
        [[0, 0, 0], [0, 0, 0, 128]],
        [[1, 0, 0], [255, 0, 0, 128]],
        [[0.5, 0.25, 1], [128, 64, 255, 128]],
        [[4, 0.25, 0.75], [244, 15, 46, 143]],
        [[4, -0.3, 2], [244, 0, 122, 143]],
    ])('encodes %j as exact RGBA8 bytes %j without modifying the input', (input, bytes) => {
        const rgb = new Vec3(input[0], input[1], input[2]);
        for (let repeat = 0; repeat < 2; ++repeat) {
            const packed = packRGBE(rgb);
            expect([packed.x, packed.y, packed.z, packed.w]).toEqual(bytes.map((byte) => byte / 255));
            expect([rgb.x, rgb.y, rgb.z]).toEqual(input);
        }
    });
});
