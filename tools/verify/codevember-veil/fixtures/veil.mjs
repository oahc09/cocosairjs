import * as C from '/build/cocosair.module.js';

const app = await C.createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 2 });
C.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new C.Scene('Veil textile compositing witness');
const node = new C.Node('Orthographic witness camera');
scene.addChild(node);
node.setPosition(0, 0, 6);
const camera = node.addComponent(C.Camera);
camera.projection = C.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 2;
camera.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new C.Color(22, 18, 28, 255);

const owned = [];
const size = 64;
const mask = new C.Texture2D();
mask.reset({ width: size, height: size, mipmapLevel: 1 });
mask.setFilters(C.Texture2D.Filter.NEAREST, C.Texture2D.Filter.NEAREST);
function maskBytes(open) {
    const data = new Uint8Array(size * size * 4);
    for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
            const idx = 4 * (i + j * size);
            const u = (i + 0.5) / size;
            const v = (j + 0.5) / size;
            const aperture = ((u - 0.28) / 0.09) ** 2 + ((v - 0.5) / 0.16) ** 2 < 1;
            // The low-density oval models stretched fibers over the emission witness.
            data.set([255, 255, 255, open && aperture ? 42 : 255], idx);
        }
    }
    return data;
}
const openMask = maskBytes(true),
    closedMask = maskBytes(false);
mask.uploadData(openMask);
owned.push(mask);

function panel(name, x0, x1, y0, y1, z, rgba, { reverse = false, textured = false, alpha = false } = {}) {
    const n = new C.Node(name);
    scene.addChild(n);
    n.setPosition((x0 + x1) / 2, (y0 + y1) / 2, z);
    const w = (x1 - x0) / 2;
    const h = (y1 - y0) / 2;
    const renderer = n.addComponent(C.MeshRenderer);
    const mesh = C.utils.createMesh(
        {
            positions: [-w, -h, 0, w, -h, 0, -w, h, 0, w, h, 0],
            uvs: [0, 0, 1, 0, 0, 1, 1, 1],
            indices: reverse ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2],
        },
        undefined,
        { calculateBounds: true },
    );
    const material = new C.Material();
    material.initialize({
        effectName: 'builtin-unlit',
        technique: alpha ? 3 : 0,
        defines: { USE_TEXTURE: textured },
    });
    material.setProperty('mainColor', new C.Color(...rgba));
    if (textured) material.setProperty('mainTexture', mask);
    renderer.mesh = mesh;
    renderer.setMaterial(material, 0);
    owned.push(mesh, material);
    return { n, renderer };
}

panel('Backdrop', -4, 4, -2, 2, -2, [42, 34, 53, 255]);
panel('Emission behind veil', -0.42, 0.53, -0.24, 0.24, -1, [130, 252, 176, 255]);
panel('Solid bridge in front of veil', -0.37, 0.37, -1, -0.57, 1, [169, 121, 69, 255]);
const far = panel('Rear-facing fold', -2.2, 0.7, -1.32, 1.32, -0.25, [38, 124, 234, 128], {
    reverse: true,
    alpha: true,
});
const near = panel('Front-facing fold', -0.7, 2.2, -1.32, 1.32, 0.25, [236, 81, 93, 128], {
    textured: true,
    alpha: true,
});

app.run(scene);
const clock = C.createStepClock({ frameRate: 60 });
clock.begin();
const modes = new Set(['baseline', 'bare', 'front', 'rear', 'wrong-cull', 'wrong-order', 'closed-mask', 'wrong-depth']);
let released = false;
const frames = [];
async function frame(mode) {
    if (released || !modes.has(mode)) throw Error('invalid witness mode');
    far.n.active = mode !== 'bare' && mode !== 'front';
    near.n.active = mode !== 'bare' && mode !== 'rear';
    for (const item of [far, near]) {
        if (!item.n.active) continue;
        item.renderer.getMaterialInstance(0).overridePipelineStates({
            rasterizerState: { cullMode: mode === 'wrong-cull' ? C.gfx.CullMode.BACK : C.gfx.CullMode.NONE },
            depthStencilState: { depthTest: mode !== 'wrong-depth', depthWrite: false },
        });
        item.renderer.model.priority = item === far && mode === 'wrong-order' ? 1 : 0;
    }
    mask.uploadData(mode === 'closed-mask' ? closedMask : openMask);
    await clock.step(0);
    frames.push(mode);
}
async function dispose() {
    if (released) return;
    released = true;
    clock.end();
    try {
        await app.releaseScene();
    } finally {
        owned.forEach((item) => item.destroy());
        await app.close();
    }
}
window.veilWitness = {
    frame,
    dispose,
    inspect: () => ({
        released,
        frames: [...frames],
        webgl2: !!document.querySelector('canvas').getContext('webgl2'),
        owned: owned.length,
        validOwned: owned.filter((item) => C.isValid(item, true)).length,
    }),
};
await frame('baseline');
document.body.dataset.ready = 'true';
