import { createAirApp } from '../../src';
import {
    createAirPrefilteredEnvironment,
    prefilterAirEnvironment,
} from '../../src/air/rendering/environment-prefilter';

const pano = (fn: (u: number, v: number) => number) => {
    const width = 32;
    const height = 16;
    return {
        width,
        height,
        radiance: new Float32Array(
            Array.from({ length: width * height * 3 }, (_, i) => {
                const pixel = Math.floor(i / 3);
                return fn(((pixel % width) + 0.5) / width, (Math.floor(pixel / width) + 0.5) / height) / (1 + (i % 3));
            }),
        ),
    };
};
const decode = (data: Uint8Array, offset = 0) =>
    [0, 1, 2].map((c) => (data[offset + c] * 1.1 ** (data[offset + 3] - 128)) / 255);

describe('runtime equirectangular GGX prefilter', () => {
    test('every mip retains constant HDR radiance and native LOD schedule', async () => {
        const result = await prefilterAirEnvironment(
            pano(() => 2.4),
            { source: 'constant', faceSize: 4 },
        );
        expect(result.contract.roughnessLevels).toEqual([0, 1 / 3, 2 / 3]);
        for (const [level, faces] of result.faces.entries()) {
            for (const bytes of Object.values(faces)) {
                expect(bytes.length).toBe(4 * (4 >> level) ** 2);
                for (let i = 0; i < bytes.length; i += 4) {
                    const color = decode(bytes, i);
                    for (const [channel, value] of color.entries())
                        expect(Math.abs(value - 2.4 / (channel + 1))).toBeLessThan(0.007);
                }
            }
        }
    });

    test('north and south map to the expected native faces; convolution broadens high angular frequencies', async () => {
        const north = await prefilterAirEnvironment(
            pano((_u, v) => (v < 0.28 ? 3 : 0.08)),
            {
                source: 'north cap',
                faceSize: 8,
                samples: 64,
            },
        );
        expect(decode(north.faces[0].top, (4 * 8 + 4) * 4)[0]).toBeGreaterThan(2.9);
        expect(decode(north.faces[0].bottom, (4 * 8 + 4) * 4)[0]).toBeLessThan(0.1);
        const front = north.faces[0].front;
        const maxEdge = Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((x) => decode(front, x * 4)[0]));
        const typical = decode(north.faces.at(-1)!.front)[0];
        expect(typical).toBeGreaterThan(0.12);
        expect(typical).toBeLessThan(Math.max(1, maxEdge));
    });

    test('rejects malformed pixels and cancels after yielding', async () => {
        await expect(
            prefilterAirEnvironment(
                pano(() => NaN),
                { source: 'invalid' },
            ),
        ).rejects.toThrow(/radiance/);
        const controller = new AbortController();
        const promise = prefilterAirEnvironment(
            pano(() => 1),
            { source: 'abort', faceSize: 32, signal: controller.signal },
        );
        controller.abort();
        await expect(promise).rejects.toHaveProperty('name', 'AbortError');
    });

    test('uploads explicit native baked levels and supports idempotent disposal', async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
        const data = await prefilterAirEnvironment(
            pano(() => 1),
            { source: 'native', faceSize: 4 },
        );
        const handle = createAirPrefilteredEnvironment(data);
        expect(handle.texture.isUsingOfflineMipmaps()).toBe(true);
        expect(handle.texture.isRGBE).toBe(true);
        expect(handle.texture.mipmapLevel).toBe(3);
        handle.dispose();
        expect(() => handle.dispose()).not.toThrow();
    });
});
