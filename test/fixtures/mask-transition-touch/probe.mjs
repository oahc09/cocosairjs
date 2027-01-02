import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend'),
    canvas = document.querySelector('canvas');
const app = await cc.createAirApp({
    canvas,
    renderer: backend,
    pixelRatioCap: 2,
    screenMode: 'container',
    container: '#host',
});
const scene = new cc.Scene('EX04 real SceneStack contacts'),
    layer = cc.Layers.Enum.UI_2D;
const camNode = new cc.Node('camera');
scene.addChild(camNode);
camNode.setPosition(0, 0, 1000);
const camera = camNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 192;
camera.near = 1;
camera.far = 2000;
camera.visibility = layer;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
const logs = [],
    raw = [],
    targets = new Map();
for (const type of ['touchstart', 'touchend', 'touchcancel'])
    canvas.addEventListener(
        type,
        (e) => raw.push({ type, trusted: e.isTrusted, ids: Array.from(e.changedTouches, (t) => t.identifier) }),
        true,
    );
const stack = new cc.SceneStack(scene, { canvas, maxCachedPages: 1 });
function build(name) {
    const page = new cc.Node(name);
    page.layer = layer;
    page.addComponent(cc.RenderRoot2D);
    const n = new cc.Node(name + ' button');
    n.layer = layer;
    n.addComponent(cc.UITransform).setContentSize(120, 120);
    page.addChild(n);
    const g = n.addComponent(cc.Graphics);
    g.fillColor = name === 'A' ? new cc.Color(230, 60, 30, 255) : new cc.Color(30, 230, 60, 255);
    g.fillRect(-60, -60, 120, 120);
    for (const type of [cc.Node.EventType.TOUCH_START, cc.Node.EventType.TOUCH_END, cc.Node.EventType.TOUCH_CANCEL])
        n.on(type, (e) => logs.push({ page: name, type: e.type, id: e.getID?.() ?? e.touch?.getID?.() }));
    targets.set(name, n);
    return page;
}
app.run(scene);
await stack.push(() => build('A'), 'A');
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
const step = async () => {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
};
await step();
const client = (x, y) => {
    const p = camera.worldToScreen(new cc.Vec3(x, y, 0)),
        r = canvas.getBoundingClientRect();
    return { x: r.left + (p.x * r.width) / canvas.width, y: r.bottom - (p.y * r.height) / canvas.height };
};
const coordinate = (x, y) => {
    const p = camera.worldToScreen(new cc.Vec3(x, y, 0)),
        ray = camera.screenPointToRay(p.x, p.y),
        t = -ray.o.z / ray.d.z,
        wx = ray.o.x + ray.d.x * t,
        wy = ray.o.y + ray.d.y * t;
    return {
        x,
        y,
        world: [wx, wy],
        error: Math.hypot(wx - x, wy - y),
        hit: targets.get(stack.top.name).getComponent(cc.UITransform).hitTest(new cc.Vec2(p.x, p.y)),
        client: client(x, y),
    };
};
window.transitionProbe = {
    client,
    coordinate,
    logs: () => logs.slice(),
    raw: () => raw.slice(),
    state: () => ({
        top: stack.top.name,
        inTransition: stack.inTransition,
        blocked: stack.inputBlockedCount,
        canvas: [canvas.width, canvas.height],
        rect: canvas.getBoundingClientRect().toJSON(),
    }),
    begin() {
        void stack.push(() => build('B'), 'B', { transitionMs: 2000 });
        return stack.inTransition;
    },
    step,
    async move() {
        camNode.setPosition(25, 0, 1000);
        await step();
    },
    async close() {
        clock.end();
        stack.dispose();
        await app.close();
    },
};
window.transitionReady = true;
