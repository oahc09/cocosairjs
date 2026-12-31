import { createAirApp, MeshRenderer, Node, Scene, Vec3, Material, utils } from '../../src';
import { AttributeName } from '../../src/cocos/gfx';
const options = { maxSubMeshes: 1, maxSubMeshVertices: 3, maxSubMeshIndices: 3 };
const geo = (extra: boolean, x = 0) => ({
    positions: new Float32Array([x - 1, -1, 0, x + 1, -1, 0, x, 1, 0]),
    indices16: new Uint16Array([0, 1, 2]),
    ...(extra
        ? { normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]) }
        : {}),
    minPos: new Vec3(x - 1, -1, 0),
    maxPos: new Vec3(x + 1, 1, 0),
});
test('live MeshRenderer follows same-Mesh layout replacement but preserves an incremental update IA', async () => {
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    const app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 }),
        scene = new Scene('dynamic layout');
    const mesh = utils.MeshUtils.createDynamicMesh(0, geo(true), undefined, options),
        mat = new Material();
    mat.initialize({ effectName: 'builtin-unlit' });
    const node = new Node('geometry');
    scene.addChild(node);
    const renderer = node.addComponent(MeshRenderer);
    renderer.mesh = mesh;
    renderer.setMaterial(mat, 0);
    app.run(scene);
    try {
        const first = renderer.model!.subModels[0].inputAssembler;
        const update = jest.spyOn(mesh.renderingSubMeshes[0].indexBuffer!, 'update');
        mesh.updateSubMesh(0, geo(true, 0.3));
        expect(update.mock.calls.at(-1)).toHaveLength(1);
        expect(update.mock.calls.at(-1)![0].byteLength).toBe(6);
        expect(renderer.model!.subModels[0].inputAssembler).toBe(first);
        utils.MeshUtils.createDynamicMesh(0, geo(false, 0.6), mesh, options);
        expect(renderer.model!.subModels[0].subMesh).toBe(mesh.renderingSubMeshes[0]);
        const second = renderer.model!.subModels[0].inputAssembler;
        expect(second).not.toBe(first);
        expect(second.attributes.map((a) => a.name)).toEqual([AttributeName.ATTR_POSITION]);
        utils.MeshUtils.createDynamicMesh(0, geo(true, -0.6), mesh, options);
        expect(renderer.model!.subModels[0].subMesh).toBe(mesh.renderingSubMeshes[0]);
        const third = renderer.model!.subModels[0].inputAssembler;
        expect(third).not.toBe(second);
        expect(third.attributes.map((a) => a.name)).toEqual([
            AttributeName.ATTR_POSITION,
            AttributeName.ATTR_NORMAL,
            AttributeName.ATTR_TEX_COORD,
        ]);
    } finally {
        await app.close();
        mesh.destroy();
        mat.destroy();
    }
});
