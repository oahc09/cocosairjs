/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Vec3 } from '../../src/cocos/core/math';
import { Node, Scene } from '../../src/cocos/scene-graph';
import { director } from '../../src/cocos/game/director';
import {
    BoxCollider,
    CapsuleCollider,
    EAxisDirection,
    PhysicsSystem,
    SphereCollider,
} from '../../src/cocos/physics/framework';
import { selector } from '../../src/cocos/physics/framework/physics-selector';
import { BuiltInWorld } from '../../src/cocos/physics/cocos/builtin-world';
import { BuiltinBoxShape } from '../../src/cocos/physics/cocos/shapes/builtin-box-shape';
import { BuiltinSphereShape } from '../../src/cocos/physics/cocos/shapes/builtin-sphere-shape';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

describe('public bounding spheres of active builtin colliders', () => {
    let scene: Scene;
    let node: Node;
    beforeAll(() => {
        selector.register('builtin', {
            PhysicsWorld: BuiltInWorld,
            BoxShape: BuiltinBoxShape,
            SphereShape: BuiltinSphereShape,
            CapsuleShape: BuiltinCapsuleShape,
        });
        PhysicsSystem.constructAndRegister();
    });
    beforeEach(() => {
        scene = new Scene('bounds');
        director._nodeActivator.activateNode(scene, true);
        node = new Node('body');
        node.active = false;
        scene.addChild(node);
    });
    afterEach(() => {
        director._nodeActivator.activateNode(scene, false);
        scene.destroy();
    });

    test('rotated, non-uniformly scaled box uses its oriented half diagonal, not its world AABB', () => {
        node.setPosition(5, 7, 3);
        node.setScale(2, 1, 0.5);
        node.setRotationFromEuler(0, 0, 45);
        const box = node.addComponent(BoxCollider);
        box.size = new Vec3(2, 4, 8);
        node.active = true;
        const bound = box.boundingSphere;
        expect(bound.radius).toBeCloseTo(Math.sqrt(12), 10);
        expect(bound.center).toEqual(new Vec3(5, 7, 3));
        expect(box.worldBounds.halfExtents.length()).toBeGreaterThan(bound.radius);
    });

    test('sphere follows local center, node transform, radius edits and repeated reads', () => {
        node.setPosition(10, 20, 30);
        node.setScale(2, 1, 1);
        const sphere = node.addComponent(SphereCollider);
        sphere.radius = 0.25;
        sphere.center = new Vec3(1, 2, 3);
        node.active = true;
        const bound = sphere.boundingSphere;
        expect(bound.radius).toBeCloseTo(0.5, 10);
        expect(bound.center).toEqual(new Vec3(12, 22, 33));
        node.setPosition(-10, 0, 0);
        sphere.radius = 1.5;
        PhysicsSystem.instance.syncSceneToPhysics();
        expect(sphere.boundingSphere).toBe(bound);
        expect(bound.radius).toBeCloseTo(3, 10);
        expect(bound.center).toEqual(new Vec3(-8, 2, 3));
    });

    test.each([
        [EAxisDirection.X_AXIS, 2],
        [EAxisDirection.Y_AXIS, 3],
        [EAxisDirection.Z_AXIS, 4],
    ])('capsule radius encloses both spherical tips on axis %s', (axis, scale) => {
        node.setPosition(4, 5, 6);
        node.setScale(2, 3, 4);
        node.setRotationFromEuler(17, 29, 43);
        const capsule = node.addComponent(CapsuleCollider);
        capsule.radius = 0.5;
        capsule.cylinderHeight = 5;
        capsule.direction = axis;
        node.active = true;
        expect(capsule.boundingSphere.radius).toBeCloseTo(3 * scale, 10);
        expect(capsule.boundingSphere.center).toEqual(new Vec3(4, 5, 6));
    });

    test('zero cylinder height follows the spherical cap, not a unit sphere', () => {
        const capsule = node.addComponent(CapsuleCollider);
        capsule.cylinderHeight = 0;
        capsule.radius = 0.25;
        node.active = true;
        expect(capsule.boundingSphere.radius).toBe(0.25);
    });

    test('control: configured unit sphere at the origin and its world bounds agree', () => {
        const sphere = node.addComponent(SphereCollider);
        sphere.radius = 1;
        node.active = true;
        expect(sphere.boundingSphere.radius).toBe(1);
        expect(sphere.boundingSphere.center).toEqual(new Vec3());
        expect(sphere.worldBounds.halfExtents).toEqual(new Vec3(1, 1, 1));
    });
});
