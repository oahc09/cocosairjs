import * as m from '/build/cocosair.module.js';

const vendor = '/vendor/builtin-source/generated/';
async function get(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Missing fixture asset: ' + path);
    return response;
}
const manifest = await (await get('/room/scene.json')).json();
const product = manifest.schema === 'e12-cornell-product-v1';
const exposure = manifest.exposure ?? 1;
const params = new URL(location.href).searchParams;
const wantPreview = params.has('preview');
const reconstruction = params.get('footprint');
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

function surface({ id, min, max, normal, uAxis, vAxis, pivot, yawCos, yawSin }) {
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
        if (!pivot) return p;
        const dx = p[0] - pivot[0],
            dz = p[2] - pivot[2];
        return [pivot[0] + yawCos * dx + yawSin * dz, p[1], pivot[2] - yawSin * dx + yawCos * dz];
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
async function map(id, term, size) {
    const response = await get('/room/' + id + '-' + term + '.rgba');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== size ** 2 * 4) throw new Error('Bad lightmap extent');
    const tex = new m.Texture2D();
    tex.reset({ width: size, height: size, format: m.Texture2D.PixelFormat.RGBA8888 });
    tex.uploadData(
        prepareContact && (id === 'floor' || id === 'left')
            ? prepareContact(bytes, size, id === 'floor' ? floorPenumbra : undefined)
            : bytes,
    );
    return tex;
}
const displayEffects = new Map();
let prepareContact, floorPenumbra;
if (reconstruction === 'floor' || reconstruction === 'display') {
    const { createE12LightmapEffect, prepareE12ContactMap, lowBoxPenumbra } =
        await import('/lightmap-reconstruction.mjs');
    const floor = createE12LightmapEffect(m, reconstruction === 'display' ? 'contact-display' : 'floor');
    displayEffects.set('floor', floor);
    if (reconstruction === 'display') {
        const diffuse = createE12LightmapEffect(m, 'diffuse-display');
        for (const id of ['back', 'short-front', 'tall-top', 'short-top']) displayEffects.set(id, diffuse);
        displayEffects.set('tall-front', createE12LightmapEffect(m, 'tall-display'));
        displayEffects.set('ceiling', createE12LightmapEffect(m, 'ceiling-display', manifest));
        displayEffects.set('short-left', createE12LightmapEffect(m, 'short-side-display'));
        const floorFace = manifest.faces.find((face) => face.id === 'floor');
        const lowTop = manifest.faces.find((face) => face.id === 'short-top');
        if (floorFace && lowTop) {
            floorPenumbra = lowBoxPenumbra(floorFace, lowTop, floorFace.chartSize ?? manifest.size);
        }
        prepareContact = prepareE12ContactMap;
    }
    app.session.own(() => {
        for (const effect of new Set(displayEffects.values())) effect.destroy();
    }, 'e12-lightmap-effects');
}

const surfaces = await Promise.all(
    manifest.faces.map(async (face, i) => {
        const comp = surface(face);
        const effect = displayEffects.get(face.id);
        const material = makeMaterial(effect?.name ?? 'builtin-standard', new m.Vec4(...face.albedo.map(Math.sqrt), 1));
        material.setProperty('roughness', 1);
        material.setProperty('metallic', 0);
        const idMaterial = makeMaterial('builtin-unlit', new m.Color((i + 1) * 14, 0, 0, 255));
        comp.setMaterial(material, 0);
        const [direct, indirect, full] = await Promise.all(
            ['direct', 'indirect', 'full'].map((term) => map(face.id, term, face.chartSize ?? manifest.size)),
        );
        return { comp, material, idMaterial, direct, indirect, full };
    }),
);
const emitter = surface({ ...manifest.emitter, id: 'emitter', uAxis: 0, vAxis: 2 });
const emit = makeMaterial('builtin-unlit', new m.Color(255, 255, 255));
const emitID = makeMaterial('builtin-unlit', new m.Color(238, 0, 0));
emitter.setMaterial(emit, 0);

const surround = product
    ? surface({
          id: 'Warm gallery surround',
          min: [-4, -2, -2.05],
          max: [4, 4, -2.05],
          normal: [0, 0, 1],
          uAxis: 0,
          vAxis: 1,
      })
    : null;
if (surround) surround.setMaterial(makeMaterial('builtin-unlit', new m.Vec4(0.78, 0.76, 0.72, 1)), 0);
const clock = m.createStepClock({ stepTimeoutMs: 5000 });
app.run(scene);
clock.begin();
window.__probe = async () => {
    const images = {},
        previews = {};
    try {
        for (const term of ['off', 'direct', 'indirect', 'full', 'ids']) {
            if (surround) surround.enabled = term !== 'ids';
            for (const f of surfaces) {
                f.comp.setMaterial(term === 'ids' ? f.idMaterial : f.material, 0);
                f.comp._updateLightmap(f[term] ?? null, 0, 0, 1, manifest.linearScale * exposure);
            }
            emitter.setMaterial(term === 'ids' ? emitID : emit, 0);
            camera.clearColor = product && term !== 'ids' ? new m.Color(223, 216, 205) : new m.Color(0, 0, 0);
            await clock.step();
            const pixels = target.readPixels();
            if (pixels?.length !== width * height * 4) throw new Error('Invalid readback');
            // Small fixed fixture, copy to bounded base64 chunks rather than spreading the entire framebuffer.
            const chunks = [];
            for (let i = 0; i < pixels.length; i += 8192)
                chunks.push(String.fromCharCode(...pixels.subarray(i, i + 8192)));
            images[term] = btoa(chunks.join(''));
            if (wantPreview && (term === 'full' || term === 'direct')) {
                const preview = document.createElement('canvas');
                preview.width = width;
                preview.height = height;
                const context = preview.getContext('2d');
                const data = context.createImageData(width, height);
                for (let y = 0; y < height; y++) {
                    const row = (height - y - 1) * width * 4;
                    data.data.set(pixels.subarray(row, row + width * 4), y * width * 4);
                }
                context.putImageData(data, 0, 0);
                previews[term] = preview.toDataURL('image/png').slice('data:image/png;base64,'.length);
            }
        }
        if (m.director.root.pipeline.getMacroBool('CC_USE_HDR')) throw new Error('Expected non-HDR output transfer');
        const error = gl.getError();
        if (error) throw new Error('GL error ' + error);
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        return {
            images,
            previews,
            context: {
                renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
                vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null,
                version: gl.getParameter(gl.VERSION),
            },
        };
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
