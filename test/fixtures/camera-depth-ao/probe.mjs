import * as cc from '/build/cocosair.module.js';
const data = await (await fetch('/vendor/custom-effects.json')).json();
cc.settings.overrideSettings('rendering', 'customPipeline', true);
cc.settings.overrideSettings('rendering', 'effectSettingsPath', '/vendor/custom-layout.bin');
cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const d of data) Object.assign(new cc.EffectAsset(), d).onLoaded();
};
cc.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgl2', pixelRatioCap: 1 });
} finally {
    cc.game.onPreProjectInitDelegate.remove(register);
}
if (!cc.director.root.usesCustomPipeline) throw Error('Native Custom pipeline did not initialize');
const builder = cc.rendering.getCustomPipeline('Custom'),
    g = cc.gfx,
    scene = new cc.Scene('EX05 independent camera depth and AO');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const width = 96,
    height = 96,
    layerA = cc.Layers.Enum.DEFAULT,
    layerB = 1 << 5,
    layerUI = cc.Layers.Enum.UI_2D;
function camera(name, layer, priority, renderTarget = true) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(0, 0, 5);
    n.lookAt(cc.Vec3.ZERO);
    const c = n.addComponent(cc.Camera);
    c.projection = cc.Camera.ProjectionType.PERSPECTIVE;
    c.fov = 45;
    c.near = 0.1;
    c.far = 30;
    c.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    c.clearColor = new cc.Color(10, 20, 30, 255);
    c.visibility = layer;
    c.priority = priority;
    let rt;
    if (renderTarget) {
        rt = new cc.RenderTexture();
        rt.initialize({ width, height });
        c.targetTexture = rt;
        c.usePostProcess = true;
        const p = n.addComponent(cc.postProcess.PostProcess);
        p.global = false;
        c.postProcess = p;
    }
    return { node: n, cc: c, rt };
}
const a = camera('AO A', layerA, 0),
    b = camera('depth B', layerB, 1),
    ui = camera('UI only', layerUI, 2, false);
const ao = a.node.addComponent(cc.postProcess.HBAO);
ao.enabled = true;
ao.needBlur = true;
const uiRoot = new cc.Node('UI root');
uiRoot.layer = layerUI;
scene.addChild(uiRoot);
uiRoot.addComponent(cc.RenderRoot2D);
const label = new cc.Node('UI swatch');
label.layer = layerUI;
uiRoot.addChild(label);
const graphic = label.addComponent(cc.Graphics);
graphic.fillColor = new cc.Color(255, 0, 255, 255);
graphic.fillRect(-0.3, -0.3, 0.6, 0.6);
ui.cc.projection = cc.Camera.ProjectionType.ORTHO;
ui.cc.orthoHeight = 1;
const mesh = cc.utils.createMesh(cc.primitives.box());
function box(name, layer, x, y, z, sx, sy, sz, color) {
    const n = new cc.Node(name);
    n.layer = layer;
    scene.addChild(n);
    n.setPosition(x, y, z);
    n.setScale(sx, sy, sz);
    const r = n.addComponent(cc.MeshRenderer);
    r.mesh = mesh;
    const m = new cc.Material();
    m.initialize({ effectName: 'builtin-unlit' });
    m.setProperty('mainColor', new cc.Color(...color));
    r.setMaterial(m, 0);
    return n;
}
box('A near red', layerA, 0, 0, 1, 1.8, 1.8, 0.1, [240, 32, 32, 255]);
box('A adjacent geometry', layerA, 0.8, -0.3, 0.4, 1, 1.3, 0.3, [140, 32, 32, 255]);
const green = box('B far green', layerB, 0, 0, -2, 1.8, 1.8, 0.1, [32, 240, 32, 255]);
let capture = [],
    current = null;
