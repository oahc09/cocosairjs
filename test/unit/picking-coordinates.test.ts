/**
 * D10-07 Picking 坐标回归（headless 证据：jsdom + HEADLESS renderMode 3，无真实 GPU/DPR）。
 *
 * 边界：本仓库没有 GPU picking 公开能力（无 id-buffer 读回 API；`AirRenderTarget.readColor`
 * 是整块颜色读回，不做对象拾取）。现有拾取链是 CPU 的三段，本文件逐段钉住合同：
 *   1. PAL 输入：CSS client 坐标 -> framebuffer 坐标（左下原点，Y 翻转只发生在这里一次）；
 *   2. Camera：framebuffer 坐标 -> 世界坐标 / 射线（`screenToWorld`/`screenPointToRay`，
 *      非全屏 viewport 偏移在此生效，Y 不再翻转）；
 *   3. UITransform：世界坐标 -> 节点局部（`hitTest`/`convertToNodeSpaceAR`）。
 * 真机 DPR、真实 GPU picking、frame-rotated（横屏旋转帧）不在本文件覆盖内。
 */
import { createAirApp, Scene, Node, Camera, Vec2, Vec3, game } from '../../src';
import { UITransform } from '../../src/cocos/2d/framework/ui-transform';
import { MouseInputSource } from '../../src/pal/input/web/mouse-input';
import { TouchInputSource } from '../../src/pal/input/web/touch-input';
import { screenAdapter } from 'pal/screen-adapter';

/** CSS rect of a 364x384 back-screen canvas placed away from the page origin. */
const RECT = { x: 10, y: 20, width: 364, height: 384 };

function fakeCanvas(framebufferWidth: number, framebufferHeight: number): HTMLCanvasElement {
    return {
        width: framebufferWidth,
        height: framebufferHeight,
        getBoundingClientRect: () => ({ ...RECT }),
    } as unknown as HTMLCanvasElement;
}

function mouseSource(framebufferWidth: number, framebufferHeight: number): any {
    const source: any = Object.create(MouseInputSource.prototype);
    Object.assign(source, {
        _canvas: fakeCanvas(framebufferWidth, framebufferHeight),
        _pointLocked: false,
        _preMousePos: new Vec2(),
    });
    return source;
}

function touchSource(framebufferWidth: number, framebufferHeight: number): any {
    const source: any = Object.create(TouchInputSource.prototype);
    Object.assign(source, { _canvas: fakeCanvas(framebufferWidth, framebufferHeight) });
    return source;
}

