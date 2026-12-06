import {
    Camera,
    Color,
    createAirApp,
    createAirGlassDOMAdapter,
    createAirGlassLayer,
    createAirRenderTarget,
    Director,
    director,
    MeshRenderer,
    Node,
    Scene,
    utils,
    Vec4,
    type AirGlassSurface,
} from 'cocosair';
import { makeEffect, makeMaterial } from './materials.js';

const canvas = document.querySelector<HTMLCanvasElement>('#GameCanvas')!;
const observation = document.querySelector<HTMLElement>('#observation')!;
const selector = document.querySelector<HTMLElement>('#selector')!;
const transport = document.querySelector<HTMLButtonElement>('#transport')!;
const modes = [
    ['Visible spectrum', 'RGB', 'Cloud systems and daylight across the southern ocean.'],
    ['Thermal spectrum', 'IR', 'Warm cloud bands and cooler water in the thermal view.'],
    ['Surface currents', 'FLOW', 'Current bands trace the movement of the southern ocean.'],
];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const abort = new AbortController();
const options = { signal: abort.signal };
const radios = [...selector.querySelectorAll<HTMLInputElement>('input')];
const query = new URLSearchParams(location.search);
const isProbe = query.has('probe');
let selected = 0;
let paused = reduceMotion.matches;
let held = false;
let cssOnly = false;
const domGlass = createAirGlassDOMAdapter(canvas);
const glassBindings = { highlight: 0.075, fresnel: 0.019 };
const panel = domGlass.bind(observation, {
    style: { ...glassBindings, radius: 25, blur: 11, refraction: 12, tintStrength: 0.51, zoom: 1.035 },
});
const track = domGlass.bind(selector, {
    style: { ...glassBindings, radius: 23, blur: 5, refraction: 5, tintStrength: 0.41, zoom: 1.01 },
});
const labels = radios.map((radio) => radio.parentElement!);
const lens = domGlass.bind(labels[0], {
    travel: true,
    style: {
        radius: 19,
        blur: 0,
        refraction: 16,
        dispersion: 1.4,
        zoom: 1.05,
        order: 1,
        tint: [0.12, 0.36, 0.34],
        tintStrength: 0.26,
        highlight: 0.16,
        fresnel: 0.038,
    },
});

function updateLabel(): void {
    const [title, band, description] = modes[selected];
    document.querySelector('#mode-title')!.textContent = title;
    document.querySelector('#mode-band')!.textContent = band;
    document.querySelector('#mode-description')!.textContent = description;
    document.querySelector('#transport-label')!.textContent = paused ? 'Resume orbit' : 'Pause orbit';
    document.querySelector('#signal')!.textContent = cssOnly ? 'CSS controls' : paused ? 'Orbit paused' : 'Live orbit';
    transport.setAttribute('aria-pressed', String(paused));
    document.body.dataset.paused = String(paused);
}

const releasePress = () => (held = false);
document.addEventListener('pointerup', releasePress, options);
document.addEventListener('pointercancel', releasePress, options);
window.addEventListener('blur', releasePress, options);
transport.addEventListener('pointerdown', () => (held = true), options);
transport.addEventListener(
    'keydown',
    (event) => {
        if (event.code === 'Space' || event.code === 'Enter') held = true;
    },
    options,
);
transport.addEventListener('keyup', releasePress, options);
transport.addEventListener('blur', releasePress, options);
transport.addEventListener(
    'click',
    () => {
        paused = !paused;
        updateLabel();
    },
    options,
);
for (const [i, radio] of radios.entries()) {
    radio.addEventListener(
        'change',
        () => {
            if (!radio.checked) return;
            selected = i;
            lens.setTarget(labels[i]);
            updateLabel();
        },
        options,
    );
}
reduceMotion.addEventListener(
    'change',
    (event) => {
        if (event.matches) paused = true;
        updateLabel();
    },
    options,
);
canvas.addEventListener(
    'webglcontextlost',
    () => {
        cssOnly = true;
        document.documentElement.dataset.renderer = 'fallback';
        updateLabel();
    },
    options,
);

