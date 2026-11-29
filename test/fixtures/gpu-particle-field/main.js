import { createAirApp, createAirGpuParticleField, director, Director, Scene } from '/build/cocosair.module.js';

const canvas = document.querySelector('#GameCanvas');
const status = document.querySelector('#status');
const button = document.querySelector('#pause');
const manual = new URL(location.href).searchParams.has('manual');

try {
    const app = await createAirApp({ canvas, renderer: 'webgpu', pixelRatioCap: 1 });
    const context = canvas.getContext('webgpu');
    const format = director.root.device.gpuConfig.format;
    const lifetime = new AbortController();
    let field;
    let frame;
    let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let pressed = false;
    let x = 0;
    let y = 0;
    if (!manual) app.run(new Scene('GPU State Field'));
    app.session.own(() => {
        if (frame) director.off(Director.EVENT_AFTER_DRAW, frame);
        lifetime.abort();
        field?.dispose();
    });
    if (!manual) {
        field = await createAirGpuParticleField({ count: 8192, format, signal: lifetime.signal });
        button.setAttribute('aria-pressed', String(paused));
        button.addEventListener(
            'click',
            () => {
                paused = !paused;
                button.setAttribute('aria-pressed', String(paused));
            },
            { signal: lifetime.signal },
        );
        const pointer = (event) => {
            const rect = canvas.getBoundingClientRect();
            const side = Math.min(rect.width, rect.height);
            x = Math.max(-1, Math.min(1, (2 * (event.clientX - rect.left) - rect.width) / side));
            y = Math.max(-1, Math.min(1, (rect.height - 2 * (event.clientY - rect.top)) / side));
        };
        for (const [type, listener] of [
            ['pointermove', pointer],
            [
                'pointerdown',
                (event) => {
                    pointer(event);
                    pressed = true;
                    canvas.setPointerCapture(event.pointerId);
                },
            ],
            [
                'pointerup',
                () => {
                    pressed = false;
                },
            ],
            [
                'pointercancel',
                () => {
                    pressed = false;
                },
            ],
            [
                'lostpointercapture',
                () => {
                    pressed = false;
                },
            ],
        ])
            canvas.addEventListener(type, listener, { signal: lifetime.signal });
        let previous;
        let elapsed = 0;
        frame = () => {
            const now = performance.now();
            if (!paused) elapsed += Math.min(0.05, (now - (previous ?? now)) / 1000);
            previous = now;
            const fixed = 1 / 60;
            const step = { dt: fixed, pointer: { x, y, strength: pressed ? 20 : 0, radius: 0.28 } };
            while (elapsed >= fixed * 2) {
                field.step(step);
                elapsed -= fixed;
            }
            const target = { texture: context.getCurrentTexture() };
            if (elapsed >= fixed) {
                field.stepAndDraw(step, target);
                elapsed -= fixed;
            } else field.draw(target);
        };
        director.on(Director.EVENT_AFTER_DRAW, frame);
    }
    globalThis.__gpuParticleDemo = { app, field };
    status.textContent = manual ? 'WebGPU ready' : '8,192 GPU instances';
} catch (error) {
    status.textContent = String(error);
    console.error(error);
}
