import * as m from '/build/cocosair.module.js';

const base = '/vendor/builtin-source/generated/';
const response = await fetch(base + 'custom-effects.json');
if (!response.ok) throw new Error('Cannot load native custom effects');
const effects = await response.json();
m.settings.overrideSettings('rendering', 'customPipeline', true);
m.settings.overrideSettings('rendering', 'effectSettingsPath', base + 'custom-layout.bin');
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
const scene = new m.Scene('E12 native baked indirect compatibility');
scene.globals.bakedWithStationaryMainLight = true;
scene.globals.bakedWithHighpLightmap = false;
scene.globals.skybox.useHDR = false;
scene.globals.ambient.skyIllum = 0;
scene.globals.ambient.skyLightingColor = new m.Color(0, 0, 0);
scene.globals.ambient.groundLightingColor = new m.Color(0, 0, 0);
const width = 128,
    height = 96;
const cameraNode = new m.Node('Camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 5);
cameraNode.lookAt(m.Vec3.ZERO);
const camera = cameraNode.addComponent(m.Camera);
camera.projection = m.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.5;
camera.clearFlags = m.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new m.Color(0, 0, 0);
const target = new m.RenderTexture();
target.reset({ width, height });
camera.targetTexture = target;
const lamp = new m.Node('Stationary white main light');
scene.addChild(lamp);
lamp.mobility = m.MobilityMode.Stationary;
lamp.setRotationFromEuler(0, 25, 0);
const sun = lamp.addComponent(m.DirectionalLight);
sun.illuminance = 1;
const wall = new m.Node('Neutral receiver');
scene.addChild(wall);
const mesh = m.utils.createMesh({
    positions: [-2, -1.5, 0, 2, -1.5, 0, 2, 1.5, 0, -2, 1.5, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
    customAttributes: [
        {
            attr: new m.gfx.Attribute(m.gfx.AttributeName.ATTR_TEX_COORD1, m.gfx.Format.RG32F),
            values: [0, 0, 1, 0, 1, 1, 0, 1],
        },
    ],
    indices: [0, 1, 2, 0, 2, 3],
});
const receiver = wall.addComponent(m.MeshRenderer);
receiver.mesh = mesh;
const material = new m.Material();
material.initialize({ effectName: 'builtin-standard' });
material.setProperty('mainColor', new m.Color(200, 200, 200));
material.setProperty('roughness', 1);
material.setProperty('metallic', 0);
receiver.setMaterial(material, 0);

// Version 1 is linear UNORM RGB with an alpha shadow multiplier, not RGBE.
function chart(pixels) {
    const texture = new m.Texture2D();
    texture.reset({ width: 8, height: 8, format: m.Texture2D.PixelFormat.RGBA8888 });
    texture.uploadData(
        new Uint8Array(Array.from({ length: 64 }, (_, i) => pixels[(i % 8 >= 4 ? 1 : 0) + (i >= 32 ? 2 : 0)]).flat()),
    );
    return texture;
}
const black = [0, 0, 0, 255],
    red = [96, 0, 0, 255],
    green = [0, 144, 0, 255];
const mBlack = chart([black, black, black, black]);
const mColor = chart([red, green, black, black]);
const mShadow = chart(Array(4).fill([0, 0, 0, 0]));
// Independently integrated terms may be composed into one map for native binding.
const packedTerms = [
    ['off', null],
    ['black', mBlack],
    ['direct', chart(Array(4).fill([80, 40, 20, 255]))],
    ['indirect', chart(Array(4).fill([16, 36, 60, 255]))],
    ['sum', chart(Array(4).fill([96, 76, 80, 255]))],
    ['restored', null],
];
let bakedTexture;
if (new URL(location.href).searchParams.has('baked')) {
    const response = await fetch('/back-wall-indirect.rgba');
    if (!response.ok) throw new Error('Cannot load back wall lightmap');
    const rgba = new Uint8Array(await response.arrayBuffer());
    if (rgba.length !== 32 * 32 * 4) throw new Error('Bad back wall lightmap size');
    bakedTexture = new m.Texture2D();
    bakedTexture.reset({ width: 32, height: 32, format: m.Texture2D.PixelFormat.RGBA8888 });
    bakedTexture.uploadData(rgba);
}
const clock = m.createStepClock({ stepTimeoutMs: 5000 });
app.run(scene);
clock.begin();

window.__probe = async () => {
    const records = [];
    const baked = [];
    const colored = [];
    function sampleColor(pixels, x, y) {
        const offset = (y * width + x) * 4;
        return Array.from(pixels.subarray(offset, offset + 4));
    }
    try {
        for (const x of [0, 0.75]) {
            cameraNode.setPosition(x, 0, 5);
            for (const [name, tex, lum, sunOn, mobility = m.MobilityMode.Stationary] of [
                ['off', null, 1, true],
                ['black', mBlack, 1, true],
                ['color', mColor, 1, true],
                ['half', mColor, 0.5, true],
                ['shadow', mShadow, 1, true],
                ['dark-off', null, 1, false],
                ['dark-color', mColor, 1, false],
                ['static-off', null, 1, true, m.MobilityMode.Static],
                ['static-black', mBlack, 1, true, m.MobilityMode.Static],
                ['restored', null, 1, true],
            ]) {
                // Diagnostic only: this private method is not an application API.
                sun.enabled = sunOn;
                lamp.mobility = mobility;
                receiver._updateLightmap(tex, 0, 0, 1, lum);
                await clock.step();
                const rgba = target.readPixels();
                if (rgba?.length !== width * height * 4) throw new Error('Bad receiver readback size');
                const pixel = (u, v) => sampleColor(rgba, u, v);
                records.push({
                    name,
                    x,
                    receiveDirect: receiver.model.receiveDirLight,
                    fixedScreen: pixel(52, 24),
                    macros: receiver.model.subModels[0].patches?.filter((p) => /LIGHT_?MAP/.test(p.name)),
                    samples: [
                        [32, 24],
                        [96, 24],
                        [32, 72],
                        [96, 72],
                    ].map(([u, v]) => pixel(u - Math.round((x * width) / 4), v)),
                });
            }
        }
        if (bakedTexture) {
            wall.setScale(0.5, 2 / 3, 1);
            wall.setPosition(0, 1, -2);
            camera.orthoHeight = 1;
            // World-space back wall from the original CPU reference scene.
            // A directional lamp still serves only as an independent direct-light control.
            for (const x of [0, 0.5]) {
                cameraNode.setPosition(x, 1, 5);
                for (const [name, texture] of [
                    ['off', null],
                    ['baked', bakedTexture],
                    ['restored', null],
                ]) {
                    receiver._updateLightmap(texture, 0, 0, 1, 1);
                    await clock.step();
                    const rgba = target.readPixels();
                    if (rgba?.length !== width * height * 4) throw new Error('Bad back wall readback size');
                    const samples = [
                        [34, 22],
                        [94, 22],
                        [34, 70],
                        [94, 70],
                    ].map(([u, v]) => sampleColor(rgba, u - Math.round((x * height) / 2), v));
                    baked.push({ name, x, samples });
                }
            }
        }
        // No realtime light: verify the stock material applies receiver
        // albedo exactly once to the stored unit-albedo diffuse radiance.
        sun.enabled = false;
        material.setProperty('mainColor', new m.Color(230, 120, 70));
        const x = bakedTexture ? 46 : 32;
        for (const [name, texture] of packedTerms) {
            // Exercise scaled linear RGBA8 without saturating the framebuffer.
            receiver._updateLightmap(texture, 0, 0, 1, 2);
            await clock.step();
            const rgba = target.readPixels();
            if (rgba?.length !== width * height * 4) throw new Error('Bad colored receiver readback size');
            colored.push({ name, sample: sampleColor(rgba, x, 24) });
        }
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        return {
            records,
            baked,
            colored,
            hdr: m.director.root.pipeline.getMacroBool('CC_USE_HDR'),
            renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
            error: gl.getError(),
        };
    } finally {
        receiver._updateLightmap(null, 0, 0, 1, 1);
        camera.targetTexture = null;
        mBlack.destroy();
        mColor.destroy();
        mShadow.destroy();
        bakedTexture?.destroy();
        for (const [, texture] of packedTerms.slice(2, 5)) texture.destroy();
        target.destroy();
        clock.end();
    }
};
