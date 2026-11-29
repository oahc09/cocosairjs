import * as m from '/build/cocosair.module.js';

const vendor = '/vendor/builtin-source/generated/';
async function get(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Missing fixture asset: ' + path);
    return response;
}
const manifest = await (await get('/room/scene.json')).json();
const effects = await (await get(vendor + 'custom-effects.json')).json();
m.settings.overrideSettings('rendering', 'customPipeline', true);
m.settings.overrideSettings('rendering', 'effectSettingsPath', vendor + 'custom-layout.bin');
m.macro.CUSTOM_PIPELINE_NAME = 'Custom';
const register = () => {
    for (const effect of effects) Object.assign(new m.EffectAsset(), effect).onLoaded();
};
m.game.onPreProjectInitDelegate.add(register);
let app;
try {
    app = await m.createAirApp({ canvas: '#GameCanvas', renderer: 'webgl2', pixelRatioCap: 1 });
} finally {
    m.game.onPreProjectInitDelegate.remove(register);
}
if (!m.director.root.usesCustomPipeline) throw new Error('Native Custom pipeline unavailable');
const gl = document.querySelector('canvas').getContext('webgl2');
if (!gl) throw new Error('WebGL2 required');
const scene = new m.Scene('E12 Cornell room v1');
scene.globals.skybox.useHDR = false;
scene.globals.ambient.skyIllum = 0;
scene.globals.ambient.skyLightingColor = new m.Color(0, 0, 0);
scene.globals.ambient.groundLightingColor = new m.Color(0, 0, 0);
scene.globals.bakedWithStationaryMainLight = true;
scene.globals.bakedWithHighpLightmap = false;
const view = new m.Node('Fixture camera');
scene.addChild(view);
view.setPosition(...manifest.camera.eye);
const camera = view.addComponent(m.Camera);
camera.fov = (360 * Math.atan(manifest.camera.halfFovTan)) / Math.PI;
camera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new m.Color(0, 0, 0);
const target = new m.RenderTexture();
const { width, height } = manifest.camera;
target.reset({ width, height });
camera.targetTexture = target;

function surface({ id, min, max, normal, uAxis, vAxis }) {
    const node = new m.Node(id);
    scene.addChild(node);
    const points = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
    ].map(([u, v]) => {
        const p = min.slice();
        if (u) p[uAxis] = max[uAxis];
        if (v) p[vAxis] = max[vAxis];
        return p;
    });
    const a = new m.Vec3(...points[0]),
        b = new m.Vec3(...points[1]),
        d = new m.Vec3(...points[3]);
    const u = m.Vec3.subtract(new m.Vec3(), b, a),
        v = m.Vec3.subtract(new m.Vec3(), d, a);
    const ccw = m.Vec3.dot(m.Vec3.cross(new m.Vec3(), u, v), new m.Vec3(...normal)) > 0;
    const component = node.addComponent(m.MeshRenderer);
    component.mesh = m.utils.createMesh({
        positions: points.flat(),
        normals: Array(4).fill(normal).flat(),
        uvs: Array(4).fill([0, 0]).flat(),
        indices: ccw ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2],
        customAttributes: [
            {
                attr: new m.gfx.Attribute(m.gfx.AttributeName.ATTR_TEX_COORD1, m.gfx.Format.RG32F),
                values: [0, 0, 1, 0, 1, 1, 0, 1],
            },
        ],
    });
    return component;
}
function makeMaterial(effectName, mainColor) {
    const mat = new m.Material();
    mat.initialize({ effectName });
    mat.setProperty('mainColor', mainColor);
    return mat;
}
async function map(id, term) {
    const response = await get('/room/' + id + '-' + term + '.rgba');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== manifest.size ** 2 * 4) throw new Error('Bad lightmap extent');
    const tex = new m.Texture2D();
    tex.reset({ width: manifest.size, height: manifest.size, format: m.Texture2D.PixelFormat.RGBA8888 });
    tex.uploadData(bytes);
    return tex;
}
const surfaces = await Promise.all(
    manifest.faces.map(async (face, i) => {
        const comp = surface(face);
        const material = makeMaterial('builtin-standard', new m.Vec4(...face.albedo.map(Math.sqrt), 1));
        material.setProperty('roughness', 1);
        material.setProperty('metallic', 0);
        const idMaterial = makeMaterial('builtin-unlit', new m.Color((i + 1) * 14, 0, 0, 255));
        comp.setMaterial(material, 0);
        const [direct, indirect, full] = await Promise.all(
            ['direct', 'indirect', 'full'].map((term) => map(face.id, term)),
        );
        return { comp, material, idMaterial, direct, indirect, full };
    }),
);
const emitter = surface({ ...manifest.emitter, id: 'emitter', uAxis: 0, vAxis: 2 });
const emit = makeMaterial('builtin-unlit', new m.Color(255, 255, 255));
const emitID = makeMaterial('builtin-unlit', new m.Color(238, 0, 0));
emitter.setMaterial(emit, 0);

const clock = m.createStepClock({ stepTimeoutMs: 5000 });
app.run(scene);
clock.begin();
window.__probe = async () => {
    const images = {};
    try {
        for (const term of ['off', 'direct', 'indirect', 'full', 'ids']) {
            for (const f of surfaces) {
                f.comp.setMaterial(term === 'ids' ? f.idMaterial : f.material, 0);
                f.comp._updateLightmap(f[term] ?? null, 0, 0, 1, manifest.linearScale);
            }
            emitter.setMaterial(term === 'ids' ? emitID : emit, 0);
            await clock.step();
            const pixels = target.readPixels();
            if (pixels?.length !== width * height * 4) throw new Error('Invalid readback');
            // Small fixed fixture, copy to bounded base64 chunks rather than spreading the entire framebuffer.
            const chunks = [];
            for (let i = 0; i < pixels.length; i += 8192)
                chunks.push(String.fromCharCode(...pixels.subarray(i, i + 8192)));
            images[term] = btoa(chunks.join(''));
        }
        if (m.director.root.pipeline.getMacroBool('CC_USE_HDR')) throw new Error('Expected non-HDR output transfer');
        const error = gl.getError();
        if (error) throw new Error('GL error ' + error);
        return images;
    } finally {
        for (const f of surfaces) {
            f.comp._updateLightmap(null, 0, 0, 1, 1);
            for (const term of ['direct', 'indirect', 'full']) f[term].destroy();
        }
        camera.targetTexture = null;
        target.destroy();
        clock.end();
    }
};
