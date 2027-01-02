import { createAirApp, Scene, Node, MeshRenderer, Material, Vec3, BatchingUtility, utils, game, gfx } from '../../src';
import { Mesh } from '../../src/cocos/3d/assets/mesh';
import { CCObject } from '../../src/cocos/core/data/object';

describe('BatchingUtility preserves indexed world positions in the output node coordinate system', () => {
    let app: Awaited<ReturnType<typeof createAirApp>>;
    let scene: Scene;
    let assets: (Mesh | Material)[];
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    beforeEach(() => {
        scene = new Scene('batch-space');
        app.run(scene);
        game.pause();
        assets = [];
    });
    afterEach(() => {
        scene.destroy();
        CCObject._deferredDestroy();
        for (const asset of assets) asset.destroy();
        CCObject._deferredDestroy();
    });
    function child(parent: Node, name: string, x: number) {
        const n = new Node(name);
        parent.addChild(n);
        n.setPosition(x, 0, 0);
        return n;
    }
    function worldVertices(renderer: MeshRenderer) {
        const mesh = renderer.mesh!;
        const pos = mesh.readAttribute(0, gfx.AttributeName.ATTR_POSITION)!;
        return Array.from(mesh.readIndices(0)!, (idx) => {
            const p = Vec3.transformMat4(
                new Vec3(),
                new Vec3(pos[idx * 3], pos[idx * 3 + 1], pos[idx * 3 + 2]),
                renderer.node.worldMatrix,
            );
            return [p.x, p.y, p.z];
        });
    }
    test.each(['equal-world', 'distinct', 'nested', 'rotated-and-scaled'])('%s', (mode) => {
        const sources = child(scene, 'source root', 0.125);
        const isNested = mode === 'nested' || mode === 'rotated-and-scaled';
        const parent = isNested ? child(scene, 'output parent', 0.25) : scene;
        const output = child(parent, 'output', isNested ? -0.5 : mode === 'equal-world' ? 0.125 : -0.25);
        if (mode === 'rotated-and-scaled') {
            parent.setRotationFromEuler(0, 0, 45);
            output.setScale(2, 2, 2);
        }
        const mat = new Material();
        mat.initialize({ effectName: 'builtin-unlit' });
        assets.push(mat);
        const left = new Array<number>(252 * 3).fill(0);
        left.splice(30, 9, -0.5, 0, 0, -0.375, 0, 0, -0.5, 0.25, 0);
        const renderers = [left, [0.5, 0, 0, 0.625, 0, 0, 0.5, 0.25, 0]].map((positions, i) => {
            const node = child(sources, 'triangle', 0);
            if (mode === 'rotated-and-scaled' && i === 0) node.setRotationFromEuler(0, 0, 30);
            const r = node.addComponent(MeshRenderer);
            r.mesh = utils.createMesh({ positions, indices: i === 0 ? [10, 11, 12] : [0, 1, 2] });
            r.setSharedMaterial(mat, 0);
            assets.push(r.mesh);
            return r;
        });
        const expected = renderers.flatMap(worldVertices);
        const input = renderers.map((r) => Array.from(r.mesh!.readIndices(0)!));
        expect(input).toEqual([
            [10, 11, 12],
            [0, 1, 2],
        ]);
        if (mode !== 'rotated-and-scaled') expect([expected[0][0], expected[3][0]]).toEqual([-0.375, 0.625]);
        expect(BatchingUtility.batchStaticModel(sources, output)).toBe(true);
        const result = output.getComponent(MeshRenderer)!;
        assets.push(result.mesh!);
        expect(renderers.map((r) => r.enabled)).toEqual([false, false]);
        expect(result.node).toBe(output);
        expect(renderers.map((r) => Array.from(r.mesh!.readIndices(0)!))).toEqual(input);
        expect(Array.from(result.mesh!.readIndices(0)!)).toEqual([10, 11, 12, 252, 253, 254]);
        const actual = worldVertices(result);
        expect(actual.length).toBe(expected.length);
        for (let i = 0; i < actual.length; i++) {
            for (let j = 0; j < 3; j++) expect(actual[i][j]).toBeCloseTo(expected[i][j], 5);
        }
    });
});
