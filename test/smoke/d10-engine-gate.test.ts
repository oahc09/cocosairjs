import {
    ColorAttachment,
    DepthStencilAttachment,
    Format,
    LoadOp,
    SampleCount,
    StoreOp,
} from '../../src/cocos/gfx/base/define';
import { WebGLConstants as GL } from '../../src/cocos/gfx/gl-constants';
import { WebGL2CmdFuncEndRenderPass } from '../../src/cocos/gfx/webgl2/webgl2-commands';
import { WebGL2StateCache } from '../../src/cocos/gfx/webgl2/webgl2-state-cache';
import { normalizeAirOptions } from '../../src/air/app-config';
import { AirBufferUpdateBatch, type AirUpdatableBuffer } from '../../src/air/rendering/buffer-update-ranges';
import {
    SPARK_DEPTH_POLICY,
    SPARK_MIP_DEFAULTS,
    applySparkCovarianceLowPass,
    resolveSparkMipSplatting,
    sparkBlurAmountForSigma,
} from '../../src/air/spark/mip-splatting';

/**
 * D10-11 Engine Gate, slim local evidence (plan §6.2): 4 of the 12 focused
 * tasks, hand-written reference assertions against the real modules.
 * Full per-task suites stay authoritative (attachment-lifecycle,
 * buffer-update-ranges, spark-mip-splatting, api-contracts-farm-surface);
 * this file only proves the four behaviours compose on one candidate.
 *
 * Agent Gate: BLOCKED. No model budget was allocated for the 36 Pair /
 * 72 Run dual-engine agent benchmark, so no agent-generated code was run
 * here and nothing below is Agent Gate evidence. Hardware Gate likewise
 * BLOCKED: headless/jsdom, no physical GPU (see
 * ai/ledgers/upstream-d10-final.md).
 */
