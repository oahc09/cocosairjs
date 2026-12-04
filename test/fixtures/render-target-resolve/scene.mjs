import * as C from '/build/cocosair.module.js';

const canvas = document.querySelector('canvas');
const app = await C.createAirApp({ canvas, width: 600, height: 400, pixelRatioCap: 1 });
const scene = new C.Scene('Prism Observatory');
const SOURCE = 1 << 20;
const DISPLAY = 1 << 21;
const AUX = 1 << 22;
const params = new URLSearchParams(location.search);
const verify = params.has('verify');
const requestedSamples = Number(params.get('samples') ?? 4);
const target = C.createAirRenderTarget({ width: 192, height: 128, samples: requestedSamples, depthFormat: 'none' });
const auxiliary = C.createAirRenderTarget({
    width: params.has('full') ? 320 : 160,
    height: params.has('full') ? 192 : 96,
    depthFormat: 'none',
});

function camera(name, mask, priority, color) {
    const node = new C.Node(name);
    scene.addChild(node);
    node.setPosition(0, 0, 5);
    const c = node.addComponent(C.Camera);
    c.projection = C.Camera.ProjectionType.ORTHO;
    c.orthoHeight = 2;
    c.visibility = mask;
    c.priority = priority;
    c.clearColor = new C.Color(...color, 255);
    c.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
    return c;
}

const source = camera('Prism capture', SOURCE, 0, [12, 26, 82]);
const aux = camera('Instrument inset', AUX, 1, [20, 50, 80]);
const display = camera('Observatory', DISPLAY, 2, [9, 14, 26]);
aux.rect = params.has('full') ? new C.Rect(0, 0, 1, 1) : new C.Rect(0, 0, 0.5, 0.5);
// Manual capture/resolve is intentional. The source is rendered before an
// auxiliary camera, but both receive their final sampling bindings at display time.
source.targetTexture = target.renderTexture;
const detachAux = auxiliary.attachCamera(aux);

function tile(name, layer, color, x, y, z, w, h, angle = 0, texture = false) {
    const node = new C.Node(name);
    node.layer = layer;
    scene.addChild(node);
    node.setPosition(x, y, z);
    node.setRotationFromEuler(90, 0, angle);
    const renderer = node.addComponent(C.MeshRenderer);
    renderer.mesh = C.utils.createMesh(C.primitives.plane({ width: w, length: h }));
    const mat = new C.Material();
    mat.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: texture } });
    mat.setProperty('mainColor', new C.Color(...color, 255));
    renderer.material = mat;
    return { node, mat, mesh: renderer.mesh };
}

const panels = [
    tile('Amber beacon', SOURCE, [235, 80, 31], -1.45, -0.95, 0, 0.9, 0.9),
    tile('Teal beacon', SOURCE, [36, 224, 186], 1.45, 0.95, 0, 0.9, 0.9),
];
for (let i = 0; i < 9; i += 1) {
    tile('Prism petal ' + i, SOURCE, [65 + i * 15, 100 + i * 10, 238], 0, 0, 0.01 * i, 0.18, 2.1, i * 20);
}
const monitor = tile('Prism monitor', DISPLAY, [255, 255, 255], 0, 0, 0, 4.8, 3.2, 0, true);
let monitorScaleX = 1;
function fitMonitor() {
    monitorScaleX = Math.min(1, (4 * canvas.width) / (5.2 * canvas.height));
    monitor.node.setScale(monitorScaleX, 1, 1);
}
const detachColor = target.bindColor(monitor.mat, 'mainTexture');

const gl = C.director.root.device.gl;
const events = C.director.root.pipelineEvent;
const cameraEnd = 'render-camera-end';
let lastState;
function resolveAfterInset(native) {
    if (native !== aux.camera) return;
    const snapshot = () => ({
        scissor: Array.from(gl.getParameter(gl.SCISSOR_BOX)),
        enabled: gl.isEnabled(gl.SCISSOR_TEST),
        draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
        read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    });
    if (!verify) {
        target.resolve();
        return;
    }
    const before = snapshot();
    target.resolve();
    const after = snapshot();
    lastState = {
        scissor: before.scissor,
        scissorEnabled: before.enabled,
        scissorPreserved: before.enabled === after.enabled && String(before.scissor) === String(after.scissor),
        framebufferPreserved: before.draw === after.draw && before.read === after.read,
    };
}
events.on(cameraEnd, resolveAfterInset);

let mode = 0;
function toggle() {
    mode ^= 1;
    target.resize(mode ? 240 : 192, mode ? 160 : 128);
    source.targetTexture = target.renderTexture;
    source.clearColor = new C.Color(...(mode ? [29, 54, 112] : [12, 26, 82]), 255);
    panels[0].mat.setProperty('mainColor', new C.Color(...(mode ? [245, 207, 55] : [235, 80, 31]), 255));
    panels[1].mat.setProperty('mainColor', new C.Color(...(mode ? [196, 61, 229] : [36, 224, 186]), 255));
    document.querySelector('output').textContent = target.info.width + ' × ' + target.info.height;
}
document.querySelector('button').addEventListener('click', toggle);
app.run(scene);
fitMonitor();
window.addEventListener('resize', fitMonitor);
const clock = C.createStepClock();
if (verify) {
    clock.begin();
    window.observePrism = async () => {
        let png;
        C.director.once(C.Director.EVENT_AFTER_DRAW, () => {
            png = canvas.toDataURL();
        });
        await clock.step();
        const project = (x, y) => {
            const p = display.worldToScreen(new C.Vec3(x * monitorScaleX, y, 0));
            return [p.x / canvas.width, 1 - p.y / canvas.height];
        };
        return {
            png,
            points: [project(-1.16, -0.76), project(1.16, 0.76)],
            mode,
            width: target.info.width,
            height: target.info.height,
            samples: target.info.samples,
            ...lastState,
        };
    };
    window.closePrism = async () => {
        events.off(cameraEnd, resolveAfterInset);
        window.removeEventListener('resize', fitMonitor);
        source.targetTexture = null;
        detachAux();
        detachColor();
        target.dispose();
        auxiliary.dispose();
        await app.releaseScene();
        return target.info.disposed && auxiliary.info.disposed;
    };
}
