/**
 * D10-09 帧重入 / 宿主事件 / 生命周期回归（headless 证据：jsdom + HEADLESS
 * renderMode 3，无真实浏览器 pacer/GPU）。覆盖 step-clock 嵌套推进、session-scope
 * 订阅增删与销毁后零回调、SceneStack 过渡期输入屏蔽与宿主监听保留、app 多次
 * 挂载/释放后计数回基线（app 循环 25 次，纯 CPU 的 scope/stack 循环 50 次）。
 */
import { createAirApp, Scene, Node, Camera, director, DirectorEvent, game } from '../../src';
import { createSessionScope } from '../../src/air/session-scope';
import { SceneStack } from '../../src/air/scene-stack';
import { createStepClock } from '../../src/air/step-clock';
import { CCObject } from '../../src/cocos/core/data/object';

/** Node destruction is deferred to the next director tick; flush it explicitly here. */
function flushDeferredDestroy(): void {
    CCObject._deferredDestroy();
}

describe('D10-09 session-scope subscriptions and disposal', () => {
    test('unsubscribing or subscribing during notify affects the next change, not this one', async () => {
        const scope = createSessionScope();
        const calls: string[] = [];
        let offB = (): void => {};
        scope.onChange(() => {
            calls.push('a');
            offB();
            scope.onChange(() => calls.push('c'));
        });
        offB = scope.onChange(() => calls.push('b'));

        scope.activate();
        // Snapshot semantics: b still receives this change, c (added mid-notify) does not.
        expect(calls).toEqual(['a', 'b']);
        scope.deactivate();
        expect(calls).toEqual(['a', 'b', 'a', 'c']);
        await scope.dispose();
    });

    test('duplicate subscriptions are independent; offChange removes all of them', async () => {
        const scope = createSessionScope();
        let calls = 0;
        const listener = (): void => {
            calls++;
        };
        const offOne = scope.onChange(listener);
        scope.onChange(listener);
        scope.activate();
        expect(calls).toBe(2);
        offOne();
        offOne(); // idempotent
        scope.deactivate();
        expect(calls).toBe(3);
        scope.offChange(listener);
        scope.activate();
        expect(calls).toBe(3);
        await scope.dispose();
    });

    test('after dispose: zero callbacks, late subscriptions never fire, cleanup runs once', async () => {
        const scope = createSessionScope();
        scope.activate();
        let changes = 0;
        let cleanups = 0;
        let reentrant: Promise<unknown> | undefined;
        let ownAfterDispose = '';
        scope.onChange(() => changes++);
        scope.own(() => {
            cleanups++;
            reentrant = scope.dispose();
            try {
                scope.own(() => cleanups++);
            } catch (error) {
                ownAfterDispose = String(error);
            }
        });

        const first = scope.dispose();
        expect(scope.dispose()).toBe(first);
        const receipt = await first;
        expect(receipt.status).toBe('released');
        expect(reentrant).toBe(first);
        expect(cleanups).toBe(1);
        expect(ownAfterDispose).toContain('AIR_E_SESSION_CLOSED');
        expect(scope.ownedCount).toBe(0);

        const changesAtDispose = changes;
        scope.onChange(() => changes++);
        scope.deactivate('late');
        expect(changes).toBe(changesAtDispose);
        expect(() => scope.activate()).toThrow('AIR_E_SESSION_CLOSED');
    });

    test('50 create/activate/dispose cycles return every counter to baseline', async () => {
        let cleanups = 0;
        let changes = 0;
        for (let i = 0; i < 50; i++) {
            const scope = createSessionScope();
            scope.onChange(() => changes++);
            scope.activate();
            scope.own(() => cleanups++);
            expect(scope.ownedCount).toBe(1);
            const receipt = await scope.dispose();
            expect(receipt.status).toBe('released');
            expect(scope.ownedCount).toBe(0);
            expect(scope.active).toBe(false);
        }
        expect(cleanups).toBe(50);
        expect(changes).toBe(100); // activate + dispose per cycle, nothing after
    });
});