describe('D10-11 engine gate (4 focused tasks, local)', () => {
    test('task 1 attachment reuse/discard: only DISCARD attachments invalidate, STORE/default FBO untouched', () => {
        const calls: Record<string, jest.Mock> = {};
        const gl = new Proxy({}, { get: (_, key: string) => calls[key] ?? (calls[key] = jest.fn()) }) as Record<
            string,
            jest.Mock
        >;
        const cache = new WebGL2StateCache();
        cache.initialize(8, 8, 16);
        const device = {
            gl,
            getStateCache: () => cache,
            capabilities: { maxVertexAttributes: 16 },
            extensions: { useVAO: false },
            blitManager: { srcFramebuffer: {}, dstFramebuffer: {} },
        } as never;
        const target = {};
        cache.glFramebuffer = target as never;
        const color = (storeOp: StoreOp) => new ColorAttachment(Format.RGBA8, SampleCount.X1, LoadOp.CLEAR, storeOp);
        const pass = {
            colorAttachments: [color(StoreOp.DISCARD), color(StoreOp.STORE)],
            depthStencilAttachment: new DepthStencilAttachment(
                Format.DEPTH_STENCIL,
                SampleCount.X1,
                LoadOp.CLEAR,
                StoreOp.DISCARD,
                LoadOp.CLEAR,
                StoreOp.STORE,
            ),
        } as never;
        const fbo = { glFramebuffer: target, gpuColorViews: [], gpuDepthStencilView: null, width: 4, height: 4 };
        WebGL2CmdFuncEndRenderPass(device, pass, fbo as never);
        // Reused (STORE) color0+1/depth survive for the next pass; only the
        // declared-discard attachments are invalidated, exactly once.
        expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
        expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [
            GL.COLOR_ATTACHMENT0,
            GL.DEPTH_ATTACHMENT,
        ]);
        // Default framebuffer is never invalidated (conservative).
        WebGL2CmdFuncEndRenderPass(device, pass, { ...fbo, glFramebuffer: null } as never);
        expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
        // Defaults stay conservative so undeclared paths keep old results.
        expect(new ColorAttachment()).toMatchObject({ loadOp: LoadOp.CLEAR, storeOp: StoreOp.STORE });
    });

    test('task 2 partial buffer update: adjacent ranges merge, untouched bytes preserved', () => {
        const image = new Uint8Array(512).fill(0xaa);
        const uploads: Array<{ offset: number; bytes: number }> = [];
        const buffer: AirUpdatableBuffer = {
            size: 512,
            resize: () => undefined,
            update: (data, size = data.byteLength, offset = 0) => {
                uploads.push({ offset, bytes: size });
                image.set(data.subarray(0, size), offset);
            },
        };
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(64, new Uint8Array(16).fill(1)).queue(80, new Uint8Array(16).fill(2));
        batch.queue(256, new Uint8Array(8).fill(3)); // sparse: stays its own upload
        expect(batch.flush()).toEqual({ queued: 3, calls: 2, bytes: 40 });
        expect(uploads).toEqual([
            { offset: 64, bytes: 32 },
            { offset: 256, bytes: 8 },
        ]);
        expect([image[63], image[64], image[80], image[96], image[256], image[264]]).toEqual([
            0xaa, 1, 2, 0xaa, 3, 0xaa,
        ]);
    });

    test('task 3 spark scaling: low-pass bounds sub-pixel splats, DPR-invariant, defaults unchanged', () => {
        // Far splat (sigma 0.25 device px): covariance floored by blurAmount,
        // alpha compensated by sqrt(detOrig/det) <= 1 (no energy gain).
        const far = applySparkCovarianceLowPass({ a: 0.0625, b: 0, d: 0.0625 }, SPARK_MIP_DEFAULTS.blurAmount);
        expect(far.a).toBeCloseTo(0.3625, 6);
        expect(far.alphaScale).toBeGreaterThan(0);
        expect(far.alphaScale).toBeLessThanOrEqual(1);
        expect(far.eigen2).toBeGreaterThan(0); // positive-definite after low-pass
        // Near splat (sigma 3px) barely moves: relative alpha change < 5%.
        const near = applySparkCovarianceLowPass({ a: 9, b: 0, d: 9 }, SPARK_MIP_DEFAULTS.blurAmount);
        expect(1 - near.alphaScale).toBeLessThan(0.05);
        // Same CSS-pixel sigma at DPR 1/2/3 scales blurAmount by DPR^2.
        expect(sparkBlurAmountForSigma(0.55, 2)).toBeCloseTo(sparkBlurAmountForSigma(0.55, 1) * 4, 6);
        // Default policy = upstream defaults; unknown metadata never guessed;
        // Reverse-Z explicitly unsupported, not silently enabled.
        expect(resolveSparkMipSplatting()).toEqual({ trainingMode: 'unknown', blurAmount: 0.3, preBlurAmount: 0 });
        expect(SPARK_DEPTH_POLICY).toMatchObject({ depthTest: true, depthWrite: false, reverseZ: false });
    });

    test('task 4 API error diagnostics: coded, actionable rejections instead of silent failure', () => {
        const codeOf = (fn: () => unknown): string => {
            try {
                fn();
            } catch (error) {
                return (error as { code?: string }).code ?? (error as Error).message;
            }
            throw new Error('expected throw');
        };
        expect(codeOf(() => normalizeAirOptions(undefined as never))).toBe('AIR_E_APP_OPTIONS');
        expect(codeOf(() => normalizeAirOptions({ canvas: '#missing' } as never))).toBe('AIR_E_CANVAS');
        expect(codeOf(() => normalizeAirOptions({ canvas: '#x', physics: 'nope' } as never))).toBe(
            'AIR_E_PHYSICS_BACKEND',
        );
        // Spark option errors name the offending field and the constraint.
        expect(() => resolveSparkMipSplatting({ blurAmount: -1 })).toThrow(/blurAmount must be a finite number >= 0/);
        expect(() => resolveSparkMipSplatting({ blurAmount: 0.3, sigmaCssPixels: 0.5 })).toThrow(/not both/);
        // Buffer batch rejects out-of-range queueing rather than corrupting.
        const buffer: AirUpdatableBuffer = { size: 64, resize: () => undefined, update: () => undefined };
        expect(() => new AirBufferUpdateBatch(buffer).queue(60, new Uint8Array(8))).toThrow();
    });
});
