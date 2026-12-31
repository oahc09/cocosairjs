/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Node, Scene } from '../../src/cocos/scene-graph';
import { director } from '../../src/cocos/game/director';
import { CapsuleCollider, EAxisDirection, PhysicsSystem } from '../../src/cocos/physics/framework';
import { selector } from '../../src/cocos/physics/framework/physics-selector';
import { BuiltInWorld } from '../../src/cocos/physics/cocos/builtin-world';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

describe('builtin capsule initial collider dimensions', () => {
    let scene: Scene;
    beforeAll(() => {
        selector.register('builtin', { PhysicsWorld: BuiltInWorld, CapsuleShape: BuiltinCapsuleShape });
        PhysicsSystem.constructAndRegister();
    });
    beforeEach(() => {
        scene = new Scene('capsule-test');
        director._nodeActivator.activateNode(scene, true);
    });
    afterEach(() => {
        director._nodeActivator.activateNode(scene, false);
        scene.destroy();
    });

    function activate(height?: number, axis = EAxisDirection.Y_AXIS) {
        const node = new Node('capsule');
        node.active = false;
        scene.addChild(node);
        const collider = node.addComponent(CapsuleCollider);
        if (height !== undefined) collider.cylinderHeight = height;
        collider.direction = axis;
        expect(collider.shape).toBeNull();
        node.active = true;
        expect(collider.shape).toBeInstanceOf(BuiltinCapsuleShape);
        return collider;
    }

    function extents(collider: CapsuleCollider) {
        const { x, y, z } = collider.worldBounds.halfExtents;
        return [x, y, z];
    }

    test.each([
        [EAxisDirection.X_AXIS, [3, 0.5, 0.5]],
        [EAxisDirection.Y_AXIS, [0.5, 3, 0.5]],
        [EAxisDirection.Z_AXIS, [0.5, 0.5, 3]],
    ] as const)('initial cylinder height follows axis %i', (axis, expected) => {
        expect(extents(activate(5, axis))).toEqual(expected);
    });

    test('zero cylinder height starts as a sphere', () => {
        expect(extents(activate(0))).toEqual([0.5, 0.5, 0.5]);
    });

    test('default dimensions and changes after activation', () => {
        const collider = activate();
        expect(extents(collider)).toEqual([0.5, 1, 0.5]);
        collider.cylinderHeight = 5.25;
        expect(extents(collider)).toEqual([0.5, 3.125, 0.5]);
    });
});
