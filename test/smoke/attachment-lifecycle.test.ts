import {
    Color,
    ColorAttachment,
    DepthStencilAttachment,
    Format,
    LoadOp,
    Rect,
    RenderPassInfo,
    SampleCount,
    StoreOp,
    TextureType,
} from '../../src/cocos/gfx/base/define';
import { WebGLConstants as GL } from '../../src/cocos/gfx/gl-constants';
import { WebGL2CmdFuncBeginRenderPass, WebGL2CmdFuncEndRenderPass } from '../../src/cocos/gfx/webgl2/webgl2-commands';
import { WebGL2DeviceManager } from '../../src/cocos/gfx/webgl2/webgl2-define';
import { WebGL2PrimaryCommandBuffer } from '../../src/cocos/gfx/webgl2/webgl2-primary-command-buffer';
import { WebGL2StateCache } from '../../src/cocos/gfx/webgl2/webgl2-state-cache';
import { WebGPURenderPass } from '../../src/cocos/gfx/webgpu/webgpu-render-pass';
import { normalizeMRTOptions } from '../../src/air/rendering/mrt-options';

/**
 * D10-01 attachment lifecycle: LoadOp/StoreOp must reach the GPU on the
 * default WebGL2 backend, not only on WebGPU. These tests drive the real
 * begin/end command functions against a recording GL stub and assert the
 * exact `invalidateFramebuffer` calls. They prove the declaration is
 * honoured; they do not measure TBDR bandwidth (no physical device here).
 */
function fixture() {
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
    return { device, gl, cache };
}

function pass(colors: ColorAttachment[], depth?: DepthStencilAttachment) {
    return {
        colorAttachments: colors,
        depthStencilAttachment: depth ?? null,
    } as never;
}

function framebuffer(glFramebuffer: object | null, gpuColorViews: unknown[] = []) {
    return {
        glFramebuffer,
        gpuColorViews,
        gpuDepthStencilView: null,
        width: 4,
        height: 4,
    } as never;
}

const color = (storeOp: StoreOp, format = Format.RGBA8) =>
    new ColorAttachment(format, SampleCount.X1, LoadOp.CLEAR, storeOp);
const depthStencil = (depthStoreOp: StoreOp, stencilStoreOp: StoreOp, format = Format.DEPTH_STENCIL) =>
    new DepthStencilAttachment(format, SampleCount.X1, LoadOp.CLEAR, depthStoreOp, LoadOp.CLEAR, stencilStoreOp);

