import * as cc from '/build/cocosair.module.js';
const $ = (id) => document.getElementById(id),
    canvas = $('stage');
const backend = new URL(location.href).searchParams.get('backend') || 'webgl2';
const app = await cc.createAirApp({
    canvas,
    renderer: backend,
    pixelRatioCap: 2,
    screenMode: 'container',
    container: '#host',
});
const layer = cc.Layers.Enum.UI_2D,
    scene = new cc.Scene('Orbital aperture');
const device = cc.director.root.device;
if (device.gfxAPI !== (backend === 'webgl2' ? cc.gfx.API.WEBGL2 : cc.gfx.API.WEBGPU))
    throw Error('Backend unavailable ' + backend);
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const cameraNode = new cc.Node('Orbit camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 1000);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 192;
camera.near = 1;
camera.far = 2000;
camera.visibility = layer;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(12, 22, 34, 255);
const parents = [],
    log = [],
    native = [];
let number = 0,
    steps = 0,
    disposed = false,
    sequence = Promise.resolve();
function listen(e) {
    native.push({ type: e.type, trusted: e.isTrusted, count: e.changedTouches?.length ?? 1 });
    if (native.length > 100) native.shift();
}
for (const ev of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup'])
    canvas.addEventListener(ev, listen, true);
const stack = new cc.SceneStack(scene, { canvas, maxCachedPages: 1 });
const node = (parent, name) => {
    const n = new cc.Node(name);
    n.layer = layer;
    parent.addChild(n);
    n.addComponent(cc.UITransform).setContentSize(302, 302);
    return n;
};
const poly = (g, p) => {
    g.clear();
    g.moveTo(...p[0]);
    p.slice(1).forEach((v) => g.lineTo(...v));
    g.close();
    g.fill();
};
const arc = (radius, a, b) =>
    Array.from({ length: 97 }, (_, i) => [
        radius * Math.cos(a + ((b - a) * i) / 96),
        radius * Math.sin(a + ((b - a) * i) / 96),
    ]);
function shapePoints() {
    const kind = $('shape').value,
        theta = (Number($('sweep').value) * Math.PI) / 180;
    if (kind === 'circle') return arc(130, 0, Math.PI * 2);
    if (kind === 'sector') return [[0, 0], ...arc(130, 0, theta)];
    return [...arc(130, 0, Math.PI * 2), ...arc(60, Math.PI * 2, 0)];
}
function draw(entry) {
    poly(entry.mask.subComp, shapePoints());
    const right = $('nested').checked ? 0 : 145;
    poly(entry.inner.subComp, [
        [-145, -145],
        [right, -145],
        [right, 145],
        [-145, 145],
    ]);
    const g = entry.g,
        even = entry.i % 2 === 0;
    g.clear();
    g.fillColor = even ? new cc.Color(33, 118, 127, 255) : new cc.Color(90, 57, 123, 255);
    g.fillRect(-151, -151, 302, 302);
    g.fillColor = even ? new cc.Color(44, 159, 159, 255) : new cc.Color(144, 91, 128, 255);
    g.fillRect(-151, -151, 302, 136);
    g.fillColor = even ? new cc.Color(250, 194, 117, 255) : new cc.Color(196, 211, 245, 255);
    g.circle(50, 29, 32);
    g.fill();
    let x = Math.max(1, Math.min(9999, Number($('seed').value) | 0)) | 0;
    const rand = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 94; i++) {
        const r = rand();
        g.fillColor = new cc.Color(214, 229, 210, 255);
        g.circle(rand() * 292 - 146, rand() * 292 - 146, 0.7 + r * 1.25);
        g.fill();
    }
    for (let k = 0; k < 3; k++) {
        g.fillColor = even
            ? new cc.Color(24 + k * 4, 82 - k * 11, 94 - k * 12, 255)
            : new cc.Color(75 - k * 12, 66 - k * 12, 105 - k * 12, 255);
        g.moveTo(-151, -151);
        for (let px = -151; px <= 155; px += 6)
            g.lineTo(px, -47 - k * 14 + 13 * Math.sin(px * 0.03 + k * 2) + 7 * Math.cos(px * 0.06 + k));
        g.lineTo(155, -151);
        g.close();
        g.fill();
    }
}
function createPage(i) {
    const root = new cc.Node('Sky ' + i);
    root.layer = layer;
    root.addComponent(cc.RenderRoot2D);
    const clip = node(root, 'Outer aperture'),
        nested = node(clip, 'Inner window'),
        paint = node(nested, 'Sky painting');
    const mask = clip.addComponent(cc.Mask);
    mask.type = cc.Mask.Type.GRAPHICS_STENCIL;
    const inner = nested.addComponent(cc.Mask);
    inner.type = cc.Mask.Type.GRAPHICS_STENCIL;
    const g = paint.addComponent(cc.Graphics),
        entry = { i, mask, inner, g };
    parents[0] = entry;
    draw(entry);
    for (const name of [cc.Node.EventType.TOUCH_START, cc.Node.EventType.TOUCH_END, cc.Node.EventType.TOUCH_CANCEL])
        paint.on(name, (e) => {
            log.push({ sky: i, type: e.type, id: e.getID?.() ?? e.touch?.getID?.() });
            if (log.length > 100) log.shift();
            status();
        });
    return root;
}
function status() {
    const last = log.at(-1);
    $('status').textContent =
        'Sky ' +
        (number % 2 ? 'Dusk' : 'Dawn') +
        ' · ' +
        $('shape').value +
        ' · ' +
        (last ? 'last hit: ' + last.type + ' on ' + (last.sky % 2 ? 'Dusk' : 'Dawn') : 'no contact');
}
app.run(scene);
await stack.push(() => createPage(0), 'Dawn');
const clock = cc.createStepClock({ stepTimeoutMs: 5000 });
clock.begin();
async function frame() {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    steps++;
}
function enqueue(fn) {
    sequence = sequence
        .then(async () => {
            if (disposed) return;
            await fn();
            await frame();
            status();
        })
        .catch((e) => {
            window.orbitError = String(e);
            $('status').textContent = String(e);
        });
    return sequence;
}
function switchSky() {
    if (disposed || stack.inTransition) return Promise.resolve();
    number += 1;
    const done = stack.push(() => createPage(number), 'sky-' + number, { transitionMs: 240 });
    return enqueue(() => done);
}
for (const id of ['shape', 'nested', 'sweep', 'seed'])
    $(id).addEventListener(id === 'sweep' ? 'input' : 'change', () => enqueue(() => draw(parents[0])));
$('switch').onclick = switchSky;
$('reset').onclick = () =>
    enqueue(async () => {
        $('shape').value = 'ring';
        $('sweep').value = 240;
        $('seed').value = 17;
        $('nested').checked = false;
        number = 0;
        await stack.push(() => createPage(0), 'reset-dawn');
        log.length = 0;
        native.length = 0;
    });
await frame();
status();
function client(x, y) {
    const p = camera.worldToScreen(new cc.Vec3(x, y, 0)),
        r = canvas.getBoundingClientRect();
    return { x: r.left + (p.x * r.width) / canvas.width, y: r.bottom - (p.y * r.height) / canvas.height };
}
window.orbit = {
    client,
    switchSky,
    drain: () => sequence,
    state: () => ({
        sky: number,
        steps,
        hits: log.slice(),
        native: native.slice(),
        switching: stack.inTransition,
        blocked: stack.inputBlockedCount,
        width: canvas.width,
        height: canvas.height,
    }),
    async close() {
        await sequence;
        disposed = true;
        for (const ev of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup'])
            canvas.removeEventListener(ev, listen, true);
        clock.end();
        stack.dispose();
        parents.length = 0;
        return app.close();
    },
};
