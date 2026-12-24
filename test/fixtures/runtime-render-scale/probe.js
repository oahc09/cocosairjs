const params = new URLSearchParams(location.search);
try {
    const m = await import('/build/cocosair.module.js');
    const renderer = params.get('renderer') || 'webgl2';
    const canvas = document.querySelector('canvas');
    const options = {
        canvas,
        container: '#host',
        screenMode: 'container',
        renderer,
        pixelRatioCap: 1.5,
        designResolution: { width: 360, height: 240, policy: 0 },
    };
    const app = await m.createAirApp(options);
    const scene = new m.Scene('Scale'),
        node = new m.Node('Camera');
    scene.addChild(node);
    const camera = node.addComponent(m.Camera);
    camera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new m.Color(20, 60, 120, 255);
    app.run(scene);
    const offscreen = new m.RenderTexture();
    offscreen.initialize({ width: 16, height: 8 });
    const original = offscreen.getGFXTexture();
    const nativeOffscreen = () => original.gpuTexture.glTexture ?? original.gpuTexture.gpuTexture;
    const initialNative = nativeOffscreen();
    const events = [],
        mouse = [];
    m.view.on('canvas-resize', () => events.push([canvas.width, canvas.height]));
    m.input.on(m.Input.EventType.MOUSE_DOWN, (e) => {
        const xy = e.getLocation(),
            ui = e.getUILocation();
        mouse.push([xy.x, xy.y, ui.x, ui.y]);
    });
    const change = (scale) => m.setAirRenderScale(app, scale);
    const code = (fn) => {
        try {
            fn();
            return 'accepted';
        } catch (e) {
            return e.code || e.name;
        }
    };
    const rejected = () => {
        const invalid = [NaN, Infinity, 0, 0.249, 1.01, '0.5'].map((v) => code(() => change(v)));
        const foreign = code(() => m.setAirRenderScale({ ...app }, 0.5));
        const windows = m.director.root.windows;
        windows.push({ swapchain: {} }); // synthetic extra presentation target; no frame can run before pop
        try {
            return { invalid, foreign, extra: code(() => change(0.5)) };
        } finally {
            windows.pop();
        }
    };
    const snapshot = () =>
        new Promise((resolve, reject) =>
            m.director.once(m.Director.EVENT_AFTER_DRAW, () => {
                try {
                    const rect = canvas.getBoundingClientRect(),
                        swapped = m.director.root.mainWindow.swapchain;
                    const gl = renderer === 'webgl2' ? canvas.getContext('webgl2') : null;
                    const tex = gl ? null : canvas.getContext('webgpu').getCurrentTexture();
                    const probe = document.createElement('canvas');
                    probe.width = probe.height = 1;
                    const ctx = probe.getContext('2d');
                    ctx.drawImage(canvas, 0, 0, 1, 1);
                    let glPixel = null;
                    if (gl) {
                        const p = new Uint8Array(4);
                        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
                        glPixel = Array.from(p);
                    }
                    resolve({
                        canvas: [canvas.width, canvas.height],
                        swap: [swapped.width, swapped.height],
                        windowSize: [m.screen.windowSize.width, m.screen.windowSize.height],
                        resolution: [m.screen.resolution.width, m.screen.resolution.height],
                        effectiveDPR: m.screen.devicePixelRatio,
                        native: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : [tex.width, tex.height],
                        css: [rect.x, rect.y, rect.width, rect.height],
                        pix: Array.from(ctx.getImageData(0, 0, 1, 1).data),
                        glPixel,
                        design: [m.view.getDesignResolutionSize().width, m.view.getDesignResolutionSize().height],
                        independent:
                            !!initialNative &&
                            nativeOffscreen() === initialNative &&
                            offscreen.getGFXTexture() === original &&
                            original.width === 16 &&
                            original.height === 8,
                        cap: window.__CCDPR_CAP__,
                        mouse: [...mouse],
                        events: [...events],
                        health: app.contextHealth.snapshot().state,
                    });
                } catch (e) {
                    reject(String(e));
                }
            }),
        );
    window.probe = {
        app,
        change,
        code,
        rejected,
        snapshot,
        async close() {
            offscreen.destroy();
            await app.close();
            return code(() => change(0.5));
        },
        lose() {
            canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
        },
    };
} catch (e) {
    window.failure = String(e.stack || e);
}
