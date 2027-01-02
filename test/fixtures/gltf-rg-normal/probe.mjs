import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend');
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    { Format, FormatFeatureBit } = cc.gfx;
const scene = new cc.Scene('Owned glTF tangent normal');
scene.globals.ambient.skyIllum = 9000;
scene.globals.ambient.skyColor = new cc.Vec4(0.5, 0.5, 0.5, 1);
const camNode = new cc.Node('camera');
scene.addChild(camNode);
camNode.setPosition(0, 0, 5);
camNode.lookAt(cc.Vec3.ZERO);
const camera = camNode.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.5;
camera.near = 0.1;
camera.far = 100;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(15, 17, 19, 255);
const target = new cc.RenderTexture();
target.initialize({ width: 48, height: 48 });
camera.targetTexture = target;
const lightNode = new cc.Node('asymmetric sunlight');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(27, -39, 0);
lightNode.addComponent(cc.DirectionalLight).illuminance = 45000;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const must = (v, msg) => {
    if (!v) throw Error(msg);
};
const owned = [];
function makeGLB(doc) {
    const bytes = Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]), (c) => c.charCodeAt(0));
    delete doc.buffers[0].uri;
    const j = new TextEncoder().encode(JSON.stringify(doc)),
        size = (j.length + 3) & ~3,
        total = 28 + size + bytes.length;
    const raw = new ArrayBuffer(total),
        v = new DataView(raw),
        w = new Uint8Array(raw);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, total, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    w.fill(32, 20, 20 + size);
    w.set(j, 20);
    v.setUint32(20 + size, bytes.length, true);
    v.setUint32(24 + size, 0x004e4942, true);
    w.set(bytes, 28 + size);
    return raw;
}
const fixture = await (await fetch('/fixture/plane.gltf')).json();
const normalize = (p) => {
    const n = Math.hypot(...p);
    return p.map((v) => v / n);
};
const decode = (pixel) => normalize(pixel.slice(0, 3).map((v) => (2 * v) / 255 - 1));
const angle = (a, b) =>
    (Math.acos(
        Math.max(
            -1,
            Math.min(
                1,
                a.reduce((s, v, i) => s + v * b[i], 0),
            ),
        ),
    ) *
        180) /
    Math.PI;
