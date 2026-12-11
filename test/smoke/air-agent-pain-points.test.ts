import { createAirApp, Node, Canvas, MeshRenderer } from '../../src';

// Regression coverage for the 2026-12-10 agent pain points:
// 1. createAirApp failures must be structured and visible, not a silent canvas.
// 2. MeshRenderer under a Canvas must warn instead of being silently covered.
describe('air agent pain points', () => {
    test('startup admission failure carries airDiagnostic, logs, and dispatches an event', async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const events: unknown[] = [];
        const listener = (event: Event): void => {
            events.push((event as CustomEvent).detail);
        };
        window.addEventListener('cocosair:startup-error', listener);
        try {
            const failure = await createAirApp({ canvas: '#missing-canvas' }).then(
                () => null,
                (error: unknown) => error as Error & { code?: string; airDiagnostic?: Record<string, unknown> },
            );
            expect(failure).not.toBeNull();
            expect(failure!.code).toBe('AIR_E_CANVAS');
            expect(failure!.airDiagnostic).toMatchObject({
                stage: 'admission',
                code: 'AIR_E_CANVAS',
                renderer: 'webgl2',
            });
            expect(String(failure!.airDiagnostic!.hint)).toContain('GameCanvas');
            expect(errorSpy).toHaveBeenCalledWith(
                expect.stringContaining('startup failed stage=admission code=AIR_E_CANVAS'),
                expect.objectContaining({ stage: 'admission' }),
            );
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ stage: 'admission', code: 'AIR_E_CANVAS' });
        } finally {
            window.removeEventListener('cocosair:startup-error', listener);
            errorSpy.mockRestore();
        }
    });

    test('MeshRenderer under a Canvas warns once with placement guidance', () => {
        const canvasNode = new Node('Canvas');
        canvasNode.addComponent(Canvas);
        const quad = new Node('ShaderQuad');
        canvasNode.addChild(quad);
        const renderer = quad.addComponent(MeshRenderer);
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            (renderer as unknown as { _warnIfUnderCanvas(): void })._warnIfUnderCanvas();
            (renderer as unknown as { _warnIfUnderCanvas(): void })._warnIfUnderCanvas();
            expect(warnSpy).toHaveBeenCalledTimes(1);
            expect(String(warnSpy.mock.calls[0][0])).toContain('under a Canvas');
            expect(String(warnSpy.mock.calls[0][0])).toContain('UIMeshRenderer');
        } finally {
            warnSpy.mockRestore();
            canvasNode.destroy();
        }
    });

    test('MeshRenderer outside a Canvas does not warn', () => {
        const root = new Node('SceneRoot');
        const quad = new Node('Quad');
        root.addChild(quad);
        const renderer = quad.addComponent(MeshRenderer);
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            (renderer as unknown as { _warnIfUnderCanvas(): void })._warnIfUnderCanvas();
            expect(warnSpy).not.toHaveBeenCalled();
        } finally {
            warnSpy.mockRestore();
            root.destroy();
        }
    });
});
