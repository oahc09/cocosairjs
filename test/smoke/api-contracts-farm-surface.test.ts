/**
 * D10-10 首批 12 个 API 契约 — 农场（电子农场经营）实际导入面行为实证。
 *
 * 契约清单见 docs/reference/api-contracts-farm-surface.md（apiId 与
 * docs/example-api-inventory.json 的 units 键逐字一致，不造新 API 名）。
 *
 * 执行边界（如实标注）：jest + jsdom + HEADLESS 渲染模式（renderMode: 3，
 * EmptyDevice，见 test/setup-engine.js）。本文件真实导入公共入口 `../../src`
 * 并执行引擎 API，断言返回值 / 状态 / 交互效果；不做静态文本断言。
 * CPU/headless 边界：不证明真实 WebGL2 像素呈现、GPU 上传、浏览器输入
 * 命中测试或真机帧率；那些仍归 examples 浏览器证据（coverage-report 的
 * claimed/attested/verified 语义不变，本文件不冒充 verified）。
 * 私有触摸入口（Button._onTouchBegan/_onTouchEnded）仅用于在 headless 下
 * 驱动与 upstream-ui-font.test.ts 相同的已登记路径。
 */
// Button 在构建产物导出表中存在，但源码入口 src/index.ts 未 re-export
// src/exports/ui（与 upstream-ui-font.test.ts 相同，深路径导入）；见契约清单备注。
import { Button } from '../../src/cocos/ui/button';
import {
    Camera,
    Canvas,
    EffectAsset,
    ImageAsset,
    Label,
    Material,
    MeshRenderer,
    Node,
    Rect,
    Scene,
    Size,
    Sprite,
    SpriteFrame,
    Texture2D,
    UITransform,
    createAirApp,
    director,
    game,
    primitives,
    utils,
} from '../../src';

type AirApp = Awaited<ReturnType<typeof createAirApp>>;