describe('D10-09 SceneStack transition input block and host listeners', () => {
    function makeStack(maxCachedPages = 4): { scene: Scene; canvas: HTMLCanvasElement; stack: SceneStack } {
        const scene = new Scene('stack-scene');
        const canvas = document.createElement('canvas');
        document.body.appendChild(canvas);
        return { scene, canvas, stack: new SceneStack(scene, { canvas, maxCachedPages }) };
    }

    test('transition blocks canvas input even for listeners registered before the stack', async () => {
        const { canvas, stack } = makeStack();
        // Host/PAL-style listeners exist before the stack ever blocks: a bubble listener
        // on the canvas itself and one on window. Neither may be overwritten, and the
        // canvas one must not run during the transition (input is blocked), but both
        // must work again afterwards.
        let hostCanvas = 0;
        let hostWindow = 0;
        const onCanvas = (): void => {
            hostCanvas++;
        };
        const onWindow = (): void => {
            hostWindow++;
        };
        canvas.addEventListener('mousedown', onCanvas);
        window.addEventListener('mousedown', onWindow);
        try {
            await stack.push(() => new Node('A'), 'A');
            const pushing = stack.push(() => new Node('B'), 'B', { transitionMs: 40 });
            expect(stack.inTransition).toBe(true);
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            expect(stack.inputBlockedCount).toBe(1);
            expect(hostCanvas).toBe(0);
            expect(hostWindow).toBe(0);

            await pushing;
            expect(stack.inTransition).toBe(false);
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            expect(stack.inputBlockedCount).toBe(1);
            expect(hostCanvas).toBe(1);
            expect(hostWindow).toBe(1);

            stack.dispose();
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            expect(stack.inputBlockedCount).toBe(1); // block listener is gone
            expect(hostCanvas).toBe(2); // host listener was never removed
            expect(hostWindow).toBe(2);
        } finally {
            canvas.removeEventListener('mousedown', onCanvas);
            window.removeEventListener('mousedown', onWindow);
            stack.dispose();
            canvas.remove();
        }
    });

    test('a new navigation supersedes an in-flight transition and unblocks input', async () => {
        const { canvas, stack } = makeStack();
        try {
            const first = stack.push(() => new Node('A'), 'A', { transitionMs: 1000 });
            const second = await stack.push(() => new Node('B'), 'B');
            await expect(first).resolves.toMatchObject({ name: 'A' });
            expect(stack.top).toBe(second);
            expect(stack.inTransition).toBe(false);
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            expect(stack.inputBlockedCount).toBe(0);
        } finally {
            stack.dispose();
            canvas.remove();
        }
    });

    test('dispose during a transition settles its promise and removes the block', async () => {
        const { scene, canvas, stack } = makeStack();
        try {
            await stack.push(() => new Node('A'), 'A');
            const pushing = stack.push(() => new Node('B'), 'B', { transitionMs: 1000 });
            stack.dispose();
            flushDeferredDestroy();
            await expect(pushing).resolves.toMatchObject({ name: 'B' });
            expect(stack.depth).toBe(0);
            expect(stack.cachedCount).toBe(0);
            expect(scene.children.length).toBe(0);
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            expect(stack.inputBlockedCount).toBe(0);
            stack.dispose(); // idempotent
        } finally {
            canvas.remove();
        }
    });

    test('pop on an empty stack and a throwing builder leave the stack unchanged', async () => {
        const { scene, canvas, stack } = makeStack();
        try {
            await expect(stack.pop()).resolves.toBeNull();
            await stack.push(() => new Node('A'), 'A');
            expect(() =>
                stack.push(() => {
                    throw new Error('builder failed');
                }, 'B'),
            ).toThrow('builder failed');
            expect(stack.depth).toBe(1);
            expect(stack.top?.name).toBe('A');
            expect(scene.children.length).toBe(1);
        } finally {
            stack.dispose();
            canvas.remove();
        }
    });

    test('LRU eviction and pop return depth/cache/children to baseline', async () => {
        const { scene, canvas, stack } = makeStack(1);
        try {
            const a = await stack.push(() => new Node('A'), 'A');
            const b = await stack.push(() => new Node('B'), 'B');
            const c = await stack.push(() => new Node('C'), 'C');
            flushDeferredDestroy();
            expect(a.node.isValid).toBe(false); // evicted beyond maxCachedPages=1
            expect(stack.depth).toBe(2);
            expect(stack.cachedCount).toBe(1);
            await stack.pop();
            flushDeferredDestroy();
            expect(c.node.isValid).toBe(false);
            expect(stack.top).toBe(b);
            expect(b.node.active).toBe(true);
            await stack.pop();
            flushDeferredDestroy();
            expect(stack.depth).toBe(0);
            expect(stack.cachedCount).toBe(0);
            expect(scene.children.length).toBe(0);
        } finally {
            stack.dispose();
            canvas.remove();
        }
    });

    test('50 push/pop cycles destroy every page and return to baseline', async () => {
        const { scene, canvas, stack } = makeStack();
        try {
            for (let i = 0; i < 50; i++) {
                const page = await stack.push(() => new Node(`page-${i}`), `page-${i}`);
                await stack.pop();
                flushDeferredDestroy();
                expect(page.node.isValid).toBe(false);
                expect(stack.depth).toBe(0);
                expect(stack.cachedCount).toBe(0);
                expect(scene.children.length).toBe(0);
            }
        } finally {
            stack.dispose();
            canvas.remove();
        }
    });
});

