/* Copyright (c) 2026-2027 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { Capsule, intersect, Sphere } from '../../src/cocos/core/geometry';
import { director } from '../../src/cocos/game/director';
import { Node, Scene } from '../../src/cocos/scene-graph';
import { CapsuleCollider, PhysicsSystem } from '../../src/cocos/physics/framework';
import { selector } from '../../src/cocos/physics/framework/physics-selector';
import { BuiltInWorld } from '../../src/cocos/physics/cocos/builtin-world';
import { BuiltinCapsuleShape } from '../../src/cocos/physics/cocos/shapes/builtin-capsule-shape';

describe('capsules with zero cylinder height', () => {
    test.each([0, 1, 2])('point/segment oracle on translated axis %i', (axis) => {
        const tall = new Capsule(0.5, 2, axis);
        const flat = new Capsule(0.25, 0, (axis + 1) % 3);
        tall.center.set(7, 8, 9);
        tall.updateCache();
        // Distances are dyadic; exact tangencies are intentionally not overlaps.
        for (const axial of [-3, -2.5, -2, 0, 1, 2, 2.5, 3]) {
            for (const radial of [0, 0.25, 0.5, 0.75, 1, 2]) {
                const pos = [7, 8, 9];
                pos[axis] += axial;
                pos[(axis + 1) % 3] += radial;
                flat.center.set(pos[0], pos[1], pos[2]);
                flat.updateCache();
                const capOverhang = Math.max(0, Math.abs(axial) - 2);
                const expected = capOverhang * capOverhang + radial * radial < 0.75 * 0.75;
                const sphere = new Sphere(pos[0], pos[1], pos[2], flat.radius);
                expect(intersect.sphereCapsule(sphere, tall)).toBe(expected);
                expect(intersect.capsuleWithCapsule(tall, flat)).toBe(expected);
                expect(intersect.capsuleWithCapsule(flat, tall)).toBe(expected);
                expect(intersect.resolve(tall, flat)).toBe(expected);
                expect(intersect.resolve(flat, tall)).toBe(expected);
            }
        }
    });

    test.each([
        [0, true],
        [0.5, true],
        [0.75, false],
        [1, false],
    ] as const)('two point segments separated by %f', (separation, expected) => {
        const a = new Capsule(0.5, 0, 0);
        const b = new Capsule(0.25, 0, 2);
        b.center.set(0, separation, 0);
        b.updateCache();
        expect(intersect.capsuleWithCapsule(a, b)).toBe(expected);
        expect(intersect.capsuleWithCapsule(b, a)).toBe(expected);
    });

    test('nondegenerate crossing segments retain strict contact', () => {
        const a = new Capsule(0.5, 2, 0);
        const b = new Capsule(0.25, 2, 1);
        for (const z of [0.5, 0.75, 1]) {
            b.center.set(0, 0, z);
            b.updateCache();
            expect(intersect.capsuleWithCapsule(a, b)).toBe(z < 0.75);
            expect(intersect.capsuleWithCapsule(b, a)).toBe(z < 0.75);
        }
    });
});

describe('builtin zero-height capsule trigger ordering', () => {
    beforeAll(() => {
        selector.register('builtin', { PhysicsWorld: BuiltInWorld, CapsuleShape: BuiltinCapsuleShape });
        PhysicsSystem.constructAndRegister();
    });

    test.each([false, true])('enter/stay/exit when flat is created first: %s', (flatFirst) => {
        const scene = new Scene('capsule-order');
        director._nodeActivator.activateNode(scene, true);
        // CPU-only fixture: omit debug drawing, not collision detection or event delivery.
        const debugDraw = jest
            .spyOn(BuiltInWorld.prototype as unknown as { _getDebugRenderer(): null }, '_getDebugRenderer')
            .mockReturnValue(null);
        try {
            const create = (isFlat: boolean): CapsuleCollider => {
                const n = new Node(isFlat ? 'flat' : 'tall');
                n.active = false;
                scene.addChild(n);
                n.setPosition(isFlat ? 0.25 : 0, 0, 0);
                const collider = n.addComponent(CapsuleCollider);
                collider.radius = isFlat ? 0.25 : 0.5;
                collider.cylinderHeight = isFlat ? 0 : 4;
                collider.isTrigger = true;
                n.active = true;
                return collider;
            };
            const first = create(flatFirst);
            const second = create(!flatFirst);
            const flat = flatFirst ? first : second;
            const tall = flatFirst ? second : first;
            const events: string[] = [];
            for (const type of ['onTriggerEnter', 'onTriggerStay', 'onTriggerExit'] as const) {
                flat.on(type, (event: { selfCollider: unknown; otherCollider: unknown }) => {
                    if (event.selfCollider === flat && event.otherCollider === tall) events.push(type);
                });
            }
            const world = PhysicsSystem.instance.physicsWorld;
            const tick = (): void => {
                world.syncSceneToPhysics();
                world.step(1 / 60);
                world.emitEvents();
            };
            tick();
            tick();
            flat.node.setPosition(2, 0, 0);
            tick();
            expect(events).toEqual(['onTriggerEnter', 'onTriggerStay', 'onTriggerExit']);
        } finally {
            debugDraw.mockRestore();
            director._nodeActivator.activateNode(scene, false);
            scene.destroy();
        }
    });
});
