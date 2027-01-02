/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Capsule, intersect, Ray, Sphere } from '../../src/cocos/core/geometry';
import { director } from '../../src/cocos/game/director';
import { Node, Scene } from '../../src/cocos/scene-graph';
import { CapsuleCollider, PhysicsSystem } from '../../src/cocos/physics/framework';
import { selector } from '../../src/cocos/physics/framework/physics-selector';
import { BuiltInWorld } from '../../src/cocos/physics/cocos/builtin-world';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

describe('forward capsule surface distance', () => {
    const capsule = new Capsule(1, 2, 1);
    test.each([
        ['side from center', new Ray(0, 0, 0, 1, 0, 0), 1],
        ['side from offset', new Ray(0.25, 0, 0, 1, 0, 0), 0.75],
        ['forward top from center', new Ray(0, 0, 0, 0, 1, 0), 3],
        ['forward bottom from top half', new Ray(0, 1.8, 0, 0, -1, 0), 4.8],
        ['top from offset', new Ray(0.6, 1, 0, 0, 1, 0), 1.8],
        ['exit through opposite side from cap', new Ray(0, 2.3, 0, 0.8, -0.6, 0), 1.25],
        ['exit through cap from belt', new Ray(0, 1.9, 0, 0.6, 0.8, 0), 0.08 + Math.sqrt(0.9964)],
        ['seam', new Ray(0, 2, 0, 1, 0, 0), 1],
        ['seam entry', new Ray(2, 2, 0, -1, 0, 0), 1],
        ['outside cap entry', new Ray(0, 5, 0, 0, -1, 0), 2],
        ['outside side entry', new Ray(4, 0, 0, -1, 0, 0), 3],
        ['side tangent', new Ray(1, 0, -3, 0, 0, 1), 3],
        ['behind', new Ray(4, 0, 0, 1, 0, 0), 0],
        ['stationary in cap', new Ray(0, 2.5, 0, 0, 0, 0), 0],
    ] as const)('%s', (_, ray, expected) => {
        expect(intersect.rayCapsule(ray, capsule)).toBeCloseTo(expected, 9);
    });

    test.each([0, 1, 2])('translated capsule, local axis %i', (axis) => {
        const shape = new Capsule(1, 2, axis);
        shape.center.set(7, 8, 9);
        shape.updateCache();
        const dir = [0, 0, 0];
        dir[(axis + 1) % 3] = 1;
        const ray = new Ray(7, 8, 9, dir[0], dir[1], dir[2]);
        expect(intersect.resolve(ray, shape)).toBe(1);
    });
    test('zero-length segment agrees with a sphere', () => {
        const ray = new Ray(0.25, 0, 0, 1, 0, 0);
        expect(intersect.rayCapsule(ray, new Capsule(1, 0, 1))).toBe(intersect.raySphere(ray, new Sphere(0, 0, 0, 1)));
    });

    test('builtin world reports the forward exit, respecting maxDistance', () => {
        selector.register('builtin', { PhysicsWorld: BuiltInWorld, CapsuleShape: BuiltinCapsuleShape });
        PhysicsSystem.constructAndRegister();
        const scene = new Scene('raycast');
        director._nodeActivator.activateNode(scene, true);
        try {
            const node = new Node('capsule');
            node.active = false;
            scene.addChild(node);
            const collider = node.addComponent(CapsuleCollider);
            collider.radius = 1;
            collider.cylinderHeight = 4;
            node.active = true;
            const physics = PhysicsSystem.instance;
            physics.physicsWorld.syncSceneToPhysics();
            const ray = new Ray(0.25, 0, 0, 1, 0, 0);
            expect(physics.raycastClosest(ray, 0xffffffff, 0.74)).toBe(false);
            expect(physics.raycastClosest(ray, 0xffffffff, 0.75)).toBe(true);
            expect(physics.raycastClosestResult.distance).toBe(0.75);
            expect(physics.raycastClosestResult.collider).toBe(collider);
            expect(physics.raycast(ray, 0xffffffff, 0.75)).toBe(true);
            expect(physics.raycastResults.map((r) => [r.collider === collider, r.distance, r.hitPoint.x])).toEqual([
                [true, 0.75, 1],
            ]);
        } finally {
            director._nodeActivator.activateNode(scene, false);
            scene.destroy();
        }
    });
});
