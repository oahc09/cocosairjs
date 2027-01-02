import { createAirApp, game, geometry, Material, MeshRenderer, Node, Scene, utils } from '../../src';

const { AABB, Line, Ray, Triangle, intersect } = geometry;
const box = new AABB(0, 0, 0, 1, 1, 1);
const triangle = new Triangle(1, 0, -1, 1, 0, 1, -1, 0, 0);
const rayAt = (x: number, dx = 0) => new Ray(x, -3, 0, dx, 1, 0);

describe('parallel ray / closed AABB slabs', () => {
    test.each([0, -0])('both inclusive faces with direction %p', (zero) => {
        expect([-1, 0, 1, 1.125].map((x) => intersect.rayAABB(rayAt(x, zero), box))).toEqual([2, 2, 2, 0]);
    });

    test('all three axes, reversed travel and a corner edge', () => {
        expect(intersect.rayAABB(new Ray(3, 1, -1, -1, 0, 0), box)).toBe(2);
        expect(intersect.rayAABB(new Ray(1, -1, -3, 0, 0, 1), box)).toBe(2);
    });

    test('exit distance from inside, behind the ray, and zero-length ray', () => {
        expect(intersect.rayAABB(new Ray(0, 0, 0, 0, 0, 1), box)).toBe(1);
        expect(intersect.rayAABB(new Ray(0, -3, 0, 0, -1, 0), box)).toBe(0);
        expect(intersect.rayAABB(new Ray(0, 0, 0, 0, -0, 0), box)).toBe(0);
    });

    test('nonzero near-parallel direction can enter a slab', () => {
        const offset = 2 ** -40;
        expect(intersect.rayAABB(new Ray(1 + offset, -3, 0, -offset, 1, 0), box)).toBe(2);
    });

    test('finite segment reaches a face, but a shorter segment does not', () => {
        expect(intersect.lineAABB(new Line(1, -3, 0, 1, -1, 0), box)).toBe(2);
        expect(intersect.lineAABB(new Line(1, -3, 0, 1, -2, 0), box)).toBe(0);
    });
});

describe('real mesh edge picking agrees with the triangle narrow phase', () => {
    let mesh: ReturnType<typeof utils.createMesh>;
    let scene: Scene;
    let material: Material;
    let renderer: MeshRenderer;
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        const app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
        scene = new Scene('parallel-edge');
        app.run(scene);
        game.pause();
        mesh = utils.createMesh({ positions: [1, 0, -1, 1, 0, 1, -1, 0, 0], indices: [0, 1, 2] }, undefined, {
            calculateBounds: true,
        });
        const node = new Node('triangle');
        scene.addChild(node);
        renderer = node.addComponent(MeshRenderer);
        material = new Material();
        material.initialize({ effectName: 'builtin-unlit' });
        renderer.mesh = mesh;
        renderer.setSharedMaterial(material, 0);
        renderer.model!.updateWorldBound();
    });
    afterAll(() => {
        scene.destroy();
        mesh.destroy();
        material.destroy();
    });
    test.each([
        ['edge +0', 1, 0, 3],
        ['edge -0', 1, -0, 3],
        ['interior', 0, 0, 3],
        ['outside', 1.125, 0, 0],
    ] as const)('%s: triangle, rendering submesh, mesh, model', (_label, x, dx, expected) => {
        const ray = rayAt(x, dx);
        expect(intersect.rayTriangle(ray, triangle)).toBe(expected);
        const sub = mesh.renderingSubMeshes[0];
        expect(sub.geometricInfo.positions.length).toBe(9);
        expect(renderer.model!.worldBounds).not.toBeNull();
        expect([
            intersect.raySubMesh(ray, sub),
            intersect.rayMesh(ray, mesh),
            intersect.rayModel(ray, renderer.model!),
        ]).toEqual([expected, expected, expected]);
    });
});