describe('D10-07 PAL input: CSS client -> framebuffer (Y flips exactly once)', () => {
    const wasRotated = (screenAdapter as any).isFrameRotated;
    beforeAll(() => {
        (screenAdapter as any).isFrameRotated = false;
    });
    afterAll(() => {
        (screenAdapter as any).isFrameRotated = wasRotated;
    });

    // Asymmetric probe point: 91 CSS px from the left, 96 CSS px from the top.
    // A second Y flip (or a missing one) would report y = 96*dpr instead of 288*dpr.
    test.each([1, 2, 3])('mouse at DPR %i scales CSS offsets and flips Y once', (dpr) => {
        const source = mouseSource(RECT.width * dpr, RECT.height * dpr);
        const at = (clientX: number, clientY: number) => source._getLocation({ clientX, clientY });
        expect(at(RECT.x, RECT.y)).toEqual(new Vec2(0, RECT.height * dpr)); // CSS top-left = fb top-left
        expect(at(RECT.x, RECT.y + RECT.height)).toEqual(new Vec2(0, 0)); // CSS bottom-left = fb origin
        expect(at(RECT.x + RECT.width, RECT.y + RECT.height)).toEqual(new Vec2(RECT.width * dpr, 0));
        expect(at(RECT.x + 91, RECT.y + 96)).toEqual(new Vec2(91 * dpr, 288 * dpr));
        expect(at(RECT.x + 273, RECT.y + 288)).toEqual(new Vec2(273 * dpr, 96 * dpr));
    });

    test.each([1, 2, 3])('touch at DPR %i agrees with mouse on the same CSS point', (dpr) => {
        const mouse = mouseSource(RECT.width * dpr, RECT.height * dpr);
        const touch = touchSource(RECT.width * dpr, RECT.height * dpr);
        const rect = touch._getCanvasRect();
        for (const [clientX, clientY] of [
            [RECT.x, RECT.y],
            [RECT.x + 91, RECT.y + 96],
            [RECT.x + RECT.width, RECT.y + RECT.height],
        ]) {
            expect(touch._getLocation({ clientX, clientY }, rect)).toEqual(mouse._getLocation({ clientX, clientY }));
        }
    });

    test('non-uniform framebuffer scale applies per axis (stretched/letterboxed backing store)', () => {
        // Backing store is 2x horizontally but 1x vertically relative to the CSS box.
        const source = mouseSource(RECT.width * 2, RECT.height);
        expect(source._getLocation({ clientX: RECT.x + 91, clientY: RECT.y + 96 })).toEqual(new Vec2(182, 288));
        const touch = touchSource(RECT.width, RECT.height * 3);
        expect(touch._getLocation({ clientX: RECT.x + 91, clientY: RECT.y + 96 }, touch._getCanvasRect())).toEqual(
            new Vec2(91, 864),
        );
    });

    test('points outside the CSS box are not clamped; callers must bounds-check picking', () => {
        const source = mouseSource(RECT.width * 2, RECT.height * 2);
        const above = source._getLocation({ clientX: RECT.x - 5, clientY: RECT.y - 7 });
        expect(above.x).toBe(-10);
        expect(above.y).toBeGreaterThan(RECT.height * 2);
    });

    test('pointer-lock movement keeps the same Y convention (CSS down = framebuffer down)', () => {
        const source = mouseSource(RECT.width * 2, RECT.height * 2);
        source._pointLocked = true;
        source._preMousePos.set(200, 400); // framebuffer px
        const moved = source._getLocation({ movementX: 3, movementY: 5 });
        expect(moved).toEqual(new Vec2(206, 390));
    });

    test('effective DPR is min(devicePixelRatio, cap), which sizes the framebuffer', () => {
        const globals = globalThis as any;
        const originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
        const originalCap = globals.__CCDPR_CAP__;
        try {
            Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
            globals.__CCDPR_CAP__ = 2;
            expect(screenAdapter.devicePixelRatio).toBe(2);
            globals.__CCDPR_CAP__ = 3;
            expect(screenAdapter.devicePixelRatio).toBe(3);
            Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
            expect(screenAdapter.devicePixelRatio).toBe(1);
        } finally {
            if (originalDpr) Object.defineProperty(window, 'devicePixelRatio', originalDpr);
            if (originalCap === undefined) delete globals.__CCDPR_CAP__;
            else globals.__CCDPR_CAP__ = originalCap;
        }
    });
});

