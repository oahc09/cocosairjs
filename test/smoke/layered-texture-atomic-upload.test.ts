import { BufferTextureCopy, Format, TextureType } from '../../src/cocos/gfx/base/define';
import { WebGLConstants as GL } from '../../src/cocos/gfx/gl-constants';
import { WebGL2CmdFuncCopyBuffersToTexture } from '../../src/cocos/gfx/webgl2/webgl2-commands';
import { WebGPUCmdFuncCopyBuffersToTexture } from '../../src/cocos/gfx/webgpu/webgpu-commands';

function fixture(backend: string, type = TextureType.TEX2D_ARRAY, format = Format.RGBA8, width = 16) {
    const writes = jest.fn();
    const bind = jest.fn();
    const gl = { bindTexture: bind, texSubImage3D: writes, compressedTexSubImage3D: writes };
    const device = {
        gl,
        getStateCache: () => ({ glTexUnits: [{ glTexture: null }], texUnit: 0 }),
        nativeDevice: { queue: { writeTexture: writes } },
    };
    const tex = {
        type,
        format,
        width,
        height: 16,
        depth: type === TextureType.TEX3D ? 8 : 1,
        arrayLayer: 8,
        mipLevel: 3,
        flags: 0,
        glTexture: {},
        gpuTexture: {},
        glTarget: type === TextureType.TEX3D ? GL.TEXTURE_3D : GL.TEXTURE_2D_ARRAY,
    };
    const upload = (buffers: ArrayBufferView[], regions: BufferTextureCopy[]) => {
        const command = backend === 'gl' ? WebGL2CmdFuncCopyBuffersToTexture : WebGPUCmdFuncCopyBuffersToTexture;
        command(device as any, buffers, tex as any, regions);
    };
    return { writes, bind, upload };
}
function region() {
    const r = new BufferTextureCopy();
    r.texExtent.width = r.texExtent.height = 2;
    return r;
}
describe.each(['gl', 'gpu'])('%s layered command before first native call', (backend) => {
    test.each(['short view', 'mip bounds', 'slice bounds', 'stride', 'missing source'])(
        'rejects %s in the second write atomically',
        (problem) => {
            const { writes, bind, upload } = fixture(backend),
                a = region(),
                b = region();
            const buffers = [new Uint8Array(16), new Uint8Array(16)];
            b.texSubres.baseArrayLayer = 1;
            if (problem === 'short view') buffers[1] = new Uint8Array(new ArrayBuffer(48), 4, 15);
            else if (problem === 'mip bounds') {
                b.texSubres.mipLevel = 2;
                b.texOffset.x = 3;
            } else if (problem === 'slice bounds') b.texSubres.baseArrayLayer = 8;
            else if (problem === 'stride') b.buffStride = 1;
            else buffers.pop();
            expect(() => upload(buffers, [a, b])).toThrow(/TEXTURE_UPLOAD_/);
            expect(writes).not.toHaveBeenCalled();
            expect(bind).not.toHaveBeenCalled();
        },
    );
    test('3D layout includes padded slices, but not unused trailing padding', () => {
        const { writes, upload } = fixture(backend, TextureType.TEX3D),
            r = region();
        r.buffOffset = 4;
        r.buffStride = 4;
        r.buffTexHeight = 3;
        r.texOffset.z = 1;
        r.texExtent.depth = 2;
        const view = new Uint8Array(new ArrayBuffer(120), 3, 76);
        upload([view], [r]);
        expect(writes).toHaveBeenCalledTimes(1);
        writes.mockClear();
        expect(() => upload([view.subarray(0, 75)], [r])).toThrow(/TEXTURE_UPLOAD_/);
        expect(writes).not.toHaveBeenCalled();
    });
    test('compressed subrect must start on a block; odd extent is accepted at mip edge', () => {
        const { writes, upload } = fixture(backend, TextureType.TEX2D_ARRAY, Format.BC5, 10),
            r = region();
        r.texOffset.x = 2;
        r.texExtent.width = r.texExtent.height = 4;
        expect(() => upload([new Uint8Array(16)], [r])).toThrow(/TEXTURE_UPLOAD_/);
        expect(writes).not.toHaveBeenCalled();
        r.texSubres.mipLevel = 1;
        r.texOffset.x = 4;
        r.texExtent.width = 1;
        upload([new Uint8Array(16)], [r]);
        expect(writes).toHaveBeenCalledTimes(1);
        if (backend === 'gpu') {
            expect(writes.mock.calls[0][3]).toEqual({ width: 4, height: 4, depthOrArrayLayers: 1 });
        } else {
            expect(writes.mock.calls[0].slice(5, 8)).toEqual([1, 4, 1]);
        }
    });
});
