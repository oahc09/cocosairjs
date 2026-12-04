import * as C from '/build/cocosair.module.js';

const dimensions = { width: 960, height: 640 };
const canvas = document.querySelector('canvas');
const app = await C.createAirApp({ canvas, pixelRatioCap: 1 });
const scene = new C.Scene('Burrow and Bolt optical controls');
const sourceLayer = 1 << 20,
    consumerLayer = 1 << 21;
const near = 0.1,
    far = 10,
    front = 1.5;
const target = C.createAirRenderTarget({
    ...dimensions,
    samples: 1,
    colorFormat: 'rgba8',
    depthFormat: 'depth24-stencil8',
    filter: 'linear',
    colorMipmaps: true,
});
function camera(name, layer, priority) {
    const node = new C.Node(name);
    scene.addChild(node);
    const cam = node.addComponent(C.Camera);
    cam.projection = C.Camera.ProjectionType.PERSPECTIVE;
    cam.fovAxis = 0; // VERTICAL
    cam.fov = 60;
    cam.near = near;
    cam.far = far;
    cam.visibility = layer;
    cam.priority = priority;
    cam.clearColor = new C.Color(16, 19, 29, 255);
    cam.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
    return cam;
}
const source = camera('Opaque depth and color capture', sourceLayer, 0);
camera('Glass result consumer', consumerLayer, 1);
const detach = target.attachCamera(source);
const side = dimensions.height / 2 / Math.tan(Math.PI / 6);
const meshes = [];
const materials = [];
function panel(name, layer, material, px, py, depth, width, height) {
    const n = new C.Node(name);
    n.layer = layer;
    scene.addChild(n);
    const renderer = n.addComponent(C.MeshRenderer);
    const positions = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
    renderer.mesh = C.utils.createMesh({ positions, indices: [0, 1, 2, 0, 2, 3] }, undefined, {
        calculateBounds: true,
    });
    renderer.material = material;
    meshes.push(renderer.mesh);
    function place(z) {
        n.setPosition((px * z) / side, (py * z) / side, -z);
        n.setScale((width * z) / side, (height * z) / side, 1);
    }
    place(depth);
    return { place, node: n };
}
function solid(r, g, b) {
    const m = new C.Material();
    m.initialize({ effectName: 'builtin-unlit', states: { rasterizerState: { cullMode: 0 } } });
    m.setProperty('mainColor', new C.Color(r, g, b, 255));
    materials.push(m);
    return m;
}
const dark = solid(26, 42, 56),
    bright = solid(223, 239, 246);
const groups = [-160, 160].map((center) =>
    Array.from({ length: 16 }, (_, i) =>
        panel('Receiver stripe', sourceLayer, i & 1 ? bright : dark, center - 45 + 6 * i, 0, 2, 6, 142),
    ),
);
panel('Foreground negative', sourceLayer, solid(30, 210, 133), 0, 160, 1.15, 70, 75);
const decoy = panel('Outside-silhouette marker', sourceLayer, solid(230, 12, 210), 88, 0, 4, 22, 142);
decoy.node.active = false;
const fx = Object.assign(new C.EffectAsset(), await (await fetch('./optics.effect.json')).json());
fx.onLoaded();
const optical = new C.Material();
optical.initialize({ effectAsset: fx });
materials.push(optical);
panel('Glass surface', consumerLayer, optical, 0, 0, front, dimensions.width * 1.01, dimensions.height * 1.01);
const unbindColor = target.bindColor(optical, 'sceneColor');
const unbindDepth = target.bindDepth(optical, 'sceneDepth');

app.run(scene);
const clock = C.createStepClock();
clock.begin();
window.observeOptics = async (arm, mode, incident = 30, marker = false) => {
    const depths = arm === 'swap' ? [3.5, 2] : arm === 'same' ? [2, 2] : [2, 3.5];
    groups.forEach((stripes, index) => stripes.forEach((p) => p.place(depths[index])));
    decoy.node.active = marker;
    optical.setProperty('dimensions', new C.Vec4(dimensions.width, dimensions.height, mode, 2.25));
    optical.setProperty('planes', new C.Vec4(near, far, front, incident));
    let png;
    C.director.once(C.Director.EVENT_AFTER_DRAW, () => {
        png = canvas.toDataURL();
    });
    await clock.step();
    return {
        png,
        canvas: [canvas.width, canvas.height],
        samples: target.info.samples,
        mipLevels: target.info.colorMipLevels,
        depthBound: !!target.depthTexture,
        webgl2: app.gfxAPI === C.gfx.API.WEBGL2 || C.director.root.device.gfxAPI === C.gfx.API.WEBGL2,
    };
};
window.closeOptics = async () => {
    clock.end();
    unbindColor();
    unbindDepth();
    detach();
    target.dispose();
    await app.releaseScene();
    for (const item of [...materials, ...meshes]) item.destroy();
    C.EffectAsset.remove(fx);
    fx.destroy();
    return target.info.disposed;
};