const orig = builder.renderCamera;
builder.renderCamera = function (cam, ppl) {
    const who = cam === a.cc.camera ? 'A' : cam === b.cc.camera ? 'B' : cam === ui.cc.camera ? 'UI' : 'other';
    const add = ppl.addRenderPass,
        own = Object.hasOwn(ppl, 'addRenderPass'),
        undo = [];
    function wrap(o, k, fn) {
        const had = Object.hasOwn(o, k),
            old = o[k];
        undo.push(() => {
            if (had) o[k] = old;
            else delete o[k];
        });
        o[k] = fn(old);
    }
    ppl.addRenderPass = function (w, h, layout, ...args) {
        const job = add.call(this, w, h, layout, ...args),
            rec = { who, layout, w, h, depth: [], colors: [], inputs: {} };
        capture.push(rec);
        wrap(
            job,
            'addDepthStencil',
            (old) =>
                function (resource, load, store, depth, stencil, clear) {
                    rec.depth.push({ resource, load, store, depth, stencil, clear });
                    return old.apply(this, arguments);
                },
        );
        wrap(
            job,
            'addRenderTarget',
            (old) =>
                function (resource, ...params) {
                    rec.colors.push(resource);
                    return old.call(this, resource, ...params);
                },
        );
        wrap(
            job,
            'addTexture',
            (old) =>
                function (resource, binding, ...params) {
                    rec.inputs[binding] = resource;
                    return old.call(this, resource, binding, ...params);
                },
        );
        undo.push(() => {
            rec.name = job.name;
        });
        return job;
    };
    try {
        return orig.call(this, cam, ppl);
    } finally {
        while (undo.length) undo.pop()();
        if (own) ppl.addRenderPass = add;
        else delete ppl.addRenderPass;
    }
};
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
function colors(rt) {
    const pix = rt.readPixels(),
        out = {
            red: 0,
            green: 0,
            bright: 0,
            center: Array.from(
                pix.slice((width * (height / 2) + width / 2) * 4, (width * (height / 2) + width / 2) * 4 + 4),
            ),
        };
    for (let i = 0; i < pix.length; i += 4) {
        out.red += pix[i] > 80 && pix[i] > pix[i + 1] * 2;
        out.green += pix[i + 1] > 80 && pix[i + 1] > pix[i] * 2;
        out.bright += pix[i] + pix[i + 1] + pix[i + 2] > 150;
    }
    return out;
}
async function frame() {
    capture = [];
    await clock.step(1 / 60);
    const graph = capture.slice(),
        A = colors(a.rt),
        B = colors(b.rt),
        error = cc.director.root.device.gl.getError();
    const forward = (who) => graph.find((x) => x.who === who && x.name?.startsWith('ForwardPass_'));
    const aoPasses = (who) =>
        graph.filter((x) => x.who === who && (x.name?.startsWith('CameraHBAO') || x.layout === 'hbao-pass'));
    return {
        graph,
        A,
        B,
        error,
        depthA: forward('A')?.depth[0],
        depthB: forward('B')?.depth[0],
        aoCounts: ['A', 'B', 'UI'].map((x) => aoPasses(x).length),
        aoDepth: aoPasses('A')
            .filter((x) => x.inputs.DepthTex)
            .map((x) => x.inputs.DepthTex),
    };
}
const rows = [];
try {
    // Initialize each camera's own depth before deliberately preserving it on B.
    const first = await frame();
    rows.push({
        name: 'both clear; AO only A',
        ...first,
        status:
            first.depthA &&
            first.depthB &&
            first.depthA.resource !== first.depthB.resource &&
            first.A.red > 100 &&
            first.B.green > 100 &&
            first.aoCounts.join(',') === '4,0,0' &&
            first.aoDepth.every((n) => n === first.depthA.resource) &&
            !first.error
                ? 'PASS'
                : 'FAIL',
    });
    b.cc.clearFlags = cc.Camera.ClearFlag.DONT_CLEAR;
    green.setPosition(0, 0, -1.5);
    const next = await frame();
    rows.push({
        name: 'A clears, B preserves independent depth in another render window',
        ...next,
        status:
            next.depthA &&
            next.depthB &&
            next.depthA.resource !== next.depthB.resource &&
            next.B.green > 100 &&
            next.aoCounts.join(',') === '4,0,0' &&
            !next.error
                ? 'PASS'
                : 'FAIL',
    });
    a.cc.priority = 1;
    b.cc.priority = 0;
    green.setPosition(0, 0, -1);
    const reverse = await frame();
    rows.push({
        name: 'reverse camera order; AO and depth ownership unchanged',
        ...reverse,
        status:
            reverse.depthA &&
            reverse.depthB &&
            reverse.depthA.resource !== reverse.depthB.resource &&
            reverse.B.green > 100 &&
            reverse.aoCounts.join(',') === '4,0,0' &&
            !reverse.error
                ? 'PASS'
                : 'FAIL',
    });
    // Explicit named stock forward route should not silently become default.
    a.cc.camera.pipeline = 'forward';
    const named = await frame();
    rows.push({
        name: 'explicit existing forward pipeline name preserves AO',
        ...named,
        status: named.aoCounts.join(',') === '4,0,0' && !named.error ? 'PASS' : 'FAIL',
    });
    window.cameraReceipt = { rows };
} catch (e) {
    window.cameraError = e.stack || String(e);
    window.cameraReceipt = { rows, failed: true };
} finally {
    builder.renderCamera = orig;
    clock.end();
    a.rt.destroy();
    b.rt.destroy();
    mesh.destroy();
    await app.close();
}