describe('api contracts — farm surface (D10-10 first batch of 12)', () => {
    let app: AirApp;

    // 契约 1 createAirApp：负例必须先于正例，非法 admission 不得毒化单例。
    test('1 createAirApp: invalid canvas rejects, HEADLESS init succeeds, conflicting options reject', async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            await expect(createAirApp({ canvas: '#missing-canvas' })).rejects.toMatchObject({
                code: 'AIR_E_CANVAS',
            });
        } finally {
            errorSpy.mockRestore();
        }

        app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
        expect(app).toBeTruthy();
        expect(typeof app.run).toBe('function');
        expect(game.inited).toBe(true);

        // 同一文档单例：改配置的第二次调用被明确拒绝，而不是静默新建。
        await expect(createAirApp({ canvas: '#GameCanvas', renderMode: 3, pixelRatioCap: 1 })).rejects.toMatchObject({
            code: 'AIR_E_APP_CONFLICT',
        });
        // 相同配置复用同一 app（农场固定页刷新/重复挂载依赖此语义）。
        await expect(createAirApp({ canvas: '#GameCanvas', renderMode: 3 })).resolves.toBe(app);
    });

    test('2 Scene: runs as director scene with named children; addComponent on Scene throws', () => {
        const scene = new Scene('farm-contract-scene');
        const world = new Node('World');
        scene.addChild(world);
        app.run(scene);
        expect(director.getScene()).toBe(scene);
        expect(scene.getChildByName('World')).toBe(world);
        expect(world.scene).toBe(scene);
        // 明确不支持：组件不能直接挂 Scene（scene.ts addComponent 抛错）。
        expect(() => scene.addComponent(UITransform)).toThrow();
        expect(scene.getChildByName('NoSuchPlot')).toBeNull();
    });

    test('3 Node: hierarchy, transform and component lookup; unknown component name throws', () => {
        const parent = new Node('FarmRoot');
        const plot = new Node('Plot-0');
        parent.addChild(plot);
        plot.setPosition(12, -34, 0);
        expect(plot.parent).toBe(parent);
        expect(parent.getChildByName('Plot-0')).toBe(plot);
        expect(plot.position.x).toBe(12);
        expect(plot.position.y).toBe(-34);

        const transform = plot.addComponent(UITransform);
        expect(plot.getComponent(UITransform)).toBe(transform);
        expect(new Node('bare').getComponent(UITransform)).toBeNull();
        expect(parent.getChildByName('')).toBeNull();
        expect(() => plot.addComponent('cc.NoSuchFarmComponent')).toThrow(TypeError);

        plot.removeFromParent();
        expect(plot.parent).toBeNull();
        expect(parent.children).toHaveLength(0);
        parent.destroy();
        plot.destroy();
    });

    test('4 Canvas: binds cameraComponent; alignCanvasWithScreen=false opts out of camera resize', () => {
        const scene = new Scene('farm-canvas-scene');
        const canvasNode = new Node('Canvas');
        const canvas = canvasNode.addComponent(Canvas);
        const cameraNode = new Node('UICamera');
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.orthoHeight = 192;
        scene.addChild(canvasNode);
        scene.addChild(cameraNode);
        app.run(scene);

        canvas.alignCanvasWithScreen = false;
        canvas.cameraComponent = camera;
        expect(canvas.cameraComponent).toBe(camera);
        // 负：关闭屏幕对齐后，绑定相机不得改写农场自定的正交半高。
        expect(camera.orthoHeight).toBe(192);

        canvas.cameraComponent = null;
        expect(canvas.cameraComponent).toBeNull();
    });

    test('5 Camera: orthographic projection is settable; invalid orthoWidth throws and preserves value', () => {
        const node = new Node('FarmCamera');
        const camera = node.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.orthoHeight = 192;
        camera.orthoWidth = 182;
        expect(camera.projection).toBe(Camera.ProjectionType.ORTHO);
        expect(camera.orthoHeight).toBe(192);
        expect(camera.orthoWidth).toBe(182);

        for (const invalid of [-1, NaN, Infinity]) {
            expect(() => {
                camera.orthoWidth = invalid;
            }).toThrow(/AIR_E_ORTHO_WIDTH/);
            expect(camera.orthoWidth).toBe(182);
        }
        node.destroy();
    });

    test('6 UITransform: content size and anchor drive node UI size; priority on RenderRoot2D is refused', () => {
        const node = new Node('PlotCell');
        const transform = node.addComponent(UITransform);
        const sizeChanged = jest.fn();
        node.on(Node.EventType.SIZE_CHANGED, sizeChanged);
        transform.setContentSize(64, 48);
        transform.setAnchorPoint(0, 1);
        expect(transform.width).toBe(64);
        expect(transform.height).toBe(48);
        expect(transform.anchorX).toBe(0);
        expect(transform.anchorY).toBe(1);
        expect(sizeChanged).toHaveBeenCalled();

        // 负：RenderRoot2D（Canvas）节点上 priority 明确不支持，警告且不生效。
        const canvasNode = new Node('Canvas');
        canvasNode.addComponent(Canvas);
        const rootTransform = canvasNode.getComponent(UITransform) ?? canvasNode.addComponent(UITransform);
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const before = rootTransform.priority;
            rootTransform.priority = before + 7;
            expect(rootTransform.priority).toBe(before);
        } finally {
            warnSpy.mockRestore();
        }
        node.destroy();
        canvasNode.destroy();
    });

    test('7 Sprite+SpriteFrame: frame rect/originalSize apply to sprite; atlas-less switch and null texture are refused', () => {
        const frame = new SpriteFrame();
        frame.rect = new Rect(4, 4, 64, 32);
        frame.originalSize = new Size(80, 48);
        const node = new Node('CropSprite');
        const transform = node.addComponent(UITransform);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.RAW;
        sprite.spriteFrame = frame;
        expect(sprite.spriteFrame).toBe(frame);
        expect(transform.width).toBe(80);
        expect(transform.height).toBe(48);

        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            // 负：无 atlas 时按名切换失败且保留当前帧。
            sprite.changeSpriteFrameFromAtlas('tomato-ripe');
            expect(sprite.spriteFrame).toBe(frame);
            // 负：SpriteFrame.texture 不接受 null，警告且不清空已有纹理引用语义。
            const texture = new Texture2D();
            texture.image = new ImageAsset({
                width: 16,
                height: 16,
                _data: new Uint8Array(16 * 16 * 4),
                _compressed: false,
                format: Texture2D.PixelFormat.RGBA8888,
            });
            frame.texture = texture;
            frame.texture = null as unknown as Texture2D;
            expect(frame.texture).toBe(texture);
            // 负：rect 超出纹理边界时 checkRect 明确返回 false。
            frame.rect = new Rect(8, 8, 64, 32);
            expect(frame.checkRect(texture)).toBe(false);
        } finally {
            warnSpy.mockRestore();
            errorSpy.mockRestore();
        }
        node.destroy();
    });

    test('8 Label: string and fontSize are live state; null string is guarded to empty', () => {
        const node = new Node('TaskLabel');
        node.addComponent(UITransform).setContentSize(200, 40);
        const label = node.addComponent(Label);
        label.string = '收获番茄\n喂猫';
        label.fontSize = 20;
        label.enableWrapText = true;
        expect(label.string).toBe('收获番茄\n喂猫');
        expect(label.fontSize).toBe(20);
        expect(label.enableWrapText).toBe(true);

        // 负（守卫归一化，非抛错）：null/undefined 不得让 string 变成非字符串。
        label.string = null as unknown as string;
        expect(label.string).toBe('');
        node.destroy();
    });

    test('9 Button: pressed touch end emits CLICK; interactable=false blocks the click', () => {
        const scene = new Scene('farm-button-scene');
        const node = new Node('SeedButton');
        node.addComponent(UITransform).setContentSize(72, 72);
        const button = node.addComponent(Button);
        scene.addChild(node);
        app.run(scene);
        game.pause();

        const clicks: unknown[] = [];
        button.on(Button.EventType.CLICK, (clicked: Button) => clicks.push(clicked));
        const touch = button as unknown as {
            _onTouchBegan(event: { propagationStopped: boolean }): void;
            _onTouchEnded(event: { propagationStopped: boolean }): void;
        };
        touch._onTouchBegan({ propagationStopped: false });
        touch._onTouchEnded({ propagationStopped: false });
        expect(clicks).toEqual([button]);

        // 负：禁用后同样的按下/抬起不得再触发 CLICK（农场锁定种子卡依赖此语义）。
        button.interactable = false;
        expect(button.interactable).toBe(false);
        touch._onTouchBegan({ propagationStopped: false });
        touch._onTouchEnded({ propagationStopped: false });
        expect(clicks).toHaveLength(1);
        button.interactable = true;
    });

    test('10 Texture2D+ImageAsset: procedural image binds size/format; clearing image resets to empty', () => {
        const size = 8;
        const image = new ImageAsset({
            width: size,
            height: size,
            _data: new Uint8Array(size * size * 4).fill(200),
            _compressed: false,
            format: Texture2D.PixelFormat.RGBA8888,
        });
        const texture = new Texture2D();
        texture.image = image;
        expect(texture.image).toBe(image);
        expect(texture.width).toBe(size);
        expect(texture.height).toBe(size);

        // 负：清空 image 后纹理回到空状态，而不是保留陈旧尺寸。
        texture.image = null;
        expect(texture.image).toBeNull();
        expect(texture.width).toBe(0);
        expect(texture.height).toBe(0);
    });

    test('11 MeshRenderer+Material+EffectAsset: builtin effect material binds to renderer; unknown effect/property do not fabricate state', () => {
        const material = new Material();
        material.initialize({ effectName: 'builtin-unlit' });
        expect(material.passes.length).toBeGreaterThan(0);
        expect(material.effectAsset).toBeTruthy();

        const node = new Node('ShaderQuad');
        const renderer = node.addComponent(MeshRenderer);
        renderer.mesh = utils.createMesh(primitives.quad({ width: 2, height: 2 }));
        renderer.setSharedMaterial(material, 0);
        expect(renderer.getSharedMaterial(0)).toBe(material);
        expect(renderer.mesh).toBeTruthy();

        // 负：未知 uniform 读回 null；未知 effect 名查不到资产，不伪造。
        expect(material.getProperty('u_no_such_farm_uniform')).toBeNull();
        expect(EffectAsset.get('no-such-farm-effect')).toBeNull();

        // 负（PR #41 行为）：MeshRenderer 放在 Canvas 下必须警告而非静默不画。
        const canvasNode = new Node('Canvas');
        canvasNode.addComponent(Canvas);
        const underCanvas = new Node('UnderCanvasQuad');
        canvasNode.addChild(underCanvas);
        const covered = underCanvas.addComponent(MeshRenderer);
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            (covered as unknown as { _warnIfUnderCanvas(): void })._warnIfUnderCanvas();
            expect(warnSpy).toHaveBeenCalledTimes(1);
            expect(String(warnSpy.mock.calls[0][0])).toContain('under a Canvas');
        } finally {
            warnSpy.mockRestore();
        }
        node.destroy();
        canvasNode.destroy();
        material.destroy();
    });

    test('12 game.frameRate: setting rate updates frameTime; non-numeric rate falls back to 60', () => {
        const original = game.frameRate;
        try {
            game.frameRate = 30;
            expect(game.frameRate).toBe(30);
            expect(game.frameTime).toBeCloseTo(1000 / 30);

            game.frameRate = 12;
            expect(game.frameRate).toBe(12);
            expect(game.frameTime).toBeCloseTo(1000 / 12);

            // 负（守卫回退，非抛错）：非法字符串不得把帧率毒化为 NaN。
            game.frameRate = 'not-a-rate';
            expect(game.frameRate).toBe(60);
            expect(game.frameTime).toBeCloseTo(1000 / 60);
        } finally {
            game.frameRate = original;
        }
        expect(game.frameRate).toBe(original);
    });
});
