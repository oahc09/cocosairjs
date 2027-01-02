import { TextDecoder, TextEncoder } from 'util';
import { GLTFLoader, SkinnedMeshRenderer, Animation, gfx, createAirApp, Scene, game } from '../../src';
import { nodeRequire } from '../shims';
import { bindAnimationTable } from '../../tools/recipes/asset-stream/animator';
const { convertScene } = nodeRequire(nodeRequire('path').resolve('tools/build/unity-scene.cjs'));

function hierarchy() {
    const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    return {
        version: 1,
        initialState: 'idle',
        states: [
            {
                name: 'idle',
                clip: 'swim',
                loop: true,
                speed: 0,
                edges: [
                    {
                        to: 'moving',
                        fade: 0,
                        exitTime: -1,
                        conditions: [{ name: 'speed', mode: 'Greater', threshold: 0 }],
                    },
                ],
            },
            { name: 'moving', clip: 'swim', loop: true, speed: 1, edges: [] },
        ],
        materials: [{ name: 'Brass', shader: 'Standard', color: [0.5, 0.3, 0.1, 1], metallic: 0.8, smoothness: 0.75 }],
        nodes: [
            { ...transform, parent: -1, name: 'Root' },
            { ...transform, parent: 0, name: 'joint', position: [1, 0, 0] },
            {
                ...transform,
                parent: 0,
                name: 'skin',
                positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
                normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
                uv: [0, 0, 1, 0, 0, 1],
                bones: [1],
                joints: Array(12).fill(0),
                weights: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
                bindPoses: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 1],
                parts: [{ indices: [0, 1, 2], material: 0 }],
            },
        ],
        clips: [
            {
                name: 'swim',
                times: [0, 1],
                tracks: [
                    {
                        node: 1,
                        position: [1, 0, 0, 2, 0, 0],
                        rotation: [0, 0, 0, 1, 0, 0, 0, 1],
                        scale: [1, 1, 1, 1, 1, 1],
                    },
                ],
            },
        ],
    };
}

test('Unity hierarchy compiles into an AIR-loadable GLB with reflected winding, bind pose and animation', async () => {
    Object.assign(globalThis, { TextEncoder, TextDecoder });
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    const app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    const { glb, warnings, controller } = convertScene(hierarchy());
    expect(warnings).toHaveLength(1);
    const asset = await new GLTFLoader().parseAsync(new Uint8Array(glb).buffer);
    const instance = asset.instantiate();
    const scene = new Scene('Migration');
    scene.addChild(instance.root);
    app.run(scene);
    game.pause();
    try {
        const skin = instance.root.getComponentsInChildren(SkinnedMeshRenderer)[0];
        expect(skin.skeleton!.bindposes[0].m12).toBeCloseTo(1);
        expect(Array.from(skin.mesh!.readIndices(0)!)).toEqual([0, 2, 1]);
        expect(skin.mesh!.readAttribute(0, gfx.AttributeName.ATTR_POSITION)![3]).toBeCloseTo(-1);
        expect(skin.mesh!.readAttribute(0, gfx.AttributeName.ATTR_TEX_COORD)![1]).toBeCloseTo(1);
        const state = instance.root.getComponent(Animation)!.getState('swim');
        const animator = bindAnimationTable(instance, controller);
        expect(state.speed).toBe(0);
        animator.set('speed', 1);
        animator.update();
        expect(animator.state).toBe('moving');
        expect(state.speed).toBe(1);
        state.setTime(0.5);
        state.sample();
        expect(instance.root.getChildByPath(skin.skeleton!.joints[0])!.position.x).toBeCloseTo(-1.5);
    } finally {
        instance.dispose();
        asset.destroy();
        await app.close?.();
    }
});
test('invalid references are rejected before producing a model', () => {
    const bad = hierarchy();
    bad.nodes[2].parts![0].indices[2] = 3;
    expect(() => convertScene(bad)).toThrow(/Index out of range/);
});
