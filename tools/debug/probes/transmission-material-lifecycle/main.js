import * as cc from 'cocosair';

// Run on a freshly built SDK. Main and capture cameras both render genuine native WebGL2 targets.
const result = { checks: {}, observations: {}, done: false };
window.transmissionLifecycle = result;
async function run() {
    const app = await cc.createAirApp({ canvas: '#GameCanvas' });
    const scene = new cc.Scene('glass ownership lifecycle');
    const cameraNode = new cc.Node('main');
    scene.addChild(cameraNode);
    cameraNode.setPosition(0, 0, 5);
    cameraNode.lookAt(cc.Vec3.ZERO);
    const camera = cameraNode.addComponent(cc.Camera);
    camera.fov = 40;
    camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new cc.Color(0, 0, 0, 255);
    const target = cc.createAirRenderTarget({ width: 96, height: 96, colorFormat: 'rgba8', samples: 1 });
    target.attachCamera(camera);
    app.run(scene);
    const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
    clock.begin();
    const frames = async () => {
        for (let i = 0; i < 4; ++i) await clock.step(1 / 60);
    };
    const holder = new cc.Node('capture');
    scene.addChild(holder);
    const capture = holder.addComponent(cc.AirTransmissionCapture);
    capture.mainCamera = camera;
    const load = () => new cc.GLTFLoader().loadAsync('/examples/material-inspection-showroom/assets/crystal.gltf');
    const assetA = await load();
    const glassA = assetA.materials[0];
    // A distinct, valid transmission template causes the native renderer to replace its slot instance.
    const glassB = new cc.Material();
    glassB.copy(glassA);
    const opaque = new cc.Material();
    opaque.initialize({ effectName: 'builtin-unlit' });
    opaque.setProperty('mainColor', new cc.Color(30, 252, 54, 255));
    const mesh = cc.utils.createMesh(cc.primitives.quad());
    function object(name, z, scale, mat) {
        const n = new cc.Node(name);
        scene.addChild(n);
        n.setPosition(0, 0, z);
        n.setScale(scale, scale, 1);
        const r = n.addComponent(cc.MeshRenderer);
        r.mesh = mesh;
        r.setSharedMaterial(mat, 0);
        return r;
    }
    const front = object('constant foreground glass', 0, 2.0, glassA);
    const marker = object('rear marker', -0.8, 2.8, opaque);
    const initialLayer = marker.node.layer;
    const transmissionBit = 1 << 26;
    const vec = (v) => (v ? [v.x, v.y, v.z, v.w] : null);
    const texture = (color) => {
        const value = new cc.Texture2D();
        value.reset({ width: 1, height: 1, format: cc.Texture2D.PixelFormat.RGBA8888 });
        value.uploadData(new Uint8Array(color));
        return value;
    };
    const a = { tex: texture([160, 25, 30, 255]), info: new cc.Vec4(7, 11, 1 / 7, 1 / 11) };
    const b = { tex: texture([20, 55, 195, 255]), info: new cc.Vec4(13, 17, 1 / 13, 1 / 17) };
    const original = (m, value) => {
        m.setProperty('cc_sceneColorTex', value.tex);
        m.setProperty('airSceneColorInfo', value.info);
    };
    const isRestored = (m, value) =>
        m.getProperty('cc_sceneColorTex') === value.tex &&
        JSON.stringify(vec(m.getProperty('airSceneColorInfo'))) === JSON.stringify(vec(value.info));
    const bound = (m) =>
        m.getProperty('cc_sceneColorTex') === capture.sampledSceneColor &&
        m.getProperty('airSceneColorInfo')?.x === capture.sceneColor.width;
    // The 8x8 block is entirely covered by the foreground quad. Centering is known by scene construction.
    function roi(bytes, width, height) {
        const v = [0, 0, 0];
        for (let y = -4; y < 4; ++y)
            for (let x = -4; x < 4; ++x) {
                const j = ((Math.floor(height / 2) + y) * width + Math.floor(width / 2) + x) * 4;
                for (let c = 0; c < 3; ++c) v[c] += bytes[j + c] / 64;
            }
        return v;
    }
    const sample = (name) => {
        const rt = capture.sceneColor;
        const offPixels = rt.readPixels();
        const mainPixels = target.readColor();
        window.onTransmissionReadback?.(name, offPixels, mainPixels, rt.width, rt.height);
        const value = {
            off: roi(offPixels, rt.width, rt.height),
            main: roi(mainPixels, 96, 96),
            markerLayer: marker.node.layer,
            frontLayer: front.node.layer,
            frontBound: bound(front.getMaterialInstance(0)),
        };
        result.observations[name] = value;
        return value;
    };
    const green = (v) => v[1] > 70 && v[1] > v[0] + 30 && v[1] > v[2] + 30;
    const matches = (p, q) => p.every((v, i) => Math.abs(v - q[i]) <= 2);
    const c = result.checks;
    await frames();
    const boot = sample('opaqueFromBoot');
    c.opaqueFromBoot = green(boot.off) && green(boot.main) && boot.markerLayer === initialLayer && boot.frontBound;
    marker.setSharedMaterial(glassA, 0);
    original(marker.getMaterialInstance(0), a);
    await frames();
    const both = sample('twoGlass');
    c.glassExcluded =
        !green(both.off) &&
        !green(both.main) &&
        !!(both.frontLayer & transmissionBit) &&
        !!(both.markerLayer & transmissionBit);
    marker.setSharedMaterial(opaque, 0);
    await frames();
    const switched = sample('switchedOpaque');
    c.opaqueRecoversLayer = switched.markerLayer === initialLayer && !!(switched.frontLayer & transmissionBit);
    c.opaqueReturnsToSceneColor = matches(switched.off, boot.off) && green(switched.off);
    c.foregroundRefractsMarkerAgain = switched.frontBound && matches(switched.main, boot.main) && green(switched.main);
    capture.enabled = false;
    await frames();
    capture.enabled = true;
    await frames();
    const reset = sample('disableReenable');
    c.reenableControl =
        matches(reset.off, boot.off) && matches(reset.main, boot.main) && reset.markerLayer === initialLayer;
    marker.setSharedMaterial(glassA, 0);
    const ma = marker.getMaterialInstance(0);
    original(ma, a);
    await frames();
    c.noSwapBound = bound(ma);
    capture.enabled = false;
    c.noSwapRestoresA = isRestored(ma, a);
    capture.enabled = true;
    await frames();
    marker.setSharedMaterial(glassB, 0);
    const mb = marker.getMaterialInstance(0);
    original(mb, b);
    await frames();
    c.swapBindsNewB = mb !== ma && bound(mb);
    capture.enabled = false;
    c.swapRestoresB = isRestored(mb, b);
    result.observations.afterBDisable = {
        sameInstance: mb === ma,
        textureB: mb.getProperty('cc_sceneColorTex') === b.tex,
        staleCapture: mb.getProperty('cc_sceneColorTex') === capture.sampledSceneColor,
        info: vec(mb.getProperty('airSceneColorInfo')),
        expected: vec(b.info),
    };
    const gl = app.canvas.getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    result.renderer = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    c.glClean = gl.getError() === gl.NO_ERROR;
    result.ok = Object.keys(c).length === 11 && Object.values(c).every(Boolean);
    clock.end();
}
run()
    .catch((e) => {
        result.ok = false;
        result.error = String(e.stack || e);
    })
    .finally(() => {
        result.done = true;
    });
