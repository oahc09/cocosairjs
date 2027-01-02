import { createAirApp, Scene, Node, Mask, Graphics, UITransform, Vec2 } from '../../src';
import { CCObject } from '../../src/cocos/core/data/object';
let scene: Scene;
beforeAll(async () => {
    document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
    const app = await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    scene = new Scene('graphics mask');
    app.run(scene);
});
afterEach(() => {
    for (const n of [...scene.children]) n.destroy();
    CCObject._deferredDestroy();
});
function fixture() {
    const n = new Node();
    n.addComponent(UITransform).setContentSize(100, 100);
    scene.addChild(n);
    const mask = n.addComponent(Mask);
    mask.type = Mask.Type.GRAPHICS_STENCIL;
    const graphic = mask.subComp as Graphics;
    graphic.clear();
    return { mask, graphic, n };
}
const hit = (m: Mask, x: number, y: number) => m.isHit(new Vec2(x, y));
test('triangulated stencil coverage updates without node transform, including clear and inverted', () => {
    const { mask, graphic } = fixture();
    graphic.rect(-40, -40, 80, 80);
    graphic.fill();
    expect(hit(mask, 30, 0)).toBe(true);
    expect(hit(mask, 45, 0)).toBe(false);
    graphic.clear();
    graphic.rect(-10, -10, 20, 20);
    graphic.fill();
    expect(hit(mask, 30, 0)).toBe(false);
    expect(hit(mask, 0, 0)).toBe(true);
    graphic.clear();
    expect(hit(mask, 0, 0)).toBe(false);
    mask.inverted = true;
    expect(hit(mask, 0, 0)).toBe(true);
});
test('concave fill and separate strokes use drawn triangles rather than bounding polygon', () => {
    const { mask, graphic } = fixture();
    graphic.moveTo(-30, -30);
    graphic.lineTo(30, -30);
    graphic.lineTo(30, -10);
    graphic.lineTo(-10, -10);
    graphic.lineTo(-10, 30);
    graphic.lineTo(-30, 30);
    graphic.close();
    graphic.fill();
    expect(hit(mask, -20, 20)).toBe(true);
    expect(hit(mask, 20, 20)).toBe(false);
    graphic.lineWidth = 4;
    graphic.moveTo(10, 10);
    graphic.lineTo(40, 10);
    graphic.stroke();
    expect(hit(mask, 20, 10)).toBe(true);
    expect(hit(mask, 20, 16)).toBe(false);
});
test('empty enabled graphics stencil still submits mask scope; ordinary empty Graphics does not', () => {
    const { graphic, mask } = fixture();
    const commit = jest.fn();
    graphic.updateRenderer();
    graphic.fillBuffers({ commitModel: commit } as any);
    expect(commit).toHaveBeenCalledTimes(1);
    mask.inverted = true;
    graphic.updateRenderer();
    graphic.fillBuffers({ commitModel: commit } as any);
    expect(commit).toHaveBeenCalledTimes(2);
    mask.enabled = false;
    graphic.updateRenderer();
    graphic.fillBuffers({ commitModel: commit } as any);
    expect(commit).toHaveBeenCalledTimes(2);
    const n = new Node();
    scene.addChild(n);
    const plain = n.addComponent(Graphics);
    plain.clear();
    plain.updateRenderer();
    plain.fillBuffers({ commitModel: commit } as any);
    expect(commit).toHaveBeenCalledTimes(2);
});
test('ordinary rectangle including rounded corner and inverted, then ellipse hit contracts unchanged', () => {
    const { mask, n } = fixture();
    n.getComponent(UITransform)!.setContentSize(100, 80);
    mask.type = Mask.Type.GRAPHICS_RECT;
    const points = [
        [-46, -36],
        [0, 0],
        [-58, 0],
    ];
    expect(points.map((p) => hit(mask, p[0], p[1]))).toEqual([true, true, false]);
    mask.radius = 20;
    expect(points.map((p) => hit(mask, p[0], p[1]))).toEqual([false, true, false]);
    mask.inverted = true;
    expect(points.map((p) => hit(mask, p[0], p[1]))).toEqual([true, false, true]);
    mask.inverted = false;
    mask.type = Mask.Type.GRAPHICS_ELLIPSE;
    expect(hit(mask, 0, 0)).toBe(true);
    expect(hit(mask, 45, 35)).toBe(false);
});

test('live nested Mask activation refreshes existing descendant input ancestry', () => {
    const { n, mask: outer } = fixture();
    const inside = new Node('inner');
    inside.addComponent(UITransform).setContentSize(100, 100);
    n.addChild(inside);
    const child = new Node('child');
    child.addComponent(UITransform).setContentSize(100, 100);
    inside.addChild(child);
    child.on(Node.EventType.TOUCH_START, () => {});
    const masks = () => child.eventProcessor.maskList?.map((entry) => entry.comp.uuid);
    expect(masks()).toEqual([outer.uuid]);
    const inner = inside.addComponent(Mask);
    expect(masks()).toEqual([inner.uuid, outer.uuid]);
    inner.enabled = false;
    inner.enabled = true;
    expect(masks()).toEqual([inner.uuid, outer.uuid]);
});

test('retiring nested Mask keeps the outer cached input scope and permits fresh insertion', () => {
    const { n, mask: outer } = fixture();
    const inside = new Node('inner');
    inside.addComponent(UITransform).setContentSize(100, 100);
    n.addChild(inside);
    const inner = inside.addComponent(Mask);
    const child = new Node('child');
    child.addComponent(UITransform).setContentSize(100, 100);
    inside.addChild(child);
    child.on(Node.EventType.TOUCH_START, () => {});
    const masks = () => child.eventProcessor.maskList?.map((entry) => entry.comp.uuid);
    expect(masks()).toEqual([inner.uuid, outer.uuid]);
    inner.destroy();
    CCObject._deferredDestroy();
    expect(masks()).toEqual([outer.uuid]);
    const fresh = inside.addComponent(Mask);
    expect(masks()).toEqual([fresh.uuid, outer.uuid]);
});
