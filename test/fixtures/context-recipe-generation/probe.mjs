import * as cc from '/build/cocosair.module.js';
import { MeshoptDecoder } from '/decoder/meshopt_decoder.mjs';
const canvas = document.querySelector('canvas');
const events = [],
    states = [];
for (const type of ['webglcontextlost', 'webglcontextrestored'])
    canvas.addEventListener(type, (e) => events.push({ type: e.type, trusted: e.isTrusted }));
const app = await cc.createAirApp({
    canvas,
    renderer: 'webgl2',
    contextLoss: {
        reload: () => {
            const previous = JSON.parse(sessionStorage.getItem('air-context-recipe-generation') || '{}');
            previous.reloadCalls = (previous.reloadCalls || 0) + 1;
            sessionStorage.setItem('air-context-recipe-generation', JSON.stringify(previous));
            location.reload();
        },
    },
});
const g = cc.gfx,
    dev = cc.director.root.device,
    gl = dev.gl;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('recover original meshopt recipe');
scene.globals.ambient.skyIllum = 8000;
const cameraNode = new cc.Node('view');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(13, 23, 33, 128);
camera.visibility = cc.Layers.Enum.DEFAULT;
const target = new cc.RenderTexture();
target.initialize({ width: 64, height: 64 });
camera.targetTexture = target;
const lightNode = new cc.Node('light');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(-20, -25, 0);
lightNode.addComponent(cc.DirectionalLight).illuminance = 48000;
const decoder = cc.createMeshoptDecoder(MeshoptDecoder);
const asset = await new cc.GLTFLoader({ meshoptDecoder: decoder }).loadAsync('/fixture/meshopt-required.glb');
const instance = asset.instantiate();
scene.addChild(instance.root);
instance.root.setPosition(0, -0.5, 0);
const positions = Array.from(asset.meshes[0].readAttribute(0, g.AttributeName.ATTR_POSITION));
const indices = Array.from(asset.meshes[0].readIndices(0));
const texels = new Uint8Array([220, 40, 30, 255, 30, 190, 70, 255, 50, 80, 220, 255, 235, 200, 30, 255]);
const image = new cc.ImageAsset({
    _data: texels,
    _compressed: false,
    width: 2,
    height: 2,
    format: g.Format.RGBA8,
    mipmapLevelDataSize: [],
});
const texture = new cc.Texture2D();
texture.setFilters(cc.Texture2D.Filter.NEAREST, cc.Texture2D.Filter.NEAREST);
texture.setMipFilter(cc.Texture2D.Filter.NONE);
texture.image = image;
const material = instance.root.getComponentInChildren(cc.MeshRenderer).getMaterialInstance(0);
material.recompileShaders({ USE_ALBEDO_MAP: true });
material.setProperty('mainTexture', texture);
material.setProperty('albedo', new cc.Vec4(1, 1, 1, 1));
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
app.session.own(() => target.destroy(), 'context-recipe-target');
app.session.own(() => asset.destroy(), 'context-recipe-gltf');
app.session.own(() => texture.destroy(), 'context-recipe-texture');
app.session.own(() => image.destroy(), 'context-recipe-image');
app.contextHealth.onChange((info) => {
    states.push(info.state);
    if (info.state === 'failed') {
        // Existing managed contract intentionally restarts the whole recipe, not a
        // fake in-place restoration of stale GPU handles.
        queueMicrotask(async () => {
            try {
                const cleanup = await app.close();
                sessionStorage.setItem(
                    'air-context-recipe-generation',
                    JSON.stringify({
                        states,
                        events,
                        cleanup,
                        reloadCalls: 0,
                        beforeTimeOrigin: performance.timeOrigin,
                    }),
                );
                if (!app.contextHealth.requestReload()) throw Error('reload was not admitted in failed state');
            } catch (e) {
                window.ktxError = e.stack || String(e);
            }
        });
    }
});
for (let i = 0; i < 4; i++) await clock.step(1 / 60);
const pixel = target.readPixels();
const ext = gl.getExtension('WEBGL_lose_context');
window.contextProbe = {
    ready: {
        pixels: Array.from(pixel),
        positions,
        indices,
        clear: Array.from(pixel.slice(0, 4)),
        health: app.contextHealth.snapshot(),
        timeOrigin: performance.timeOrigin,
        decoderAvailable: cc.isMeshoptAvailable(MeshoptDecoder),
        glError: gl.getError(),
        restoration: JSON.parse(sessionStorage.getItem('air-context-recipe-generation') || 'null'),
    },
    lose: () => ext.loseContext(),
    restore: () => ext.restoreContext(),
    snapshot: () => app.contextHealth.snapshot(),
    close: () => app.close(),
};
