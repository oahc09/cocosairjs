import { createSessionScope } from '../../src/air/session-scope';

describe('PG-30 production session ownership', () => {
    test('generation retires stale continuations and notifies subscribed gates', async () => {
        const scope = createSessionScope(),
            changes: string[] = [];
        scope.onChange(() => changes.push(`${scope.generation}:${scope.active}`));
        scope.activate();
        const old = scope.token();
        expect(old.isCurrent()).toBe(true);
        scope.deactivate('pause');
        expect(old.isCurrent()).toBe(false);
        scope.activate();
        expect(old.isCurrent()).toBe(false);
        const current = scope.token();
        expect(current.isCurrent()).toBe(true);
        await scope.dispose();
        expect(current.isCurrent()).toBe(false);
        expect(changes).toEqual(['1:true', '1:false', '2:true', '2:false']);
        expect(() => scope.activate()).toThrow('AIR_E_SESSION_CLOSED');

        const nested = createSessionScope();
        const events: string[] = [];
        let reviewGeneration = 0;
        nested.onChange((change) => {
            if (change.generation === 1 && change.active) reviewGeneration = nested.activate();
        });
        nested.onChange((change) => events.push(`${change.generation}:${change.active}`));
        const firstGeneration = nested.activate();
        expect({ events, firstGeneration, reviewGeneration }).toEqual({
            events: ['1:true', '2:true'],
            firstGeneration: 1,
            reviewGeneration: 2,
        });

        for (const removal of ['release', 'offChange'] as const) {
            const replacementScope = createSessionScope();
            const listener = jest.fn();
            const oldRelease = replacementScope.onChange(listener);
            if (removal === 'release') oldRelease();
            else replacementScope.offChange(listener);

            const newRelease = replacementScope.onChange(listener);
            oldRelease();
            replacementScope.activate();
            expect(listener).toHaveBeenCalledTimes(1);

            replacementScope.offChange(listener);
            replacementScope.deactivate();
            await replacementScope.dispose();
            expect(listener).toHaveBeenCalledTimes(1);
            newRelease();
        }
    });
    test('cleanup is exactly once and shared even when a notification reenters disposal', async () => {
        const scope = createSessionScope();
        scope.activate();
        const calls: string[] = [];
        scope.own(() => {
            calls.push('one');
        });
        const unown = scope.own(() => {
            calls.push('transferred');
        });
        unown();
        let reentrant: Promise<unknown>;
        scope.onChange(() => {
            reentrant = scope.dispose();
        });
        const first = scope.dispose(),
            second = scope.dispose();
        expect(first).toBe(second);
        expect(reentrant!).toBe(first);
        expect((await first).status).toBe('released');
        expect(calls).toEqual(['one']);
        expect(() => scope.own(() => {})).toThrow('AIR_E_SESSION_CLOSED');

        const paused = createSessionScope();
        const events: string[] = [];
        let inner!: Promise<unknown>;
        let cleaned = 0;
        paused.own(() => {
            cleaned++;
        });
        paused.onChange((change) => {
            if (change.active) inner = paused.dispose();
        });
        paused.onChange((change) => events.push(`${change.active}:${change.reason}`));
        paused.activate();
        expect(paused.active).toBe(false);
        expect(await inner).toMatchObject({ status: 'released' });
        expect(cleaned).toBe(1);
        expect(events).toEqual(['true:null', 'false:dispose']);
    });
    test('throwing cleanup and timed-out async ownership are explicit failures, never success', async () => {
        const scope = createSessionScope();
        let finish!: () => void;
        scope.own(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                }),
            'slow',
        );
        scope.own(() => {
            throw new Error('owner failed');
        }, 'throw');
        const result = await scope.dispose({ timeoutMs: 20 });
        expect(result.status).toBe('failed');
        expect(result.pending).toEqual(['slow#1']);
        expect(result.failures[0].message).toContain('owner failed');
        finish();
        await Promise.resolve();
        expect(result.pending).toEqual(['slow#1']);
    });
});
