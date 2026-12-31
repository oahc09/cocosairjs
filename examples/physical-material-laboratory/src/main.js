import * as cc from 'cocosair';
import { model, swatches, textures } from './model.js';
const $ = (id) => document.getElementById(id),
    canvas = $('GameCanvas'),
    backend = new URLSearchParams(location.search).get('renderer') || 'webgl2';
if (!['webgl2', 'webgpu'].includes(backend)) throw Error('Choose an actual backend.');
const app = await cc.createAirApp({
    canvas,
    renderer: backend,
    pixelRatioCap: 1,
    screenMode: 'container',
    container: '#stage',
});
window.__airApp = app;
const dev = cc.director.root.device;
if ((backend === 'webgpu') !== !!dev.nativeDevice) throw Error('Unsupported renderer; no silent substitution.');
const scene = new cc.Scene('Physical Material Laboratory'),
    node = (name) => {
        const p = new cc.Node(name);
        scene.addChild(p);
        return p;
    };
const eye = node('Atlas camera');
eye.setPosition(0, 0, 8);
eye.lookAt(cc.Vec3.ZERO);
const camera = eye.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.ORTHO,
    orthoHeight: 3.1,
    near: 0.1,
    far: 25,
    visibility: cc.Layers.Enum.DEFAULT,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(11, 22, 30, 255),
});
const light = node('Independent directional');
const key = light.addComponent(cc.DirectionalLight);
key.illuminance = 1.5;
const point = node('Independent fill');
point.setPosition(2, -2, 4);
const fill = point.addComponent(cc.PointLight);
fill.range = 12;
fill.luminousFlux = 3;
const cube = new cc.TextureCube('Original six-colour environment');
cube.isRGBE = false;
cube.setMipFilter(cc.TextureCube.Filter.NONE);
const images = [],
    mip = {},
    faceColors = {
        front: [84, 157, 188],
        back: [55, 46, 63],
        left: [196, 97, 42],
        right: [71, 116, 170],
        top: [255, 229, 175],
        bottom: [25, 37, 52],
    };
for (const [f, c] of Object.entries(faceColors)) {
    const size = 32,
        data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
            const a = 0.36 + 0.64 * Math.exp(-((x - 13) ** 2 + (y - 10) ** 2) / 180);
            data.set([...c.map((v) => Math.round(v * a)), 255], 4 * (y * size + x));
        }
    const image = new cc.ImageAsset({
        _data: data,
        _compressed: false,
        width: size,
        height: size,
        format: cc.TextureCube.PixelFormat.RGBA8888,
    });
    images.push(image);
    mip[f] = image;
}
cube.mipmaps = [mip];
cube.setFilters(cc.TextureCube.Filter.LINEAR, cc.TextureCube.Filter.LINEAR);
scene.globals.skybox.useHDR = false;
scene.globals.skybox.envmap = cube;
scene.globals.skybox.enabled = false;
scene.globals.skybox.envLightingType = 1;
scene.globals.ambient.skyIllum = 0.8;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
await clock.step();
await clock.step();
let capture = null;
if (backend === 'webgl2') {
    capture = node('Dispersion scene capture').addComponent(cc.AirTransmissionCapture);
    capture.mainCamera = camera;
    await clock.step();
}
const loader = new cc.GLTFLoader();
const support = loader.getExtensionSupport();
const dispersionSupport = support.find((e) => e.name === 'KHR_materials_dispersion');
const glass = dispersionSupport?.status === 'supported';
const items = [
    ...swatches,
    glass
        ? {
              label: '09 / Dispersive prism',
              color: [0.88, 0.95, 1, 1],
              metal: 0,
              rough: 0.09,
              ext: {
                  KHR_materials_transmission: { transmissionFactor: 1 },
                  KHR_materials_volume: { thicknessFactor: 0.6 },
                  KHR_materials_ior: { ior: 1.5 },
                  KHR_materials_dispersion: { dispersion: 2.5 },
              },
          }
        : {
              label: '09 / High-IOR dielectric (dispersion unavailable)',
              color: [0.45, 0.57, 0.71, 1],
              metal: 0,
              rough: 0.16,
              ext: { KHR_materials_ior: { ior: 2.2 } },
          },
];
const tex = textures();
loader.register(() => ({
    name: 'AIR_owned_material_lab_texture',
    resolveTextureSource: async (index) => ({
        data: tex[index],
        mimeType: 'image/ktx2-decoded',
        width: 64,
        height: 64,
        format: cc.gfx.Format.RGBA8,
        compressed: false,
    }),
}));
const asset = await loader.parseAsync(model(items)),
    instance = asset.instantiate();
