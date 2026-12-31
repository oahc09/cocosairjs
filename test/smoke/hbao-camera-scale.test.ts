import {
    Camera,
    createAirApp,
    director,
    game,
    Layers,
    Material,
    MeshRenderer,
    Node,
    Scene,
    utils,
    Vec3,
} from '../../src';
import { HBAOPass } from '../../src/cocos/rendering/post-process/passes/hbao-pass';
import { CCObject } from '../../src/cocos/core/data/object';
let app: Awaited<ReturnType<typeof createAirApp>>;
beforeAll(async () => {
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    game.pause();
});
afterAll(async () => {
    await app.close();
});
test.each([false, true])('AO sees bounds from the current camera layer regardless of camera order (%s)', (reverse) => {
    const scene = new Scene('local-ao'),
        meshes: ReturnType<typeof utils.createMesh>[] = [],
        material = new Material();
    material.initialize({ effectName: 'builtin-unlit' });
    try {
        const pairs = [
            [Layers.Enum.DEFAULT, [6, 2, 4]],
            [Layers.Enum.UI_3D, [1, 8, 3]],
        ] as const;
        const cameras = pairs.map(([layer, extents]) => {
            const node = new Node('box'),
                cn = new Node('camera');
            scene.addChild(node);
            scene.addChild(cn);
            node.layer = layer;
            const [x, y, z] = extents;
            const mesh = utils.createMesh({
                positions: [-x, -y, -z, x, -y, -z, 0, y, z],
                indices: [0, 1, 2],
                minPos: new Vec3(-x, -y, -z),
                maxPos: new Vec3(x, y, z),
            });
            meshes.push(mesh);
            const mr = node.addComponent(MeshRenderer);
            mr.mesh = mesh;
            mr.setSharedMaterial(material, 0);
            const camera = cn.addComponent(Camera);
            camera.visibility = layer;
            camera.near = 0.1;
            return { camera, model: mr };
        });
        const otherNode = new Node('no models');
        scene.addChild(otherNode);
        const empty = otherNode.addComponent(Camera);
        empty.visibility = 0;
        empty.near = 0.7;
        app.run(scene);
        game.pause();
        for (const c of cameras) {
            c.model.model!.updateTransform(0);
            c.model.model!.updateWorldBound();
        }
        const pass = new HBAOPass(),
            order = reverse ? [1, 0] : [0, 1];
        const results = order.map((i) => pass.getSceneScale(cameras[i].camera.camera!));
        expect(results[0]).toBeCloseTo(reverse ? 0.1 : 0.2);
        expect(results[1]).toBeCloseTo(reverse ? 0.2 : 0.1);
        expect(pass.getSceneScale(empty.camera!)).toBeCloseTo(0.7);
        cameras[0].model.node.setScale(2, 3, 1);
        director.tick(1 / 60);
        cameras[0].model.model!.updateTransform(director.getTotalFrames());
        cameras[0].model.model!.updateWorldBound();
        expect(pass.getSceneScale(cameras[0].camera.camera!)).toBeCloseTo(0.4);
        expect(pass.getSceneScale(cameras[1].camera.camera!)).toBeCloseTo(0.1);
    } finally {
        scene.destroy();
        CCObject._deferredDestroy();
        for (const mesh of meshes) mesh.destroy();
        material.destroy();
        CCObject._deferredDestroy();
    }
});
