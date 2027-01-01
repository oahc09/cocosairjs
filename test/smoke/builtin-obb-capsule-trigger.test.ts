/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Node, Scene } from '../../src/cocos/scene-graph';
import { Vec3 } from '../../src/cocos/core/math';
import { director } from '../../src/cocos/game/director';
import { BoxCollider, CapsuleCollider, PhysicsSystem } from '../../src/cocos/physics/framework';
import { selector } from '../../src/cocos/physics/framework/physics-selector';
import { BuiltInWorld } from '../../src/cocos/physics/cocos/builtin-world';
import { BuiltinBoxShape } from '../../src/cocos/physics/cocos/shapes/builtin-box-shape';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

test('builtin box trigger only enters after the capsule reaches its rounded edge', () => {
    selector.register('builtin', {
        PhysicsWorld: BuiltInWorld,
        CapsuleShape: BuiltinCapsuleShape,
        BoxShape: BuiltinBoxShape,
    });
    PhysicsSystem.constructAndRegister();
    const world = PhysicsSystem.instance.physicsWorld as BuiltInWorld;
    // Headless has no camera; keep the real scene sync, narrow phase and event dispatch.
    const debug = jest.spyOn(world as any, '_getDebugRenderer').mockReturnValue(null);
    const scene = new Scene('rounded-edge');
    director._nodeActivator.activateNode(scene, true);
    try {
        const boxNode = new Node('box');
        scene.addChild(boxNode);
        const box = boxNode.addComponent(BoxCollider);
        box.size = new Vec3(2, 2, 2);
        const node = new Node('capsule');
        scene.addChild(node);
        node.setPosition(1.6, 2, 1.6);
        const cap = node.addComponent(CapsuleCollider);
        cap.cylinderHeight = 4;
        cap.radius = 0.8;
        const events: string[] = [];
        for (const event of ['onTriggerEnter', 'onTriggerStay', 'onTriggerExit'] as const) {
            box.on(event, () => events.push(event));
        }
        const tick = () => {
            world.syncSceneToPhysics();
            world.step(1 / 60);
            world.emitEvents();
        };
        tick();
        expect(events).toEqual([]);
        node.setPosition(1.5, 2, 1.5);
        tick();
        tick();
        node.setPosition(1.6, 2, 1.6);
        tick();
        expect(events).toEqual(['onTriggerEnter', 'onTriggerStay', 'onTriggerExit']);
    } finally {
        debug.mockRestore();
        director._nodeActivator.activateNode(scene, false);
        scene.destroy();
    }
});