scene.addChild(instance.root);
const renderers = instance.root.getComponentsInChildren(cc.MeshRenderer),
    materials = renderers.map((r) => r.getMaterialInstance(0));
if (renderers.length !== 9 || materials.length !== 9) throw Error('Expected 9 native materials and meshes');
const labels = $('labels'),
    select = $('sample');
for (let i = 0; i < items.length; i++) {
    const s = document.createElement('span');
    s.textContent = items[i].label;
    labels.append(s);
    const o = new Option(items[i].label, String(i));
    select.add(o);
}
function layout() {
    const w = canvas.width,
        h = canvas.height,
        aspect = w / h;
    const dx = (2 * camera.orthoHeight * aspect) / 3,
        dy = (2 * camera.orthoHeight) / 3,
        rad = Math.min(dx * 0.36, dy * 0.36);
    renderers.forEach((r, i) => {
        const n = r.node;
        n.setPosition(((i % 3) - 1) * dx, (1 - Math.floor(i / 3)) * dy + 0.14, 0);
        n.setScale(rad, rad, rad);
        if (items[i].tile) n.setRotationFromEuler(12, -28, 4);
    });
}
const bars = [],
    meshes = [],
    extraMaterials = [];
if (glass) {
    for (let i = 0; i < 7; i++) {
        const b = node('Opaque prism backdrop ' + i),
            mesh = cc.utils.createMesh(cc.primitives.box({ width: 0.2, height: 1.45, length: 0.12 })),
            mat = new cc.Material();
        mat.initialize({ effectName: 'builtin-unlit' });
        mat.setProperty(
            'mainColor',
            new cc.Color(
                ...[
                    [230, 58, 32, 255],
                    [21, 127, 230, 255],
                    [235, 221, 95, 255],
                ][i % 3],
            ),
        );
        const r = b.addComponent(cc.MeshRenderer);
        r.mesh = mesh;
        r.setSharedMaterial(mat, 0);
        bars.push(b);
        meshes.push(mesh);
        extraMaterials.push(mat);
    }
}
const propNames = [
    'airClearcoat',
    'airAnisotropy',
    'airSheen',
    'airIridescence',
    'airParallaxParams',
    'airRetroreflectionParams',
    'airTransmission',
];
const initial = materials.map((m) =>
    Object.fromEntries(
        ['pbrParams', ...propNames]
            .map((k) => [k, m.getProperty(k)])
            .filter(([, v]) => v instanceof cc.Vec4)
            .map(([k, v]) => [k, v.clone()]),
    ),
);
let tail = Promise.resolve(),
    last,
    revision = 0,
    closed = false;
