import { createAirApp } from '../../src/air/bootstrap';
import { Mesh } from '../../src/cocos/3d/assets/mesh';
import { MeshUtils } from '../../src/cocos/3d/misc/create-mesh';
import { API, deviceManager, PrimitiveMode } from '../../src/cocos/gfx';

describe('static mesh batch index repacking', () => {
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });

    // Both source meshes contain a single triangle. Only the vertex offset changes.
    test.each([
        [252, 1],
        [253, 2],
        [255, 2],
        [257, 2],
        [65532, 2],
        [65533, 4],
        [65535, 4],
    ])('preserves rebased indices for %i vertices (stride %i)', (vertices, stride) => {
        const left = MeshUtils.createMesh({ positions: new Array(3 * vertices).fill(0), indices: [10, 11, 12] });
        const right = MeshUtils.createMesh({ positions: new Array(9).fill(0), indices: [0, 1, 2] });
        const batch = new Mesh();
        try {
            expect(left.validateMergingMesh(right)).toBe(true);
            expect(batch.merge(left)).toBe(true); // first source initializes the batch
            expect(batch.merge(right, undefined, true)).toBe(true);
            expect(Array.from(batch.readIndices(0)!)).toEqual([10, 11, 12, vertices, vertices + 1, vertices + 2]);
            expect(batch.struct.primitives[0].indexView!.stride).toBe(stride);
            expect(batch.struct.vertexBundles[0].view.count).toBe(vertices + 3);
        } finally {
            batch.destroy();
            left.destroy();
            right.destroy();
        }
    });

    test('mixed-width point primitives record offsets after padding', () => {
        const split = (count: number, first: number[], second: number[]) => {
            const mesh = MeshUtils.createMesh({
                positions: new Array(count * 3).fill(0),
                indices: [...first, ...second],
            });
            const primitive = mesh.struct.primitives[0];
            const indexView = primitive.indexView!;
            const view = (start: number, n: number) => ({
                ...primitive,
                primitiveMode: PrimitiveMode.POINT_LIST,
                indexView: {
                    ...indexView,
                    offset: indexView.offset + start * indexView.stride,
                    length: n * indexView.stride,
                    count: n,
                },
            });
            const splitMesh = new Mesh();
            splitMesh.reset({
                struct: { ...mesh.struct, primitives: [view(0, first.length), view(first.length, second.length)] },
                data: mesh.data,
            });
            mesh.destroy();
            return splitMesh;
        };
        const left = split(252, [10, 11], [12, 13]);
        const right = split(5, [1], [3]);
        const batch = new Mesh();
        try {
            expect(batch.merge(left)).toBe(true);
            expect(batch.merge(right, undefined, true)).toBe(true);
            expect(Array.from(batch.readIndices(0)!)).toEqual([10, 11, 253]);
            expect(Array.from(batch.readIndices(1)!)).toEqual([12, 13, 255]);
            const [first, second] = batch.struct.primitives.map((p) => p.indexView!);
            expect([first.stride, second.stride, second.offset % 2]).toEqual([1, 2, 0]);
            expect(second.offset - first.offset).toBe(4); // 3 bytes + 1 padding byte
        } finally {
            batch.destroy();
            left.destroy();
            right.destroy();
        }
    });

    test('WebGPU uses only supported index widths for small merged references (HEADLESS device API oracle)', () => {
        const activeAPI = jest.spyOn(deviceManager.gfxDevice, 'gfxAPI', 'get').mockReturnValue(API.WEBGPU);
        const left = MeshUtils.createMesh({ positions: new Array(9).fill(0), indices: [0, 1, 2] });
        const right = MeshUtils.createMesh({ positions: new Array(9).fill(0), indices: [0, 1, 2] });
        const batch = new Mesh();
        try {
            expect(batch.merge(left)).toBe(true);
            expect(batch.merge(right, undefined, true)).toBe(true);
            expect(Array.from(batch.readIndices(0)!)).toEqual([0, 1, 2, 3, 4, 5]);
            expect(batch.struct.primitives[0].indexView!.stride).toBe(2);
        } finally {
            batch.destroy();
            left.destroy();
            right.destroy();
            activeAPI.mockRestore();
        }
    });
});