describe('attachment lifecycle (D10-01)', () => {
    test('GFX defaults are conservative: CLEAR load, STORE store', () => {
        expect(new ColorAttachment()).toMatchObject({ loadOp: LoadOp.CLEAR, storeOp: StoreOp.STORE });
        expect(new DepthStencilAttachment()).toMatchObject({
            depthLoadOp: LoadOp.CLEAR,
            depthStoreOp: StoreOp.STORE,
            stencilLoadOp: LoadOp.CLEAR,
            stencilStoreOp: StoreOp.STORE,
        });
        const info = new RenderPassInfo();
        expect(info.colorAttachments).toEqual([]);
        expect(info.depthStencilAttachment.depthStoreOp).toBe(StoreOp.STORE);
    });

    test('MRT helper defaults to STORE and preserves an explicit DISCARD opt-in', () => {
        const config = normalizeMRTOptions({
            width: 4,
            height: 4,
            colorAttachments: [{ format: Format.RGBA8 }, { format: Format.RGBA8, storeOp: StoreOp.DISCARD }],
        });
        expect(config.colors.map((attachment) => attachment.storeOp)).toEqual([StoreOp.STORE, StoreOp.DISCARD]);
        expect(config.colors.map((attachment) => attachment.loadOp)).toEqual([LoadOp.CLEAR, LoadOp.CLEAR]);
    });

    test('WebGPU maps DISCARD store ops to discard (the parity reference)', () => {
        const renderPass = new WebGPURenderPass();
        renderPass.initialize(
            new RenderPassInfo(
                [color(StoreOp.DISCARD), color(StoreOp.STORE)],
                depthStencil(StoreOp.DISCARD, StoreOp.STORE),
            ),
        );
        const descriptor = renderPass.gpuRenderPass.nativeRenderPass;
        expect(descriptor.colorAttachments.map((attachment) => attachment?.storeOp)).toEqual(['discard', 'store']);
        expect(descriptor.depthStencilAttachment?.depthStoreOp).toBe('discard');
        expect(descriptor.depthStencilAttachment?.stencilStoreOp).toBe('store');
    });

    test('WebGL2 end of pass invalidates only DISCARD attachments of an offscreen FBO', () => {
        const { device, gl, cache } = fixture();
        const target = {};
        cache.glFramebuffer = target as never;
        WebGL2CmdFuncEndRenderPass(
            device,
            pass(
                [color(StoreOp.DISCARD), color(StoreOp.STORE), color(StoreOp.DISCARD)],
                depthStencil(StoreOp.DISCARD, StoreOp.STORE),
            ),
            framebuffer(target),
        );
        expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
        expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [
            GL.COLOR_ATTACHMENT0,
            GL.COLOR_ATTACHMENT0 + 2,
            GL.DEPTH_ATTACHMENT,
        ]);
        // Already bound: no redundant rebind.
        expect(gl.bindFramebuffer).not.toHaveBeenCalled();
    });

    test('WebGL2 end of pass rebinds the FBO before invalidating when another target is bound', () => {
        const { device, gl, cache } = fixture();
        const target = {};
        cache.glFramebuffer = {} as never;
        WebGL2CmdFuncEndRenderPass(
            device,
            pass([color(StoreOp.STORE)], depthStencil(StoreOp.DISCARD, StoreOp.DISCARD)),
            framebuffer(target),
        );
        expect(gl.bindFramebuffer).toHaveBeenCalledWith(GL.DRAW_FRAMEBUFFER, target);
        expect(cache.glFramebuffer).toBe(target);
        expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [
            GL.DEPTH_ATTACHMENT,
            GL.STENCIL_ATTACHMENT,
        ]);
        expect(gl.bindFramebuffer.mock.invocationCallOrder[0]).toBeLessThan(
            gl.invalidateFramebuffer.mock.invocationCallOrder[0],
        );
    });

    test('all-STORE passes and the default framebuffer are never invalidated', () => {
        const { device, gl } = fixture();
        WebGL2CmdFuncEndRenderPass(
            device,
            pass([color(StoreOp.STORE)], depthStencil(StoreOp.STORE, StoreOp.STORE)),
            framebuffer({}),
        );
        // Swapchain/default FBO (glFramebuffer === null): browser-owned
        // presentation, skipped even when DISCARD is declared (root.ts).
        WebGL2CmdFuncEndRenderPass(
            device,
            pass([color(StoreOp.DISCARD)], depthStencil(StoreOp.DISCARD, StoreOp.DISCARD)),
            framebuffer(null),
        );
        WebGL2CmdFuncEndRenderPass(device, null, framebuffer({}));
        expect(gl.invalidateFramebuffer).not.toHaveBeenCalled();
        expect(gl.bindFramebuffer).not.toHaveBeenCalled();
    });

    test('UNKNOWN formats and stencil on a depth-only format are skipped', () => {
        const { device, gl } = fixture();
        WebGL2CmdFuncEndRenderPass(
            device,
            pass(
                [color(StoreOp.DISCARD, Format.UNKNOWN)],
                depthStencil(StoreOp.DISCARD, StoreOp.DISCARD, Format.DEPTH),
            ),
            framebuffer({}),
        );
        expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [GL.DEPTH_ATTACHMENT]);
    });

    test('WebGL2 begin of pass still invalidates LoadOp.DISCARD colour and depth/stencil', () => {
        const { device, gl } = fixture();
        const loadDiscard = new ColorAttachment(Format.RGBA8, SampleCount.X1, LoadOp.DISCARD, StoreOp.STORE);
        const depthLoadDiscard = new DepthStencilAttachment(
            Format.DEPTH_STENCIL,
            SampleCount.X1,
            LoadOp.DISCARD,
            StoreOp.STORE,
            LoadOp.DISCARD,
            StoreOp.STORE,
        );
        WebGL2CmdFuncBeginRenderPass(
            device,
            pass([loadDiscard], depthLoadDiscard),
            framebuffer({}),
            new Rect(0, 0, 4, 4),
            [new Color(0, 0, 0, 1)],
            1,
            0,
        );
        expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
        expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [
            GL.COLOR_ATTACHMENT0,
            GL.DEPTH_ATTACHMENT,
            GL.STENCIL_ATTACHMENT,
        ]);
        expect(gl.clear).not.toHaveBeenCalled();
    });

    test('primary command buffer discards after the MSAA resolve blit, exactly once', () => {
        const { device, gl } = fixture();
        const originalDevice = WebGL2DeviceManager.instance;
        WebGL2DeviceManager.setInstance(device);
        try {
            const resolveTex = {
                format: Format.RGBA8,
                glTexture: {},
                glRenderbuffer: null,
                glTarget: GL.TEXTURE_2D,
                isSwapchainTexture: false,
            };
            const gpuTexture = {
                format: Format.RGBA8,
                type: TextureType.TEX2D,
                glTexture: {},
                glRenderbuffer: null,
                glTarget: GL.TEXTURE_2D,
                isSwapchainTexture: false,
                width: 4,
                height: 4,
                depth: 1,
                arrayLayer: 1,
                mipLevel: 1,
                resolveTex,
            };
            const view = {
                format: Format.RGBA8,
                baseLevel: 0,
                levelCount: 1,
                baseLayer: 0,
                layerCount: 1,
                gpuTexture,
            };
            const gpuFramebuffer = framebuffer({}, [view]);
            const gpuRenderPass = pass([color(StoreOp.DISCARD)], depthStencil(StoreOp.DISCARD, StoreOp.DISCARD));
            const commands = new WebGL2PrimaryCommandBuffer();
            commands.beginRenderPass(
                { getGpuRenderPass: () => gpuRenderPass } as never,
                { getGpuFramebuffer: () => gpuFramebuffer } as never,
                new Rect(0, 0, 4, 4),
                [new Color(0, 0, 0, 1)],
                1,
                0,
            );
            commands.endRenderPass();
            // Resolve reads the multisample source first; only then is it discarded.
            expect(gl.blitFramebuffer).toHaveBeenCalledTimes(1);
            expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
            expect(gl.invalidateFramebuffer).toHaveBeenCalledWith(GL.FRAMEBUFFER, [
                GL.COLOR_ATTACHMENT0,
                GL.DEPTH_ATTACHMENT,
                GL.STENCIL_ATTACHMENT,
            ]);
            expect(gl.blitFramebuffer.mock.invocationCallOrder[0]).toBeLessThan(
                gl.invalidateFramebuffer.mock.invocationCallOrder[0],
            );
            // A duplicate end must not discard (or resolve) a second time.
            commands.endRenderPass();
            expect(gl.blitFramebuffer).toHaveBeenCalledTimes(1);
            expect(gl.invalidateFramebuffer).toHaveBeenCalledTimes(1);
        } finally {
            WebGL2DeviceManager.setInstance(originalDevice);
        }
    });
});

