/**
 * D10-08 Pixel Snap 小屏回归（headless 证据：jsdom + HEADLESS renderMode 3；
 * 364x384 帧缓冲通过 stub `screen.windowSize` 注入，不是真机背屏实测）。
 *
 * 只补 `air-pixel-perfect.test.ts` 未覆盖的：364x384 分数坐标、letterbox（含上下/左右
 * 非对称边距）、三层嵌套顺序、禁用内层时外层接管、吸附后输入命中与屏幕位置对应、
 * 全关模式不变、绝对位置运动不累积漂移。
 */
import { createAirApp, Scene, Node, Camera, Vec2, Vec3, director, DirectorEvent, game } from '../../src';
import { UITransform } from '../../src/cocos/2d/framework/ui-transform';
import { screen } from '../../src/cocos/core/platform/screen';
import { AirPixelGrid, AirPixelPerfect, AirPixelViewport, resolveAirPixelRatio } from '../../src/air/ui/ui-pixel-perfect';

const SMALL = { width: 364, height: 384 };

function viewport(over: Partial<AirPixelViewport> = {}): AirPixelViewport {
    return {
        windowWidth: SMALL.width,
        windowHeight: SMALL.height,
        viewportX: 0,
        viewportY: 0,
        viewportWidth: 1,
        viewportHeight: 1,
        cameraX: 0,
        cameraY: 0,
        orthoHeight: SMALL.height / 2,
        orthoWidth: SMALL.width / 2,
        ...over,
    };
}

function isAligned(grid: AirPixelGrid, x: number, y: number): boolean {
    const px = grid.toPixelX(x);
    const py = grid.toPixelY(y);
    return Math.abs(px - Math.round(px)) < 1e-9 && Math.abs(py - Math.round(py)) < 1e-9;
}

/** Run `fn` with a stubbed framebuffer size; the component reads it on every snap. */
function withWindowSize<T>(width: number, height: number, fn: () => T): T {
    Object.defineProperty(screen, 'windowSize', {
        configurable: true,
        get: () => ({ width, height }),
    });
    try {
        return fn();
    } finally {
        delete (screen as any).windowSize;
    }
}

function makeUiNode(name: string, width = 40, height = 30): Node {
    const node = new Node(name);
    const transform = node.addComponent(UITransform);
    transform.setContentSize(width, height);
    transform.setAnchorPoint(0.5, 0.5);
    return node;
}

describe('D10-08 364x384 grid math', () => {
    test.each([1, 2, 3])('framebuffer scale %ix resolves and snaps fractional coords', (scale) => {
        const vp = viewport({
            windowWidth: SMALL.width * scale,
            windowHeight: SMALL.height * scale,
        });
        expect(resolveAirPixelRatio(vp, { referenceHeight: SMALL.height })).toBe(scale);
        const grid = new AirPixelGrid(vp);
        expect(grid.scaleX).toBe(scale);
        expect(grid.scaleY).toBe(scale);
        for (const [x, y] of [
            [0.37, -0.62],
            [-181.49, 191.51],
            [91.25, 96.75],
            [-0.5, 0.5],
        ] as const) {
            const snappedX = grid.roundX(x);
            const snappedY = grid.roundY(y);
            expect(isAligned(grid, snappedX, snappedY)).toBe(true);
            // Never displaced by more than half a device pixel.
            expect(Math.abs(grid.toPixelX(snappedX) - grid.toPixelX(x))).toBeLessThanOrEqual(0.5 + 1e-9);
            expect(Math.abs(grid.toPixelY(snappedY) - grid.toPixelY(y))).toBeLessThanOrEqual(0.5 + 1e-9);
        }
    });

    test('asymmetric vertical letterbox: bottom margin 86, top margin 30 of 500', () => {
        // Viewport rect is bottom-origin: y = 86/500 keeps the larger margin at the bottom.
        const grid = new AirPixelGrid(
            viewport({ windowHeight: 500, viewportY: 86 / 500, viewportHeight: SMALL.height / 500 }),
        );
        expect(grid.scaleY).toBe(1);
        expect(grid.toPixelY(-192)).toBe(86); // ortho bottom lands on the letterbox edge
        expect(grid.toPixelY(192)).toBe(470); // 500 - 30 top margin, not 500 - 86
        expect(isAligned(grid, grid.roundX(10.37), grid.roundY(-20.62))).toBe(true);
    });

    test('asymmetric horizontal letterbox: left margin 100, right margin 36 of 500', () => {
        const grid = new AirPixelGrid(
            viewport({ windowWidth: 500, viewportX: 100 / 500, viewportWidth: SMALL.width / 500 }),
        );
        expect(grid.scaleX).toBe(1);
        expect(grid.toPixelX(-182)).toBe(100);
        expect(grid.toPixelX(182)).toBe(464);
        expect(isAligned(grid, grid.roundX(-10.37), grid.roundY(20.62))).toBe(true);
    });

    test('snapRect edges land on whole pixels at 1:1 small-screen scale', () => {
        const grid = new AirPixelGrid(viewport());
        const rect = grid.snapRect(10.4, -3.6, 20.3, 9.7, 0.5, 0.5);
        expect(isAligned(grid, rect.x - rect.width / 2, rect.y - rect.height / 2)).toBe(true);
        expect(isAligned(grid, rect.x + rect.width / 2, rect.y + rect.height / 2)).toBe(true);
        expect(Number.isInteger(rect.width)).toBe(true);
        expect(Number.isInteger(rect.height)).toBe(true);
    });
});