function selectDefaults() {
    const i = Number(select.value || 0);
    $('rough').value = String(initial[i].pbrParams.y);
    $('metal').value = String(initial[i].pbrParams.z);
    $('strength').value = '1';
}
function apply() {
    const i = Number(select.value || 0),
        m = materials[i],
        p = initial[i].pbrParams.clone();
    p.y = Number($('rough').value);
    p.z = Number($('metal').value);
    m.setProperty('pbrParams', p);
    const v = Number($('strength').value);
    const name = [
        null,
        null,
        'airClearcoat',
        'airAnisotropy',
        'airSheen',
        'airIridescence',
        'airParallaxParams',
        'airRetroreflectionParams',
        glass ? 'airTransmission' : null,
    ][i];
    if (name && initial[i][name]) {
        const x = initial[i][name].clone();
        if (name === 'airSheen') {
            x.x *= v;
            x.y *= v;
            x.z *= v;
        } else if (name === 'airTransmission') x.w *= v;
        else x.x *= v;
        m.setProperty(name, x);
    }
    $('strength').disabled = !name;
}
async function render() {
    if (closed) return;
    layout();
    if (bars.length) {
        const at = renderers[8].node.position;
        bars.forEach((b, i) => b.setPosition(at.x + (i - 3) * 0.2, at.y, -0.95));
    }
    let angle = Number($('angle').value);
    light.setRotationFromEuler(-36, angle, 0);
    key.illuminance = $('direct').checked ? 1.5 : 0;
    fill.luminousFlux = $('point').checked ? 3 : 0;
    scene.globals.skybox.envLightingType = $('env').checked ? 1 : 0;
    scene.globals.ambient.skyIllum = $('env').checked ? 0.8 : 0;
    await clock.step();
    await clock.step();
    if (dev.gl) dev.gl.finish();
    else await dev.nativeDevice.queue.onSubmittedWorkDone();
    last = {
        revision: ++revision,
        backend,
        glass,
        dimensions: [canvas.width, canvas.height],
        sample: Number(select.value),
        direct: $('direct').checked,
        point: $('point').checked,
        environment: $('env').checked,
        angle,
        rough: Number($('rough').value),
        metal: Number($('metal').value),
        strength: Number($('strength').value),
        materials: materials.map((m, i) => ({
            name: items[i].label,
            effect: m.effectAsset.name,
            defines: Object.fromEntries(
                Object.entries(m.passes[0].defines).filter(([k, v]) => k.startsWith('USE_AIR_') && v === true),
            ),
            params: Object.fromEntries(
                Object.keys(initial[i]).map((k) => {
                    const a = m.getProperty(k);
                    return [k, [a.x, a.y, a.z, a.w]];
                }),
            ),
        })),
        error: dev.gl?.getError() ?? 0,
    };
    $('status').textContent =
        backend +
        ' · ' +
        items.length +
        ' native material swatches · ' +
        (glass
            ? 'dispersion enabled'
            : 'dispersion unavailable: ' + (dispersionSupport?.reason || dispersionSupport?.status)) +
        ' · ' +
        items[last.sample].label;
    return last;
}
function schedule() {
    return (tail = tail.then(render));
}
select.onchange = () => {
    selectDefaults();
    apply();
    schedule();
};
for (const id of ['rough', 'metal', 'strength'])
    $(id).oninput = () => {
        apply();
        schedule();
    };
for (const id of ['direct', 'point', 'env', 'angle']) $(id).oninput = schedule;
$('reset').onclick = () => {
    materials.forEach((m, i) => {
        for (const [k, v] of Object.entries(initial[i])) m.setProperty(k, v.clone());
    });
    select.value = '0';
    selectDefaults();
    $('angle').value = '-30';
    $('env').checked = true;
    $('direct').checked = true;
    $('point').checked = true;
    apply();
    return schedule();
};
selectDefaults();
apply();
await schedule();
let timer;
const obs = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
        if (!closed) schedule();
    }, 80);
});
obs.observe($('stage'));
async function dispose() {
    closed = true;
    obs.disconnect();
    clearTimeout(timer);
    await tail;
    if (capture) capture.mainCamera = null;
    instance.dispose();
    asset.destroy();
    scene.globals.skybox.envmap = null;
    cube.destroy();
    images.forEach((i) => i.destroy());
    bars.forEach((b) => b.destroy());
    meshes.forEach((m) => m.destroy());
    extraMaterials.forEach((m) => m.destroy());
    clock.end();
    await app.close();
    return true;
}
window.__materialLab = { state: () => last, settled: () => tail, dispose };
window.addEventListener(
    'pagehide',
    () => {
        if (!closed) void dispose();
    },
    { once: true },
);