describe('D10-07 Camera: framebuffer -> world/ray through a non-fullscreen viewport', () => {
    let app: Awaited<ReturnType<typeof createAirApp>>;

    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });

    afterAll(async () => {
        await app.close?.();
    });

    /**
     * Ortho camera at world (10, 20) showing x in [-172, 192], y in [-172, 212],
     * rendered into viewport rect (0.25, 0.125, 0.5, 0.75) of a 728x768 framebuffer:
     * viewport pixels x in [182, 546], y in [96, 672] (asymmetric top/bottom margins).
     */
    function orthoLayer(): { scene: Scene; camera: Camera } {
        const scene = new Scene('picking-ortho');
        const cameraNode = new Node('camera');
        cameraNode.setPosition(10, 20, 100);
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.orthoWidth = 182;
        camera.orthoHeight = 192;
        scene.addChild(cameraNode);
        app.run(scene);
        game.pause();
        camera.camera!.resize(728, 768);
        camera.rect.set(0.25, 0.125, 0.5, 0.75);
        camera.camera!.setViewportInOrientedSpace(camera.rect);
        camera.camera!.update(true);
        return { scene, camera };
    }

    test('viewport corners map to ortho corners; larger framebuffer y is larger world y', () => {
        const { camera } = orthoLayer();
        const world = (x: number, y: number) => camera.screenToWorld(new Vec3(x, y, 0));
        expect(world(182, 96).x).toBeCloseTo(-172, 6); // viewport bottom-left
        expect(world(182, 96).y).toBeCloseTo(-172, 6);
        expect(world(546, 672).x).toBeCloseTo(192, 6); // viewport top-right
        expect(world(546, 672).y).toBeCloseTo(212, 6);
        expect(world(364, 384).x).toBeCloseTo(10, 6); // viewport centre = camera xy
        expect(world(364, 384).y).toBeCloseTo(20, 6);
        // Asymmetry: the same framebuffer distance above/below centre mirrors in world,
        // and a point in the bottom margin (below the viewport) extrapolates below the
        // ortho bottom instead of wrapping or flipping.
        expect(world(364, 672).y - 20).toBeCloseTo(20 - world(364, 96).y, 6);
        expect(world(364, 0).y).toBeLessThan(-172);
        expect(world(364, 768).y).toBeGreaterThan(212);
    });

    test('worldToScreen inverts screenToWorld inside the offset viewport', () => {
        const { camera } = orthoLayer();
        for (const [x, y] of [
            [200, 120],
            [455, 528],
            [545, 671],
        ] as const) {
            const roundTrip = camera.worldToScreen(camera.screenToWorld(new Vec3(x, y, 0)));
            expect(roundTrip.x).toBeCloseTo(x, 4);
            expect(roundTrip.y).toBeCloseTo(y, 4);
        }
    });

    test('ortho ray origin is the unprojected point and direction is camera forward', () => {
        const { camera } = orthoLayer();
        const ray = camera.screenPointToRay(455, 528);
        const world = camera.screenToWorld(new Vec3(455, 528, 0));
        expect(ray.o.x).toBeCloseTo(world.x, 6);
        expect(ray.o.y).toBeCloseTo(world.y, 6);
        expect(ray.d.x).toBeCloseTo(0, 6);
        expect(ray.d.y).toBeCloseTo(0, 6);
        expect(ray.d.z).toBeCloseTo(-1, 6);
    });

    test('perspective ray leans toward the picked side; viewport centre is straight ahead', () => {
        const scene = new Scene('picking-perspective');
        const cameraNode = new Node('camera');
        cameraNode.setPosition(0, 0, 10);
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.PERSPECTIVE;
        scene.addChild(cameraNode);
        app.run(scene);
        game.pause();
        camera.camera!.resize(728, 768);
        // Viewport y in [192, 576] of 768: framebuffer centre is the viewport centre,
        // so a ray through it must not lean even though margins are asymmetric in x.
        camera.rect.set(0.25, 0.25, 0.5, 0.5);
        camera.camera!.setViewportInOrientedSpace(camera.rect);
        camera.camera!.update(true);

        const centre = camera.screenPointToRay(364, 384);
        expect(centre.d.x).toBeCloseTo(0, 6);
        expect(centre.d.y).toBeCloseTo(0, 6);
        expect(centre.d.z).toBeLessThan(0);
        expect(camera.screenPointToRay(364, 576).d.y).toBeGreaterThan(0); // viewport top
        expect(camera.screenPointToRay(364, 192).d.y).toBeLessThan(0); // viewport bottom
        expect(camera.screenPointToRay(546, 384).d.x).toBeGreaterThan(0); // viewport right
        expect(camera.screenPointToRay(182, 384).d.x).toBeLessThan(0); // viewport left
        // Top/bottom lean magnitudes match: Y was flipped once in PAL, not again here.
        expect(camera.screenPointToRay(364, 576).d.y).toBeCloseTo(-camera.screenPointToRay(364, 192).d.y, 6);
    });

    test('hitTest hits at the rendered position, not at its Y- or X-mirrored twin', () => {
        const { scene, camera } = orthoLayer();
        const ui = new Node('target');
        const transform = ui.addComponent(UITransform);
        transform.setContentSize(40, 30);
        transform.setAnchorPoint(0.5, 0.5);
        ui.setPosition(101, 116, 0); // right of and above the camera centre
        scene.addChild(ui);

        const screenPos = camera.worldToScreen(new Vec3(101, 116, 0));
        expect(screenPos.x).toBeCloseTo(455, 4);
        expect(screenPos.y).toBeCloseTo(528, 4);
        expect(transform.hitTest(new Vec2(screenPos.x, screenPos.y))).toBe(true);
        expect(transform.hitTest(new Vec2(455, 768 - 528))).toBe(false); // double-flip twin
        expect(transform.hitTest(new Vec2(728 - 455, 528))).toBe(false); // X-mirrored twin
        // Half extents on screen: 20 framebuffer px in x, 22.5 in y.
        expect(transform.hitTest(new Vec2(455 + 19, 528))).toBe(true);
        expect(transform.hitTest(new Vec2(455 + 21, 528))).toBe(false);
        expect(transform.hitTest(new Vec2(455, 528 + 22))).toBe(true);
        expect(transform.hitTest(new Vec2(455, 528 + 24))).toBe(false);
    });

    test('convertToNodeSpaceAR/convertToWorldSpaceAR are inverse under offset and scale', () => {
        const { scene } = orthoLayer();
        const node = new Node('scaled');
        const transform = node.addComponent(UITransform);
        transform.setContentSize(40, 30);
        node.setPosition(30, -40, 0);
        node.setScale(2, 4, 1);
        scene.addChild(node);

        const local = transform.convertToNodeSpaceAR(new Vec3(50, 40, 0));
        expect(local.x).toBeCloseTo(10, 6);
        expect(local.y).toBeCloseTo(20, 6);
        const back = transform.convertToWorldSpaceAR(local);
        expect(back.x).toBeCloseTo(50, 6);
        expect(back.y).toBeCloseTo(40, 6);
    });
});
