import { createAirApp, utils } from '../../src';
import { PrimitiveMode } from '../../src/cocos/gfx';
import { validateDynamicCreation } from '../../src/cocos/3d/misc/mesh-validation';

const capacity = { maxSubMeshes: 1, maxSubMeshVertices: 65536, maxSubMeshIndices: 3 };
const positions = new Float32Array(65536 * 3);
let app: Awaited<ReturnType<typeof createAirApp>>;
beforeAll(async () => {
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
});
afterAll(async () => {
    await app.close();
});
test.each([PrimitiveMode.TRIANGLE_LIST, PrimitiveMode.LINE_LIST, PrimitiveMode.POINT_LIST])(
    'a large dynamic list preserves vertex 65535 in its GPU storage and subsequent subviews (mode %s)',
    (mode) => {
        const mesh = utils.MeshUtils.createDynamicMesh(
            0,
            {
                primitiveMode: mode,
                positions,
                indices16: new Uint16Array([0, 1, 65535]),
            },
            undefined,
            capacity,
        );
        try {
            expect(mesh.renderingSubMeshes[0].indexBuffer!.stride).toBe(4);
            expect(Array.from(mesh.readIndices(0)!)).toEqual([0, 1, 65535]);
            mesh.updateSubMesh(0, { indices16: new Uint16Array([123, 2, 65535, 1, 77]).subarray(1, 4) });
            expect(Array.from(mesh.readIndices(0)!)).toEqual([2, 65535, 1]);
            expect(() => mesh.updateSubMesh(0, { indices32: new Uint32Array([2, 65535, 1]) })).toThrow(
                'AIR_E_MESH_INDEX_TYPE',
            );
            expect(Array.from(mesh.readIndices(0)!)).toEqual([2, 65535, 1]);
        } finally {
            mesh.destroy();
        }
    },
);
test('growth inside a reservation never switches GPU buffer generation', () => {
    const mesh = utils.MeshUtils.createDynamicMesh(
        0,
        {
            positions: new Float32Array(9),
            indices16: new Uint16Array([0, 1, 2]),
        },
        undefined,
        capacity,
    );
    try {
        const original = mesh.renderingSubMeshes[0].indexBuffer!;
        mesh.updateSubMesh(0, { positions, indices16: new Uint16Array([0, 1, 65535]) });
        expect(mesh.renderingSubMeshes[0].indexBuffer).toBe(original);
        expect(original.stride).toBe(4);
        expect(Array.from(mesh.readIndices(0)!)).toEqual([0, 1, 65535]);
    } finally {
        mesh.destroy();
    }
});
test.each([
    [65535, PrimitiveMode.TRIANGLE_LIST],
    [65536, PrimitiveMode.TRIANGLE_STRIP],
])('preserves small list storage and strip restart semantics (%s, %s)', (n, mode) => {
    const mesh = utils.MeshUtils.createDynamicMesh(
        0,
        { positions: positions.subarray(0, n * 3), primitiveMode: mode, indices16: new Uint16Array([0, 1, n - 1]) },
        undefined,
        { ...capacity, maxSubMeshVertices: n },
    );
    try {
        expect(mesh.renderingSubMeshes[0].indexBuffer!.stride).toBe(2);
        expect(Array.from(mesh.readIndices(0)!)).toEqual([0, 1, n - 1]);
    } finally {
        mesh.destroy();
    }
});

test('promoted GPU index bytes are charged against the allocation ceiling before allocating', () => {
    const geometry = { positions: new Float32Array(9), indices16: new Uint16Array([0, 1, 2]) };
    expect(() => validateDynamicCreation(geometry, { ...capacity, maxSubMeshIndices: 150_000_000 }, 0)).toThrow(
        'AIR_E_MESH_CAPACITY',
    );
});
