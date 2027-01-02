import {
    createSSGIIndoorScene,
    describeSSGIPrepass,
    gatherSSGIOnce,
    iterateSSGIBounces,
    measureSSGINormalError,
    ssgiOctDecode,
    ssgiOctEncode,
    SSGIPrototype,
    SSGI_GATHER_FRAGMENT_GLSL,
    SSGI_PREPASS_FRAGMENT_GLSL,
    type SSGIGBuffer,
} from '../../src/air/rendering/ssgi-prototype';

/**
 * D10-04 normal prepass + SSGI prototype (R11-R14). CPU reference only:
 * synthetic G-buffer, deterministic seeds; no GPU timing is claimed here.
 */
const scene = createSSGIIndoorScene(48, 36);
const mean = (array: Float32Array): number => array.reduce((sum, v) => sum + v, 0) / array.length;
function regionIndirect(
    indirect: Float32Array,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
): [number, number, number] {
    const sums = [0, 0, 0];
    let count = 0;
    for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
            const i3 = (y * scene.width + x) * 3;
            for (let c = 0; c < 3; c++) sums[c] += indirect[i3 + c];
            count++;
        }
    return [sums[0] / count, sums[1] / count, sums[2] / count];
}

describe('D10-04 SSGI prototype', () => {
    test('R11: static multi-bounce converges; last-8-frame luminance change <= 1%', () => {
        const ssgi = new SSGIPrototype({ mode: 'multi', bounces: 3, samples: 16, radiusPixels: 24 });
        const luminances: number[] = [];
        let last = ssgi.frame(scene);
        luminances.push(last.meanCompositeLuminance);
        for (let frame = 1; frame < 64; frame++) {
            last = ssgi.frame(scene);
            luminances.push(last.meanCompositeLuminance);
        }
        let maxChange = 0;
        for (let frame = 56; frame < 64; frame++)
            maxChange = Math.max(
                maxChange,
                Math.abs(luminances[frame] - luminances[frame - 1]) / luminances[frame - 1],
            );
        // eslint-disable-next-line no-console
        console.log(
            `R11 frames 1/8/32/64 luminance=${[0, 7, 31, 63].map((i) => luminances[i].toFixed(5)).join('/')} ` +
                `last8 max change=${(maxChange * 100).toFixed(4)}% history=${last.historyUsedFraction.toFixed(3)}`,
        );
        expect(maxChange).toBeLessThanOrEqual(0.01);
        expect(last.historyUsedFraction).toBeGreaterThan(0.99);
    });

    test('R11: colour bounce direction and off < single < multi brightness', () => {
        const off = new SSGIPrototype({ mode: 'off' }).frame(scene);
        const single = new SSGIPrototype({ mode: 'single' }).frame(scene);
        const multi = new SSGIPrototype({ mode: 'multi', bounces: 4 }).frame(scene);
        // Back wall near the red left wall vs near the green right wall.
        const left = regionIndirect(multi.indirect, 12, 18, 13, 22);
        const right = regionIndirect(multi.indirect, 30, 36, 13, 22);
        // eslint-disable-next-line no-console
        console.log(
            `R11 mean composite off=${off.meanCompositeLuminance.toFixed(5)} single=${single.meanCompositeLuminance.toFixed(5)} ` +
                `multi=${multi.meanCompositeLuminance.toFixed(5)} indirect single=${single.meanIndirectLuminance.toFixed(5)} ` +
                `multi=${multi.meanIndirectLuminance.toFixed(5)} leftRGB=${left.map((v) => v.toFixed(4)).join(',')} ` +
                `rightRGB=${right.map((v) => v.toFixed(4)).join(',')}`,
        );
        expect(mean(off.indirect)).toBe(0);
        expect(single.meanIndirectLuminance).toBeGreaterThan(0.01);
        expect(multi.meanIndirectLuminance).toBeGreaterThan(single.meanIndirectLuminance);
        expect(left[0]).toBeGreaterThan(left[1]); // Red wall tints the back wall red.
        expect(right[1]).toBeGreaterThan(right[0]); // Green wall tints it green.
        // Multi-bounce iteration is a contraction: residuals strictly decay.
        const { residuals } = iterateSSGIBounces(scene, 6);
        // eslint-disable-next-line no-console
        console.log(`R11 bounce residuals=${residuals.map((v) => v.toFixed(6)).join('/')}`);
        for (let i = 1; i < residuals.length; i++) expect(residuals[i]).toBeLessThan(residuals[i - 1]);
    });

    test('R12: camera cut / large shift / resize / reset leave no history pollution', () => {
        const fresh = new SSGIPrototype({ mode: 'multi', bounces: 3 }).frame(scene, { seed: 7 });
        const ssgi = new SSGIPrototype({ mode: 'multi', bounces: 3 });
        for (let frame = 0; frame < 4; frame++) ssgi.frame(scene);
        const cut = ssgi.frame(scene, { seed: 7, cut: true });
        expect(cut.historyUsedFraction).toBe(0);
        expect(Array.from(cut.indirect)).toEqual(Array.from(fresh.indirect));

        for (let frame = 0; frame < 3; frame++) ssgi.frame(scene);
        const shifted = ssgi.frame(scene, { seed: 7, cameraShiftPixels: [1000, 0] });
        expect(shifted.historyUsedFraction).toBe(0);
        expect(Array.from(shifted.indirect)).toEqual(Array.from(fresh.indirect));

        const smallShift = ssgi.frame(scene, { cameraShiftPixels: [2, 0] });
        expect(smallShift.historyUsedFraction).toBeGreaterThan(0.5);
        expect(smallShift.historyUsedFraction).toBeLessThan(1);

        const resizedScene = createSSGIIndoorScene(32, 24);
        const resized = ssgi.frame(resizedScene, { seed: 7 });
        const freshResized = new SSGIPrototype({ mode: 'multi', bounces: 3 }).frame(resizedScene, { seed: 7 });
        expect(resized.historyUsedFraction).toBe(0);
        expect(Array.from(resized.indirect)).toEqual(Array.from(freshResized.indirect));

        ssgi.frame(scene);
        ssgi.reset();
        const afterReset = ssgi.frame(scene, { seed: 7 });
        expect(afterReset.historyUsedFraction).toBe(0);
        expect(Array.from(afterReset.indirect)).toEqual(Array.from(fresh.indirect));
    });

    test('R12: disocclusion rejects history where the occluder was removed', () => {
        const occluded = createSSGIIndoorScene(48, 36, { occluder: true });
        const ssgi = new SSGIPrototype({ mode: 'single' });
        for (let frame = 0; frame < 4; frame++) ssgi.frame(occluded);
        const revealed = ssgi.frame(scene, { seed: 3 });
        const fresh = new SSGIPrototype({ mode: 'single' }).frame(scene, { seed: 3 });
        let revealedPixels = 0;
        for (let y = 0; y < scene.height; y++)
            for (let x = 0; x < scene.width; x++) {
                const i = y * scene.width + x;
                if (Math.abs(occluded.depth[i] - scene.depth[i]) > 0.5) {
                    revealedPixels++;
                    expect(revealed.validityMask[i]).toBe(0);
                    for (let c = 0; c < 3; c++) expect(revealed.indirect[i * 3 + c]).toBe(fresh.indirect[i * 3 + c]);
                }
            }
        // eslint-disable-next-line no-console
        console.log(`R12 disoccluded pixels=${revealedPixels} history=${revealed.historyUsedFraction.toFixed(3)}`);
        expect(revealedPixels).toBeGreaterThan(50);
        expect(revealed.historyUsedFraction).toBeLessThan(1);
    });

    test('R13: normal encoding A/B error and prepass attachment bytes', () => {
        const results = (['oct8', 'rgb8', 'rg16f-oct', 'rgba16f'] as const).map((encoding) =>
            measureSSGINormalError(encoding),
        );
        for (const result of results)
            // eslint-disable-next-line no-console
            console.log(
                `R13 ${result.encoding} mean=${result.meanDegrees.toFixed(4)}deg p95=${result.p95Degrees.toFixed(4)}deg ` +
                    `max=${result.maxDegrees.toFixed(4)}deg samples=${result.samples}`,
            );
        const [oct8, rgb8, rg16f, rgba16f] = results;
        expect(oct8.maxDegrees).toBeLessThan(1);
        // Same RGBA8 bytes: rgb8 spends 3 channels on the normal and is more
        // accurate; oct8's win is the spare B channel (roughness), not error.
        expect(rgb8.meanDegrees).toBeLessThan(oct8.meanDegrees);
        expect(rg16f.meanDegrees).toBeLessThan(oct8.meanDegrees / 10);
        expect(rg16f.maxDegrees).toBeLessThan(oct8.maxDegrees / 5);
        expect(rgba16f.maxDegrees).toBeLessThan(oct8.maxDegrees / 10);

        const octPrepass = describeSSGIPrepass({ width: 1920, height: 1080, encoding: 'oct8' });
        const floatPrepass = describeSSGIPrepass({ width: 1920, height: 1080, encoding: 'rgba16f' });
        const velocityPrepass = describeSSGIPrepass({ width: 1920, height: 1080, velocity: true });
        // eslint-disable-next-line no-console
        console.log(
            `R13 prepass oct8=${octPrepass.totalBytesPerPixel}B/px (${(octPrepass.totalBytes / 1048576).toFixed(2)}MiB@1080p) ` +
                `rgba16f=${floatPrepass.totalBytesPerPixel}B/px velocity=${velocityPrepass.totalBytesPerPixel}B/px`,
        );
        expect(octPrepass.colorAttachments[0].format).toBe('RGBA8');
        expect(octPrepass.totalBytesPerPixel).toBe(8); // RGBA8 normal + logical DEPTH24.
        expect(floatPrepass.totalBytesPerPixel).toBe(12);
        expect(velocityPrepass.totalBytesPerPixel).toBe(12);
        expect(() => describeSSGIPrepass({ width: 0, height: 10 })).toThrow(/AIR_E_SSGI_PROTOTYPE/);
        expect(() => describeSSGIPrepass({ width: 10, height: 10, encoding: 'rg8' as never })).toThrow(
            /AIR_E_SSGI_PROTOTYPE/,
        );
    });

    test('R14: first frame has no history; no NaN/Inf; energy cap holds', () => {
        for (const mode of ['single', 'multi'] as const) {
            const ssgi = new SSGIPrototype({ mode, bounces: 4, energyCap: 0.5 });
            const first = ssgi.frame(scene);
            expect(first.historyUsedFraction).toBe(0);
            expect(first.validityMask.every((v) => v === 0)).toBe(true);
            let result = first;
            for (let frame = 0; frame < 8; frame++) result = ssgi.frame(scene);
            for (const value of result.composite) expect(Number.isFinite(value)).toBe(true);
            for (const value of result.indirect) {
                expect(Number.isFinite(value)).toBe(true);
                expect(value).toBeGreaterThanOrEqual(0);
                expect(value).toBeLessThanOrEqual(0.5);
            }
        }
        // Background pixels (valid=0, depth=+Infinity) stay finite and dark.
        const withBackground: SSGIGBuffer = {
            ...scene,
            albedo: Float32Array.from(scene.albedo),
            direct: Float32Array.from(scene.direct),
            valid: Uint8Array.from(scene.valid),
            depth: Float32Array.from(scene.depth),
        };
        for (let i = 0; i < 200; i++) {
            withBackground.valid[i] = 0;
            withBackground.depth[i] = Infinity;
            withBackground.direct.fill(0, i * 3, i * 3 + 3);
        }
        const indirect = gatherSSGIOnce(withBackground, withBackground.direct);
        for (const value of indirect) expect(Number.isFinite(value)).toBe(true);
        for (let i = 0; i < 200; i++) expect(indirect[i * 3]).toBe(0);
        // Invalid inputs are rejected, not silently propagated.
        expect(() => new SSGIPrototype({ strength: 1 })).toThrow(/AIR_E_SSGI_PROTOTYPE/);
        expect(() => gatherSSGIOnce(scene, new Float32Array(3))).toThrow(/AIR_E_SSGI_PROTOTYPE/);
        const nanScene: SSGIGBuffer = { ...scene, direct: Float32Array.from(scene.direct) };
        nanScene.direct[0] = NaN;
        expect(() => new SSGIPrototype().frame(nanScene)).toThrow(/AIR_E_SSGI_PROTOTYPE/);
    });

    test('R14: GLSL fragments exist for future GPU wiring and state their bounds', () => {
        expect(ssgiOctEncode(0, 0, 1)).toEqual([0.5, 0.5]);
        expect(ssgiOctEncode(0, 0, -1)).toEqual([1, 1]);
        const normals: Array<[number, number, number]> = [
            [0, 0, -1],
            [0, 0, 1],
            [0, 0.6, -0.8],
            [0, -0.6, -0.8],
            [0.6, 0, -0.8],
            [-0.6, 0, -0.8],
        ];
        for (const normal of normals) {
            const [u, v] = ssgiOctEncode(...normal);
            const decoded: number[] = [];
            ssgiOctDecode(u, v, decoded);
            for (let c = 0; c < 3; c++) expect(decoded[c]).toBeCloseTo(normal[c], 7);
        }

        // GLSL sign(0.0) would collapse the encoded negative pole onto the positive pole.
        expect(SSGI_PREPASS_FRAGMENT_GLSL).toContain('* octSignNotZero(n.xy);');
        expect(SSGI_PREPASS_FRAGMENT_GLSL).toContain('layout(location = 0)');
        expect(SSGI_PREPASS_FRAGMENT_GLSL).toContain('octEncode');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('u_history');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('u_historyAlpha < 1.0');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('lessThan(historyUv, vec2(1.0))');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('ivec2 pixel = ivec2(v_uv * vec2(maskSize));');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('texelFetch(u_historyValidity, pixel, 0).r >= 0.5');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('u_energyCap');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('packed.a < 0.5');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('texelFetch(u_normal, pixel, 0)');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('samplePackedNormal(v_uv)');
        expect(SSGI_GATHER_FRAGMENT_GLSL).toContain('samplePackedNormal(sampleUv)');
        expect(SSGI_GATHER_FRAGMENT_GLSL).not.toMatch(/texture\(u_normal,/);
    });
});