describe('WebGPU render-pass PSO compatibility identity', () => {
    function hash(colors: ColorAttachment[], depth = new DepthStencilAttachment(Format.UNKNOWN)) {
        const pass = new WebGPURenderPass();
        pass.initialize(new RenderPassInfo(colors, depth));
        return pass.hash;
    }
    test('different real color formats cannot reuse a cached graphics PSO', () => {
        const rgba8 = hash([color(StoreOp.STORE, Format.RGBA8)]);
        const rgba16 = hash([color(StoreOp.STORE, Format.RGBA16F)]);
        expect(rgba8).not.toBe(rgba16);
        expect(rgba8).not.toBe(0);
        expect(rgba16).not.toBe(0);
    });
    test('sample count and depth format are pipeline compatibility attributes', () => {
        const rgba8 = color(StoreOp.STORE);
        expect(hash([rgba8])).not.toBe(hash([new ColorAttachment(Format.RGBA8, SampleCount.X4)]));
        expect(hash([rgba8])).not.toBe(hash([rgba8], depthStencil(StoreOp.STORE, StoreOp.STORE)));
    });
    test('MRT attachment positions remain part of identity', () => {
        const a = color(StoreOp.STORE, Format.RGBA8),
            b = color(StoreOp.STORE, Format.RGBA16F);
        expect(hash([a, b])).not.toBe(hash([b, a]));
    });
    test('same compatible formats ignore only per-pass load and store controls', () => {
        const a = new ColorAttachment(Format.RGBA8, SampleCount.X1, LoadOp.CLEAR, StoreOp.STORE);
        const b = new ColorAttachment(Format.RGBA8, SampleCount.X1, LoadOp.LOAD, StoreOp.DISCARD);
        expect(hash([a])).toBe(hash([b]));
    });
});