const scales = [0, 0.5, 1, 1.5];
const cases = [
    {
        name: 'rgba',
        format: Format.RGBA8,
        channels: [204, 89, 222, 255],
        expected: [204 / 127.5 - 1, 89 / 127.5 - 1, 222 / 127.5 - 1],
    },
    { name: 'rg', format: Format.RG8, channels: [204, 89], expected: [204 / 127.5 - 1, 89 / 127.5 - 1] },
    { name: 'rg-snorm', format: Format.RG8SN, channels: [76, 218], expected: [76 / 127, -38 / 127] },
    {
        name: 'bc5',
        format: Format.BC5,
        channels: [204, 89],
        compressed: true,
        expected: [204 / 127.5 - 1, 89 / 127.5 - 1],
    },
    {
        name: 'bc5-snorm',
        format: Format.BC5_SNORM,
        channels: [76, 218],
        compressed: true,
        expected: [76 / 127, -38 / 127],
    },
];
function texels(c) {
    const bytes = new Uint8Array(c.compressed ? 16 : 16 * c.channels.length);
    if (c.compressed) {
        bytes[0] = bytes[1] = c.channels[0];
        bytes[8] = bytes[9] = c.channels[1];
    } else for (let i = 0; i < bytes.length; i += c.channels.length) bytes.set(c.channels, i);
    return bytes;
}
async function assetFor(c, scale, color = false) {
    const doc = JSON.parse(JSON.stringify(fixture)),
        m = doc.materials[0];
    if (color) {
        delete m.normalTexture;
        m.pbrMetallicRoughness = {
            baseColorFactor: [1, 1, 1, 1],
            metallicFactor: 0.75,
            roughnessFactor: 0.5,
            baseColorTexture: { index: 0 },
            metallicRoughnessTexture: { index: 0 },
        };
    } else m.normalTexture.scale = scale;
    const loader = new cc.GLTFLoader().register(() => ({
        name: 'AIR_owned_normal_fixture',
        resolveTextureSource: async () => ({
            data: texels(c),
            mimeType: 'image/ktx2-decoded',
            width: 4,
            height: 4,
            format: c.format,
            compressed: !!c.compressed,
        }),
    }));
    const asset = await loader.parseAsync(makeGLB(doc));
    owned.push(asset);
    return asset;
}
let debugSeq = 0;
function debugMaterial(original, color = false) {
    // Diagnostic instrumentation of the actual glTF-generated shader: only replace the final
    // output expression, leaving texture selection, normal decoding, scale, handedness and surf untouched.
    const effect = new cc.EffectAsset(),
        originalEffect = original.effectAsset;
    effect.name = 'air-owned-normal-debug-' + ++debugSeq;
    effect.shaders = JSON.parse(JSON.stringify(originalEffect.shaders));
    const tech = JSON.parse(JSON.stringify(originalEffect.techniques[0]));
    tech.passes = tech.passes.slice(0, 1);
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x4f102911 ^ debugSeq) >>> 0;
        for (const l of ['glsl1', 'glsl3', 'glsl4'])
            if (sh[l]) {
                let frag = sh[l].frag;
                // Both instrumented views are linear values encoded directly in the rgba8 target (no tone map).
                const expr = color
                    ? 'vec4(s.albedo.r, s.roughness, s.metallic, 1.0)'
                    : 'vec4(normalize(s.normal) * 0.5 + 0.5, 1.0)';
                frag = frag.replace(/CCFragOutput\(color\)/g, expr);
                sh[l].frag = frag;
            }
        for (const p of tech.passes) if (p.program === old) p.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    owned.push(effect);
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const val = original.getProperty(key);
        if (val !== undefined && val !== null) m.setProperty(key, val);
    }
    return m;
}
async function center() {
    const native = target.getGFXTexture();
    if (dev.gl) {
        const px = target.readPixels(24, 24, 1, 1);
        must(px && dev.gl.getError() === 0, 'native GL readback');
        return Array.from(px);
    }
    const gpu = dev.nativeDevice,
        buf = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
        const enc = gpu.createCommandEncoder();
        enc.copyTextureToBuffer(
            { texture: native.gpuTexture.gpuTexture, origin: { x: 24, y: 24, z: 0 } },
            { buffer: buf, bytesPerRow: 256 },
            { width: 1, height: 1, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        return Array.from(new Uint8Array(buf.getMappedRange(), 0, 4));
    } finally {
        buf.destroy();
    }
}
async function render(c, scale, color = false) {
    const asset = await assetFor(c, scale, color),
        inst = asset.instantiate();
    scene.addChild(inst.root);
    const material = asset.materials[0],
        renderer = inst.root.getComponentInChildren(cc.MeshRenderer);
    must(renderer, 'no GLTF mesh renderer');
    const info = {
        format: asset.textures[0].getGFXTexture()?.format,
        rg: !!material.passes[0].defines.AIR_GLTF_NORMAL_RG,
        snorm: !!material.passes[0].defines.AIR_GLTF_NORMAL_SNORM,
    };
    try {
        await clock.step(1 / 60);
        await clock.step(1 / 60);
        const lit = await center();
        must(lit[3] === 255 && JSON.stringify(lit) !== JSON.stringify([15, 17, 19, 255]), 'no lit plane coverage');
        renderer.setMaterial(debugMaterial(material, color), 0);
        await clock.step(1 / 60);
        await clock.step(1 / 60);
        const values = await center();
        return { lit, values, ...info };
    } finally {
        inst.dispose();
    }
}
const rows = [],
    colors = [];
try {
    for (const c of cases) {
        if (!(dev.getFormatFeatures(c.format) & FormatFeatureBit.SAMPLED_TEXTURE)) {
            rows.push({ name: c.name, status: 'NOT_SUPPORTED' });
            continue;
        }
        for (const scale of scales) {
            const expected =
                c.expected.length === 3
                    ? c.expected
                    : [...c.expected, Math.sqrt(Math.max(0, 1 - c.expected[0] ** 2 - c.expected[1] ** 2))];
            const want = normalize([expected[0] * scale, expected[1] * scale, expected[2]]);
            try {
                const measurement = await render(c, scale);
                const degrees = angle(decode(measurement.values), want);
                rows.push({
                    name: c.name,
                    scale,
                    status: degrees <= 2 ? 'PASS' : 'FAIL',
                    degrees,
                    want,
                    ...measurement,
                });
            } catch (error) {
                rows.push({ name: c.name, scale, status: 'FAIL', detail: String(error.message || error) });
            }
        }
    }
    for (const format of [Format.RGBA8, Format.SRGB8_A8]) {
        const measure = await render({ format, channels: [64, 128, 192, 255] }, 1, true);
        const wanted = [Math.round(((64 / 255 + 0.055) / 1.055) ** 2.4 * 255), 64, 144, 255];
        colors.push({
            format,
            wanted,
            status: measure.values.every((v, i) => Math.abs(v - wanted[i]) <= 2) ? 'PASS' : 'FAIL',
            ...measure,
        });
    }
    window.ktxReceipt = { backend, rows, colors };
} catch (error) {
    window.ktxError = error.stack || String(error);
    window.ktxReceipt = { backend, rows, colors, failed: true };
} finally {
    clock.end();
    for (const asset of owned.reverse()) asset.destroy();
    target.destroy();
    await app.close();
}