describe('D10-08 AirPixelPerfect on a 364x384 framebuffer', () => {
    let app: Awaited<ReturnType<typeof createAirApp>>;

    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });

    afterAll(async () => {
        await app.close?.();
    });

    function layer(ratio = 1): { root: Node; camera: Camera; component: AirPixelPerfect } {
        const root = makeUiNode('layer', SMALL.width, SMALL.height);
        const cameraNode = new Node('camera');
        cameraNode.setPosition(0, 0, 100);
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.rect.set(0, 0, 1, 1);
        camera.orthoWidth = SMALL.width / (2 * ratio);
        camera.orthoHeight = SMALL.height / (2 * ratio);
        const component = root.addComponent(AirPixelPerfect);
        component.camera = camera;
        component.pixelRatioOverride = ratio;
        component.autoSnap = false;
        return { root, camera, component };
    }

    test('fractional positions snap at 364x384 and repeated snaps do not drift', () => {
        withWindowSize(SMALL.width, SMALL.height, () => {
            const { root, component } = layer();
            const child = makeUiNode('child');
            child.setPosition(91.37, -96.62, 0);
            root.addChild(child);
            expect(component.snapNow()).toBe(true);
            expect(child.worldPosition.x).toBe(91);
            expect(child.worldPosition.y).toBe(-97);
            for (let i = 0; i < 20; i++) {
                expect(component.snapNow()).toBe(false);
            }
            expect(child.worldPosition.x).toBe(91);
            expect(child.worldPosition.y).toBe(-97);
        });
    });

    test('letterboxed camera viewport snaps inside the letterbox, not the full window', () => {
        withWindowSize(SMALL.width, 500, () => {
            const { root, camera, component } = layer();
            camera.rect.set(0, 86 / 500, 1, SMALL.height / 500);
            const child = makeUiNode('child');
            child.setPosition(10.37, -20.62, 0);
            root.addChild(child);
            expect(component.snapNow()).toBe(true);
            const grid = component.grid!;
            expect(isAligned(grid, child.worldPosition.x, child.worldPosition.y)).toBe(true);
            const pixelY = grid.toPixelY(child.worldPosition.y);
            expect(pixelY).toBeGreaterThanOrEqual(86);
            expect(pixelY).toBeLessThanOrEqual(470);
            expect(camera.orthoHeight).toBe(192); // viewport height / 2 at ratio 1
        });
    });

    test('three nested layers align when snapped outer-to-inner', () => {
        withWindowSize(SMALL.width, SMALL.height, () => {
            const { root, camera, component: outer } = layer();
            root.setPosition(0.37, 0.29, 0);
            const mid = makeUiNode('mid');
            mid.setPosition(10.31, -5.47, 0);
            root.addChild(mid);
            const midComponent = mid.addComponent(AirPixelPerfect);
            midComponent.camera = camera;
            midComponent.pixelRatioOverride = 1;
            midComponent.autoSnap = false;
            const tip = makeUiNode('tip');
            tip.setPosition(-3.73, 7.19, 0);
            mid.addChild(tip);
            const tipComponent = tip.addComponent(AirPixelPerfect);
            tipComponent.camera = camera;
            tipComponent.pixelRatioOverride = 1;
            tipComponent.autoSnap = false;

            outer.snapNow();
            midComponent.snapNow();
            tipComponent.snapNow();
            const grid = outer.grid!;
            for (const node of [root, mid, tip]) {
                expect(isAligned(grid, node.worldPosition.x, node.worldPosition.y)).toBe(true);
            }
        });
    });

    test('a disabled nested component does not claim its subtree; the outer layer snaps it', () => {
        withWindowSize(SMALL.width, SMALL.height, () => {
            const { root, camera, component: outer } = layer();
            const inner = makeUiNode('inner');
            inner.setPosition(10.37, 20.62, 0);
            root.addChild(inner);
            const innerComponent = inner.addComponent(AirPixelPerfect);
            innerComponent.camera = camera;
            innerComponent.autoSnap = false;
            innerComponent.enabled = false;

            expect(outer.snapNow()).toBe(true);
            expect(isAligned(outer.grid!, inner.worldPosition.x, inner.worldPosition.y)).toBe(true);
        });
    });

    test('all snap modes off leaves camera and layout exactly as authored', () => {
        withWindowSize(SMALL.width, SMALL.height, () => {
            const { root, camera, component } = layer();
            component.snapCamera = false;
            component.snapPosition = false;
            component.snapSizes = false;
            camera.orthoHeight = 200; // fractional scale 384/400, must survive
            camera.orthoWidth = 190;
            const child = makeUiNode('child', 20.3, 9.7);
            child.setPosition(10.37, -20.62, 0);
            root.addChild(child);

            expect(component.snapNow()).toBe(false);
            expect(camera.orthoHeight).toBe(200);
            expect(camera.orthoWidth).toBe(190);
            expect(child.worldPosition.x).toBeCloseTo(10.37, 9);
            expect(child.worldPosition.y).toBeCloseTo(-20.62, 9);
            const transform = child.getComponent(UITransform)!;
            expect(transform.width).toBeCloseTo(20.3, 9);
            expect(transform.height).toBeCloseTo(9.7, 9);
        });
    });

    test('autoSnap off ignores BEFORE_DRAW; turning it on snaps on the next frame event', () => {
        const { root, component } = layer();
        const child = makeUiNode('child');
        child.setPosition(10.37, 20.62, 0);
        root.addChild(child);
        const scene = new Scene('pixel-small-autosnap');
        scene.addChild(root);
        app.run(scene);
        game.pause();

        withWindowSize(SMALL.width, SMALL.height, () => {
            director.emit(DirectorEvent.BEFORE_DRAW);
            expect(child.worldPosition.x).toBeCloseTo(10.37, 9);
            component.autoSnap = true;
            director.emit(DirectorEvent.BEFORE_DRAW);
            expect(isAligned(component.grid!, child.worldPosition.x, child.worldPosition.y)).toBe(true);
            component.autoSnap = false;
        });
    });

    test('snapped node is hit at its integer screen position, not the mirrored one', () => {
        const { root, camera, component } = layer();
        const child = makeUiNode('target', 40, 30);
        child.setPosition(91.37, 96.62, 0); // right of and above centre
        root.addChild(child);
        const scene = new Scene('pixel-small-hit');
        scene.addChild(root);
        scene.addChild(camera.node);
        app.run(scene);
        game.pause();
        camera.camera!.resize(SMALL.width, SMALL.height);
        camera.camera!.update(true);

        withWindowSize(SMALL.width, SMALL.height, () => {
            expect(component.snapNow()).toBe(true);
        });
        expect(child.worldPosition.x).toBe(91);
        expect(child.worldPosition.y).toBe(97);
        const screenPos = camera.worldToScreen(new Vec3(91, 97, 0));
        expect(screenPos.x).toBeCloseTo(273, 4); // 182 + 91
        expect(screenPos.y).toBeCloseTo(289, 4); // 192 + 97, above centre = larger y
        const transform = child.getComponent(UITransform)!;
        expect(transform.hitTest(new Vec2(screenPos.x, screenPos.y))).toBe(true);
        expect(transform.hitTest(new Vec2(screenPos.x, SMALL.height - screenPos.y))).toBe(false);
        expect(transform.hitTest(new Vec2(screenPos.x + 21, screenPos.y))).toBe(false);
        expect(transform.hitTest(new Vec2(screenPos.x, screenPos.y + 16))).toBe(false);
    });

    test('absolute-position motion over 60 frames never accumulates snap drift', () => {
        withWindowSize(SMALL.width, SMALL.height, () => {
            const { root, component } = layer();
            const child = makeUiNode('mover');
            root.addChild(child);
            const start = { x: -90.13, y: 80.29 };
            const step = { x: 0.37, y: -0.61 };
            for (let frame = 0; frame <= 60; frame++) {
                // Tween-style: authored position is absolute each frame, snap only rounds it.
                const authoredX = start.x + step.x * frame;
                const authoredY = start.y + step.y * frame;
                child.setPosition(authoredX, authoredY, 0);
                component.snapNow();
                expect(Math.abs(child.worldPosition.x - authoredX)).toBeLessThanOrEqual(0.5 + 1e-9);
                expect(Math.abs(child.worldPosition.y - authoredY)).toBeLessThanOrEqual(0.5 + 1e-9);
            }
            expect(child.worldPosition.x).toBe(Math.round(start.x + step.x * 60));
            expect(child.worldPosition.y).toBe(Math.round(start.y + step.y * 60));
            // Returning to the authored start restores the exact first snapped position.
            child.setPosition(start.x, start.y, 0);
            component.snapNow();
            expect(child.worldPosition.x).toBe(Math.round(start.x));
            expect(child.worldPosition.y).toBe(Math.round(start.y));
        });
    });
});