async function start(): Promise<void> {
    const app = await createAirApp({ canvas, renderer: 'webgl2', pixelRatioCap: 2 });
    const session = app.session;
    const closeApp = app.close?.bind(app);
    if (!session || !closeApp) throw new Error('Liquid Glass HUD requires the AIR scene lifecycle API');
    const gl = canvas.getContext('webgl2')!;
    const scene = new Scene('Pelagic Observatory');
    const CAPTURE_LAYER = 1 << 20;
    const HUD_LAYER = 1 << 21;
    const mesh = utils.createMesh(
        {
            positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
            uvs: [0, 0, 1, 0, 0, 1, 1, 1],
            indices: [0, 1, 2, 1, 3, 2],
        },
        undefined,
        { calculateBounds: true },
    );
    mesh.addRef();
    const effects = [makeEffect('backdrop'), makeEffect('composite')];
    const materials = effects.map(makeMaterial);

    function camera(name: string, layer: number, priority: number): Camera {
        const node = new Node(name);
        scene.addChild(node);
        node.setPosition(0, 0, 20);
        const result = node.addComponent(Camera);
        result.projection = Camera.ProjectionType.ORTHO;
        result.clearFlags = Camera.ClearFlag.SOLID_COLOR;
        result.clearColor = new Color(0, 0, 0, 255);
        result.near = 0.1;
        result.far = 100;
        result.visibility = layer;
        result.priority = priority;
        return result;
    }

    function quad(name: string, layer: number, material: (typeof materials)[number]): MeshRenderer {
        const node = new Node(name);
        node.layer = layer;
        scene.addChild(node);
        const renderer = node.addComponent(MeshRenderer);
        renderer.mesh = mesh;
        renderer.setSharedMaterial(material, 0);
        return renderer;
    }

    const captureCamera = camera('Shared orbital capture', CAPTURE_LAYER, 0);
    const hudCamera = camera('Glass compositor', HUD_LAYER, 1);
    const sky = quad('Orbital scene', CAPTURE_LAYER, materials[0]);
    const composite = quad('Captured scene presentation', HUD_LAYER, materials[1]);
    const target = createAirRenderTarget({
        name: 'Pelagic shared scene color',
        width: Math.max(1, canvas.width),
        height: Math.max(1, canvas.height),
        colorFormat: 'rgba8',
        depthFormat: 'none',
        filter: 'linear',
    });
    let captures = 0;
    const detach = target.attachCamera(captureCamera, () => captures++);
    const unbind = target.bindColor(materials[1], 'childTexture');
    const glass = createAirGlassLayer({
        camera: hudCamera,
        source: target,
        width: Math.max(1, canvas.clientWidth),
        height: Math.max(1, canvas.clientHeight),
    });
    domGlass.setLayer(glass);
    const base = { x: 0, y: 0, width: 1, height: 1, visible: false, highlight: 0.075, fresnel: 0.019 };
    const button = glass.addSurface({ ...base, radius: 23, blur: 0, dispersion: 1.4, order: 1 });
    const glassSurfaces = [panel, track, lens, button];
    let width = 0;
    let height = 0;
    let backingWidth = 0;
    let backingHeight = 0;
    let frame = 0;
    let elapsed = 0;
    let lastTime = performance.now();
    let pressAmount = 0;
    let renderedPress = NaN;
    let layoutDirty = true;
    let buttonRect: DOMRect;
    let glassVisible = true;
    const orbit = new Vec4();
    const observer = new ResizeObserver(() => (layoutDirty = true));
    for (const el of [canvas, observation, selector, transport]) observer.observe(el);
    reduceMotion.addEventListener('change', () => (layoutDirty = true), options);
    window.addEventListener('scroll', () => (layoutDirty = true), { passive: true, signal: abort.signal });

    function position(
        renderer: MeshRenderer,
        rect: { left: number; top: number; width: number; height: number },
        depth: number,
    ): void {
        renderer.node.setPosition(
            rect.left + rect.width * 0.5 - width * 0.5,
            height * 0.5 - rect.top - rect.height * 0.5,
            depth,
        );
        renderer.node.setScale(rect.width / 2, rect.height / 2, 1);
    }

    let record: { frames: number[]; cpu: number[]; captureCounts: number[]; last?: number } | null = null;
    let drawStart = 0;
    let capturesBefore = 0;
    let lastCaptureCount = 0;
    const timer = isProbe ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    let activeQuery: WebGLQuery | null = null;
    const gpuQueue: WebGLQuery[] = [];
    const gpuSamples: number[] = [];
    let disjoint = false;

    function pollGpu(): void {
        if (!timer) return;
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
            disjoint = true;
            for (const query of gpuQueue.splice(0)) gl.deleteQuery(query);
        }
        while (gpuQueue.length && gl.getQueryParameter(gpuQueue[0], gl.QUERY_RESULT_AVAILABLE)) {
            const query = gpuQueue.shift()!;
            gpuSamples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(query);
        }
    }

    function beforeDraw(): void {
        drawStart = performance.now();
        capturesBefore = captures;
        if (record && timer) {
            pollGpu();
            activeQuery = gpuQueue.length < 24 ? gl.createQuery() : null;
            if (activeQuery) gl.beginQuery(timer.TIME_ELAPSED_EXT, activeQuery);
        }
        const dt = Math.min(0.05, (drawStart - lastTime) / 1000);
        lastTime = drawStart;
        if (!paused) elapsed += dt;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (!w || !h || !canvas.width || !canvas.height) return;
        const resize =
            layoutDirty ||
            w !== width ||
            h !== height ||
            canvas.width !== backingWidth ||
            canvas.height !== backingHeight;
        if (resize) {
            width = w;
            height = h;
            backingWidth = canvas.width;
            backingHeight = canvas.height;
            target.resize(backingWidth, backingHeight);
            captureCamera.orthoHeight = height / 2;
            hudCamera.orthoHeight = height / 2;
            position(sky, { left: 0, top: 0, width, height }, 0);
            position(composite, { left: 0, top: 0, width, height }, -1);
            buttonRect = transport.getBoundingClientRect();
            domGlass.invalidate();
            layoutDirty = false;
        }
        const cross = held || transport.matches(':focus-visible');
        lens.setTarget(cross ? transport : labels[selected]);
        domGlass.update(dt);
        document.documentElement.dataset.renderer = domGlass.mode === 'native' ? 'air' : 'fallback';
        const pressed = Number(held);
        pressAmount =
            reduceMotion.matches || Math.abs(pressed - pressAmount) < 0.002
                ? pressed
                : pressAmount + (pressed - pressAmount) * (1 - Math.exp(-25 * dt));
        if (resize || renderedPress !== pressAmount) {
            const inset = pressAmount * 3.4;
            const bodyWidth = buttonRect.width - inset * 2;
            const bodyHeight = buttonRect.height - inset * 2;
            const dr = pressAmount > 0.04 && !reduceMotion.matches;
            button.setOptions({
                x: buttonRect.left + inset,
                y: buttonRect.top + inset,
                width: bodyWidth,
                height: bodyHeight,
                radius: 23 - inset,
                refraction: 12 + 15 * pressAmount,
                zoom: 1.055 + 0.08 * pressAmount,
                visible: glassVisible,
                droplet: dr
                    ? {
                          x: -9 - pressAmount * 5,
                          y: bodyHeight * 0.5,
                          radius: 8 + pressAmount * 7,
                          softness: 22,
                      }
                    : null,
            });
            renderedPress = pressAmount;
        }
        orbit.set(elapsed, selected, width / height, 0);
        materials[0].setProperty('orbit', orbit);
    }

    function afterDraw(): void {
        if (activeQuery && timer) {
            gl.endQuery(timer.TIME_ELAPSED_EXT);
            gpuQueue.push(activeQuery);
            activeQuery = null;
        }
        frame++;
        lastCaptureCount = captures - capturesBefore;
        if (record) {
            const now = performance.now();
            if (record.last !== undefined) record.frames.push(now - record.last);
            record.last = now;
            record.cpu.push(now - drawStart);
            record.captureCounts.push(lastCaptureCount);
        }
    }

    director.on(Director.EVENT_BEFORE_DRAW, beforeDraw);
    director.on(Director.EVENT_AFTER_DRAW, afterDraw);
    let cleaned = false;
    session.own(() => {
        abort.abort();
        observer.disconnect();
        director.off(Director.EVENT_BEFORE_DRAW, beforeDraw);
        director.off(Director.EVENT_AFTER_DRAW, afterDraw);
        for (const query of gpuQueue.splice(0)) gl.deleteQuery(query);
        domGlass.dispose();
        glass.dispose();
        unbind();
        detach();
        target.dispose();
        for (const material of materials) material.decRef();
        for (const effect of effects) effect.decRef();
        mesh.decRef();
        cleaned = true;
    }, 'liquid-glass-hud');
    window.addEventListener('pagehide', () => void closeApp(), { once: true, signal: abort.signal });

    app.run(scene);
    updateLabel();
    document.documentElement.dataset.renderer = 'air';

    if (isProbe) {
        let overlap: [AirGlassSurface, AirGlassSurface] | undefined;
        let extra: ReturnType<typeof createAirGlassLayer> | undefined;
        let extraCamera: Camera | undefined;
        let stress: AirGlassSurface[] = [];
        let fusion: AirGlassSurface | undefined;
        const probe = {
            snapshot: () => ({
                frame,
                captures,
                lastCaptureCount,
                selected,
                paused,
                elapsed,
                lensX: lens.bounds?.x,
                lensBounds: lens.bounds,
                lensTargetBounds: lens.targetBounds,
                reducedMotion: domGlass.reducedMotion,
                pressAmount,
                canvas: [canvas.width, canvas.height],
                css: [width, height],
                target: target.info,
                lensTargetX: lens.targetBounds?.x,
                panels: glassVisible ? glass.surfaceCount : 0,
            }),
            fusion(action: 'add' | 'hard' | 'clear') {
                if (action === 'add') {
                    const area = { x: Math.round(width * 0.55), y: Math.round(height * 0.43), width: 80, height: 56 };
                    fusion = glass.addSurface({
                        ...area,
                        radius: 10,
                        blur: 0,
                        refraction: 0,
                        zoom: 1,
                        order: 20,
                        highlight: 0,
                        fresnel: 0,
                        tint: [0.92, 0.08, 0.69],
                        tintStrength: 1,
                        droplet: { x: 94, y: 28, radius: 12, softness: 20 },
                    });
                    return { x: area.x + 81, y: area.y + 28 };
                }
                if (action === 'hard') fusion?.setOptions({ droplet: { x: 94, y: 28, radius: 12, softness: 0 } });
                if (action === 'clear') {
                    fusion?.dispose();
                    fusion = undefined;
                }
                return glass.surfaceCount;
            },
            overlap(action: 'add' | 'invalid' | 'reverse' | 'tie' | 'remove' | 'clear') {
                if (action === 'add') {
                    const area = {
                        x: Math.round(width * 0.58),
                        y: Math.round(height * 0.25),
                        width: 92,
                        height: 74,
                        radius: 12,
                        blur: 0,
                        refraction: 0,
                        zoom: 1,
                        tintStrength: 1,
                        highlight: 0,
                        fresnel: 0,
                    };
                    overlap = [
                        glass.addSurface({ ...area, tint: [0.8, 0.015, 0.02], order: 2 }),
                        glass.addSurface({ ...area, tint: [0.02, 0.018, 0.8], order: 3 }),
                    ];
                    return area;
                }
                if (!overlap) throw new Error('Begin the overlap probe first');
                const [red, blue] = overlap;
                if (action === 'invalid') red.setOptions({ order: 4, blur: -1 });
                if (action === 'reverse') red.setOptions({ order: 4 });
                if (action === 'tie') red.setOptions({ order: 3 });
                if (action === 'remove') red.dispose();
                if (action === 'clear') {
                    red.dispose();
                    blue.dispose();
                    overlap = undefined;
                }
                return glass.surfaceCount;
            },
            extraLayer(enabled: boolean) {
                if (enabled) {
                    extraCamera = camera('Secondary glass probe', 0, 2);
                    extraCamera.clearFlags = Camera.ClearFlag.DONT_CLEAR;
                    extra = createAirGlassLayer({ camera: extraCamera, source: target, width, height });
                    const area = { x: width * 0.59, y: height * 0.39, width: 80, height: 64 };
                    extra.addSurface({ ...area, blur: 0, tint: [0.85, 0.02, 0.01], tintStrength: 1 });
                    return { area, shared: extra.source === glass.source };
                }
                extra?.dispose();
                extraCamera?.node.destroy();
                return { disposed: extra?.disposed, captureAlive: !target.info.disposed };
            },
            stress(count: number) {
                for (const surface of stress.splice(0)) surface.dispose();
                for (let i = 0; i < count; ++i) {
                    stress.push(
                        glass.addSurface({
                            x: width * 0.58 + (i % 4) * 15,
                            y: height * 0.22 + Math.floor(i / 4) * 12,
                            width: 52,
                            height: 38,
                            radius: 9,
                            blur: i % 2 ? 0 : 4,
                            order: i + 2,
                            opacity: 0.7,
                            droplet: i % 3 === 0 ? { x: 55, y: 19, radius: 8, softness: 12 } : null,
                        }),
                    );
                }
                return glass.surfaceCount;
            },
            setGlassVisible(visible: boolean) {
                glassVisible = visible;
                for (const surface of glassSurfaces) surface.setOptions({ visible });
            },
            startPerf() {
                for (const query of gpuQueue.splice(0)) gl.deleteQuery(query);
                gpuSamples.length = 0;
                disjoint = false;
                record = { frames: [], cpu: [], captureCounts: [] };
            },
            async stopPerf() {
                const sample = record;
                record = null;
                for (let i = 0; i < 5 && gpuQueue.length; i++) {
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                    pollGpu();
                }
                const unread = gpuQueue.length;
                for (const query of gpuQueue.splice(0)) gl.deleteQuery(query);
                return {
                    sample,
                    gpu: [...gpuSamples],
                    gpuStatus: !timer ? 'unavailable' : disjoint ? 'disjoint' : 'available',
                    unread,
                };
            },
            captureHandles: () => ({
                target: (target.renderTexture.window!.framebuffer as any).getGpuFramebuffer().glFramebuffer,
                texture: (target.texture.getGFXTexture() as any).gpuTexture.glTexture,
            }),
            async close() {
                const { texture, target: framebuffer } = probe.captureHandles();
                const subMesh = mesh.renderingSubMeshes[0];
                const buffers = [...subMesh.vertexBuffers, subMesh.indexBuffer].filter((buffer) => buffer !== null);
                const glBuffers = buffers.map(
                    (buffer) =>
                        (buffer as unknown as { getGpuBuffer(): { glBuffer: WebGLBuffer } }).getGpuBuffer().glBuffer,
                );
                const bufferCount = glBuffers.filter((buffer) => gl.isBuffer(buffer)).length;
                const result = await closeApp();
                return {
                    result,
                    cleaned,
                    contextLost: gl.isContextLost(),
                    textureAlive: gl.isTexture(texture),
                    framebufferAlive: gl.isFramebuffer(framebuffer),
                    bufferCount,
                    buffersAlive: glBuffers.filter((buffer) => gl.isBuffer(buffer)).length,
                    materialsAlive: materials.filter((material) => material.isValid).length,
                };
            },
        };
        Object.assign(window, { __liquidGlassHud: probe });
    }
}

try {
    await start();
} catch (error) {
    cssOnly = true;
    domGlass.setLayer(null);
    document.documentElement.dataset.renderer = 'fallback';
    updateLabel();
    window.addEventListener(
        'pagehide',
        () => {
            abort.abort();
            domGlass.dispose();
        },
        { once: true },
    );
    if (!(error instanceof Error && 'code' in error && error.code === 'WEBGL2_REQUIRED')) console.error(error);
}
