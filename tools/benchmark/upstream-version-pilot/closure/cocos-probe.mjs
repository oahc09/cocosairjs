import * as cc from '/sdk/cocosair.module.js';
import { selection, width, height, rendererIdentity, imageReceipt, publish, fail } from './shared.mjs';
let app, clock, asset, instance, target, detach, receipt;
try {
    const input = selection();
    app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: 'webgl2', pixelRatioCap: 1 });
    const device = cc.director.root.device,
        gl = device.gl;
    if (!gl || device.gfxAPI !== cc.gfx.API.WEBGL2) throw Error('Actual WebGL2 is required');
    const scene = new cc.Scene('Independent G01 CocosAirJS normal glTF');
    // Scene activation initializes the pipeline from its public skybox setting.
    // Setting only pipelineSceneData before activation is overwritten by this default.
    scene.globals.skybox.useHDR = false;
    scene.globals.shadows.enabled = false;
    scene.globals.postSettings.toneMappingType = 1;
    const node = new cc.Node('camera');
    scene.addChild(node);
    node.setPosition(0, 0, 2);
    node.lookAt(cc.Vec3.ZERO);
    const camera = node.addComponent(cc.Camera);
    camera.projection = cc.Camera.ProjectionType.ORTHO;
    camera.orthoHeight = 1;
    camera.near = 0.1;
    camera.far = 4;
    camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new cc.Color(0, 0, 0, 255);
    camera.visibility = cc.Layers.Enum.DEFAULT;
    target = cc.createAirRenderTarget({
        width,
        height,
        colorFormat: 'rgba8',
        depthFormat: 'depth24-stencil8',
        samples: 1,
    });
    detach = target.attachCamera(camera);
    const controller = new AbortController();
    asset = await new cc.GLTFLoader({ signal: controller.signal }).loadAsync(input.url);
    instance = asset.instantiate();
    instance.root.walk((n) => (n.layer = cc.Layers.Enum.DEFAULT));
    scene.addChild(instance.root);
    app.run(scene);
    clock = cc.createStepClock({ stepTimeoutMs: 10000 });
    clock.begin();
    await clock.step(0);
    const first = target.readColor();
    await clock.step(0);
    const buffer = target.readColor();
    if (!(buffer instanceof Uint8Array)) throw Error('Expected genuine RGBA8 readback');
    const meshes = [];
    instance.root.walk((n) => {
        const renderer = n.getComponent(cc.MeshRenderer);
        if (renderer) meshes.push({ subModels: renderer.model?.subModels.length ?? 0, active: n.activeInHierarchy });
    });
    receipt = {
        engine: 'cocosair',
        case: input.id,
        settings: {
            width,
            height,
            dpr: 1,
            hdr: cc.director.root.pipeline.pipelineSceneData.isHDR,
            toneMapping: scene.globals.postSettings.toneMappingType,
            outputColorSpace: 'vendor gamma2',
        },
        meshes,
        renderedFrames: clock.stepped,
        stableFrames: first.every((v, i) => v === buffer[i]),
        ...rendererIdentity(gl),
        ...imageReceipt(buffer),
    };
} catch (error) {
    fail(error);
} finally {
    try {
        detach?.();
        clock?.end();
        instance?.dispose();
        asset?.destroy();
        target?.dispose();
        const closed = await app?.close();
        if (receipt) publish({ ...receipt, closed: !!closed, release: closed });
    } catch (error) {
        fail(error);
    }
    window.g01Done = true;
}