describe('D10-09 step clock reentry and app lifecycle', () => {
    let app: Awaited<ReturnType<typeof createAirApp>>;

    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });

    afterAll(async () => {
        await app.close?.();
    });

    function runScene(name: string): Scene {
        const scene = new Scene(name);
        const cameraNode = new Node('camera');
        cameraNode.setPosition(0, 0, 10);
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.orthoHeight = 192;
        scene.addChild(cameraNode);
        app.run(scene);
        game.pause();
        return scene;
    }

    test('step without begin is rejected as a dual clock; receipts are sequential', async () => {
        runScene('clock-sequential');
        const clock = createStepClock();
        game.resume();
        expect(() => clock.step()).toThrow(/dual clock/);
        game.pause();

        clock.begin();
        clock.begin(); // idempotent
        expect(clock.stepping).toBe(true);
        await expect(clock.step(1 / 60)).resolves.toEqual({ step: 1, dt: 1 / 60, afterDraw: true });
        await expect(clock.step(1 / 30)).resolves.toEqual({ step: 2, dt: 1 / 30, afterDraw: true });
        expect(clock.stepped).toBe(2);
        clock.end();
        clock.end(); // idempotent
        expect(clock.stepping).toBe(false);
        game.pause();
    });

    test('receipt numbers restart per manual session without resetting lifetime frame diagnostics', async () => {
        runScene('clock-two-captures');
        const clock = createStepClock();
        const receipts: number[] = [];
        try {
            for (let session = 0; session < 2; session++) {
                clock.begin();
                receipts.push((await clock.step()).step);
                clock.begin(); // The same capture is still in progress.
                receipts.push((await clock.step()).step);
                clock.end();
            }
            expect(receipts).toEqual([1, 2, 1, 2]);
            expect(clock.stepped).toBe(4);
        } finally {
            clock.end();
            game.pause();
        }
    });

    test('nested step/begin/end inside a frame callback are rejected, one frame advances', async () => {
        runScene('clock-nested');
        const clock = createStepClock();
        clock.begin();
        const errors: string[] = [];
        let draws = 0;
        const attemptNested = (): void => {
            try {
                clock.step();
                errors.push('not-rejected');
            } catch (error) {
                errors.push(String(error));
            }
        };
        // Registered before step(): runs before the clock's own AFTER_DRAW listener.
        const onAfterDrawEarly = (): void => attemptNested();
        // Registered during the frame: runs after the clock's AFTER_DRAW listener,
        // so pending must cover the whole tick, not just until AFTER_DRAW.
        const onAfterDrawLate = (): void => attemptNested();
        const onBeforeDraw = (): void => {
            draws++;
            director.on(DirectorEvent.AFTER_DRAW, onAfterDrawLate);
            for (const attempt of [() => clock.step(), () => clock.begin(), () => clock.end()]) {
                try {
                    attempt();
                    errors.push('not-rejected');
                } catch (error) {
                    errors.push(String(error));
                }
            }
        };
        director.on(DirectorEvent.BEFORE_DRAW, onBeforeDraw);
        director.on(DirectorEvent.AFTER_DRAW, onAfterDrawEarly);
        const framesBefore = (director as any)._totalFrames as number;
        try {
            const receipt = await clock.step(1 / 60);
            expect(receipt.step).toBe(1);
        } finally {
            director.off(DirectorEvent.BEFORE_DRAW, onBeforeDraw);
            director.off(DirectorEvent.AFTER_DRAW, onAfterDrawEarly);
            director.off(DirectorEvent.AFTER_DRAW, onAfterDrawLate);
        }
        expect(draws).toBe(1); // the nested attempts did not tick extra frames
        expect((director as any)._totalFrames - framesBefore).toBe(1);
        expect(errors).toHaveLength(5);
        for (const message of errors) {
            expect(message).toContain('still pending');
        }
        expect(clock.stepping).toBe(true); // nested end() did not stop the clock
        await expect(clock.step(1 / 60)).resolves.toMatchObject({ step: 2 });
        clock.end();
        game.pause();
    });

    test('director subscriptions added/removed during a frame apply from the next frame', async () => {
        runScene('clock-subscriptions');
        const clock = createStepClock();
        clock.begin();
        const calls: string[] = [];
        const listenerC = (): void => {
            calls.push('c');
        };
        const listenerB = (): void => {
            calls.push('b');
        };
        let armed = true;
        const listenerA = (): void => {
            calls.push('a');
            if (armed) {
                armed = false;
                director.off(DirectorEvent.BEFORE_DRAW, listenerB);
                director.on(DirectorEvent.BEFORE_DRAW, listenerC);
            }
        };
        director.on(DirectorEvent.BEFORE_DRAW, listenerA);
        director.on(DirectorEvent.BEFORE_DRAW, listenerB);
        try {
            await clock.step(1 / 60);
            expect(calls).toEqual(['a']); // b removed before its turn, c not yet live
            await clock.step(1 / 60);
            expect(calls).toEqual(['a', 'a', 'c']);
        } finally {
            director.off(DirectorEvent.BEFORE_DRAW, listenerA);
            director.off(DirectorEvent.BEFORE_DRAW, listenerB);
            director.off(DirectorEvent.BEFORE_DRAW, listenerC);
            clock.end();
            game.pause();
        }
        const settled = calls.length;
        director.emit(DirectorEvent.BEFORE_DRAW);
        expect(calls.length).toBe(settled); // removed listeners stay removed
    });

    test('25 mount/release cycles: owned callbacks fire once, then zero after release', async () => {
        let cleanups = 0;
        let hostHits = 0;
        let frameHits = 0;
        for (let i = 0; i < 25; i++) {
            const scene = runScene(`lifecycle-${i}`);
            const node = new Node('owned-node');
            scene.addChild(node);
            const onHost = (): void => {
                hostHits++;
            };
            const onFrame = (): void => {
                frameHits++;
            };
            window.addEventListener('d10-host-event', onHost);
            director.on(DirectorEvent.BEFORE_DRAW, onFrame);
            app.session!.own(() => {
                cleanups++;
                window.removeEventListener('d10-host-event', onHost);
                director.off(DirectorEvent.BEFORE_DRAW, onFrame);
            }, 'host-listener');
            expect(app.session!.ownedCount).toBe(1);

            window.dispatchEvent(new Event('d10-host-event'));
            director.emit(DirectorEvent.BEFORE_DRAW);
            expect(hostHits).toBe(i + 1);
            expect(frameHits).toBe(i + 1);

            const receipt = await app.releaseScene!();
            expect(receipt.status).toBe('released');
            expect(app.getScene()).toBeNull();
            expect(node.isValid).toBe(false);
            expect(cleanups).toBe(i + 1);

            // Destroyed/released subscriptions must not fire again.
            window.dispatchEvent(new Event('d10-host-event'));
            director.emit(DirectorEvent.BEFORE_DRAW);
            expect(hostHits).toBe(i + 1);
            expect(frameHits).toBe(i + 1);
        }
        expect(cleanups).toBe(25);
    });

    test('close is terminal and idempotent; run after close is rejected', async () => {
        runScene('lifecycle-close');
        const closing = app.close!();
        expect(app.close!()).toBe(closing);
        const receipt = await closing;
        expect(receipt.status).toBe('released');
        expect(() => app.run(new Scene('after-close'))).toThrow('AIR_E_APP_CLOSED');
    });
});
