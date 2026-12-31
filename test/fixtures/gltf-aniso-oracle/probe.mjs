import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend') || 'webgpu';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Authored directional anisotropy plane'),
    cn = new cc.Node('Camera');
scene.globals.ambient.skyIllum = 0;
scene.globals.ambient.skyColor = new cc.Vec4(0, 0, 0, 1);
scene.globals.ambient.groundColor = new cc.Vec4(0, 0, 0, 1);
scene.addChild(cn);
cn.setPosition(0.35, -0.21, 5);
cn.lookAt(cc.Vec3.ZERO);
const camera = cn.addComponent(cc.Camera);
camera.projection = cc.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.2;
camera.near = 0.1;
camera.far = 20;
camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new cc.Color(0, 0, 0, 255);
const target = new cc.RenderTexture();
const ca = new cc.gfx.ColorAttachment();
ca.format = cc.gfx.Format.RGBA16F;
const da = new cc.gfx.DepthStencilAttachment();
da.format = cc.gfx.Format.DEPTH_STENCIL;
target.initialize({ width: 65, height: 65, passInfo: new cc.gfx.RenderPassInfo([ca], da) });
camera.targetTexture = target;
const light = new cc.Node('Directional light');
scene.addChild(light);
const lp = [0.65, 0.12, 0.75];
light.setPosition(...lp);
light.lookAt(cc.Vec3.ZERO);
light.addComponent(cc.DirectionalLight).illuminance = 12000;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const fixture = await (await fetch('/fixture/plane.gltf')).json(),
    owned = [];
const normalize = (v) => {
        const n = Math.hypot(...v);
        return v.map((x) => x / n);
    },
    dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0),
    add = (a, b) => a.map((x, i) => x + b[i]);
const N = [0, 0, 1],
    V = normalize([0.35, -0.21, 5]),
    L = normalize(lp),
    H = normalize(add(V, L));
const scale = (v, k) => v.map((x) => x * k),
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function oracle(rough, strength, rotation, axis, normal = N, sign = 1) {
    const n = normalize(normal),
        t0 = normalize(axis.map((v, i) => v - n[i] * dot(axis, n))),
        b0 = scale(normalize(cross(n, t0)), sign);
    const t = add(scale(t0, Math.cos(rotation)), scale(b0, Math.sin(rotation))),
        b = add(scale(b0, Math.cos(rotation)), scale(t0, -Math.sin(rotation)));
    const alpha = Math.max(rough * rough, 0.002),
        at = alpha + (1 - alpha) * strength * strength,
        ab = alpha,
        nh = Math.max(dot(n, H), 0),
        nv = Math.max(dot(n, V), 0),
        nl = Math.max(dot(n, L), 0);
    const D = 1 / (Math.PI * at * ab * ((dot(t, H) / at) ** 2 + (dot(b, H) / ab) ** 2 + nh * nh) ** 2);
    const Vis =
        0.5 /
        (nl * Math.hypot(at * dot(t, V), ab * dot(b, V), nv) + nv * Math.hypot(at * dot(t, L), ab * dot(b, L), nl));
    return { brdf: D * Vis, T: t, B: b, N: n, nv, nl, at, ab };
}
function makeGLB(opt) {
    const doc = JSON.parse(JSON.stringify(fixture)),
        raw = Uint8Array.from(atob(doc.buffers[0].uri.split(',')[1]), (c) => c.charCodeAt(0)),
        view = new DataView(raw.buffer);
    const prim = doc.meshes[0].primitives[0],
        acc = doc.accessors[prim.attributes.TANGENT],
        bv = doc.bufferViews[acc.bufferView],
        offset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    for (let i = 0; i < acc.count; i++)
        for (let j = 0; j < 4; j++) view.setFloat32(offset + i * 16 + j * 4, [...opt.axis, opt.sign ?? 1][j], true);
    if (opt.omitTangent) delete prim.attributes.TANGENT;
    if (opt.normal) doc.materials[0].normalTexture.scale = 1;
    else {
        delete doc.materials[0].normalTexture;
        delete doc.textures;
        delete doc.images;
        delete doc.samplers;
    }
    const material = doc.materials[0];
    material.pbrMetallicRoughness = {
        baseColorFactor: opt.quality ? [1, 1, 1, 1] : [0.22, 0.16, 0.1, 1],
        metallicFactor: opt.metallic ?? 1,
        roughnessFactor: opt.rough,
    };
    if (opt.strength !== null) {
        material.extensions = {
            KHR_materials_anisotropy: { anisotropyStrength: opt.strength, anisotropyRotation: opt.rotation },
        };
        doc.extensionsUsed = ['KHR_materials_anisotropy'];
        doc.extensionsRequired = ['KHR_materials_anisotropy'];
    }
    if (opt.coat) {
        material.extensions = {
            ...(material.extensions || {}),
            KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.6 },
        };
        doc.extensionsUsed = [...(doc.extensionsUsed || []), 'KHR_materials_clearcoat'];
        doc.extensionsRequired = [...(doc.extensionsRequired || []), 'KHR_materials_clearcoat'];
    }
    delete doc.buffers[0].uri;
    const j = new TextEncoder().encode(JSON.stringify(doc)),
        size = (j.length + 3) & ~3,
        total = 28 + size + raw.length,
        result = new ArrayBuffer(total),
        v = new DataView(result),
        bytes = new Uint8Array(result);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, total, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    bytes.fill(32, 20, 20 + size);
    bytes.set(j, 20);
    v.setUint32(20 + size, raw.length, true);
    v.setUint32(24 + size, 0x004e4942, true);
    bytes.set(raw, 28 + size);
    return result;
}
function half(h) {
    const sign = h & 0x8000 ? -1 : 1,
        e = (h >> 10) & 31,
        m = h & 1023;
    return e === 0
        ? sign * m * 2 ** -24
        : e === 31
          ? m
              ? NaN
              : sign * Infinity
          : sign * (1 + m / 1024) * 2 ** (e - 15);
}
async function center() {
    const tex = target.getGFXTexture();
    if (dev.gl) {
        const gl = dev.gl,
            fbo = gl.createFramebuffer(),
            prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.getTextureHandle(), 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error('native half target not complete');
        const rgba = new Float32Array(4);
        gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.FLOAT, rgba);
        const err = gl.getError();
        gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
        gl.deleteFramebuffer(fbo);
        if (err) throw Error('GL read error ' + err);
        return Array.from(rgba);
    }
    const gpu = dev.nativeDevice,
        b = gpu.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e = gpu.createCommandEncoder();
    e.copyTextureToBuffer(
        { texture: tex.getTextureHandle(), origin: { x: 32, y: 32, z: 0 } },
        { buffer: b, bytesPerRow: 256 },
        [1, 1],
    );
    gpu.queue.submit([e.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const out = Array.from(new Uint16Array(b.getMappedRange(), 0, 4), half);
    b.unmap();
    b.destroy();
    return out;
}
let seq = 0;
function debugMaterial(original, kind) {
    const effect = new cc.EffectAsset(),
        oldEffect = original.effectAsset;
    effect.name = 'air-aniso-oracle-' + ++seq;
    effect.shaders = JSON.parse(JSON.stringify(oldEffect.shaders));
    const tech = JSON.parse(JSON.stringify(oldEffect.techniques[0]));
    tech.passes = tech.passes.slice(0, 1);
    const expr =
        kind === 'coat'
            ? 'vec4(0.0)'
            : kind === 'energy'
              ? 'vec4(airDirectE,airDirectC.r,airDirectF.r,specularContrib.r)'
              : kind === 'lobe'
                ? 'vec4(airAnisoVisibility(s.roughness,N,H,V,L),NV,NL,1.0)'
                : kind === 'T'
                  ? 'vec4(airAnisoT,1.0)'
                  : kind === 'B'
                    ? 'vec4(airAnisoB,1.0)'
                    : 'vec4(normalize(s.normal),1.0)';
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x117b0061 ^ seq) >>> 0;
        for (const lang of ['glsl1', 'glsl3', 'glsl4'])
            if (sh[lang]) {
                let frag = sh[lang].frag;
                if (!frag.includes('vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {')) continue;
                // Diagnostic-only: retain the production normal/tangent, loader uniforms, material, native vertex path and function. Capture inside actual direct shading.
                const anchor = 'vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {';
                frag = frag.replace(anchor, 'vec4 airOracleResult=vec4(-1.0);\n' + anchor);
                const marker = 'vec3 dirlightContrib = (diffuseContrib + specularContrib);';
                if (!frag.includes(marker)) throw Error('direct lighting marker absent');
                frag = frag.replace(marker, 'airOracleResult=' + expr + ';\n' + marker);
                if (kind === 'coat') {
                    const edge = 'finalColor += lightingColor * dirlightContrib;';
                    if (!frag.includes(edge)) throw Error('coat layer output marker absent');
                    frag = frag.replace(
                        edge,
                        'airOracleResult=vec4(dirlightContrib.r,specularContrib.r,NV,1.0);\n' + edge,
                    );
                }

                frag = frag.replace(/CCFragOutput\(color\)/g, 'airOracleResult');
                sh[lang].frag = frag;
            }
        for (const pass of tech.passes) if (pass.program === old) pass.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    owned.push(effect);
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const v = original.getProperty(key);
        if (v !== undefined && v !== null) m.setProperty(key, v);
    }
    return m;
}
async function render(opt) {
    if (opt.viewNV !== undefined) {
        cn.setPosition(5 * Math.sqrt(1 - opt.viewNV * opt.viewNV), 0, 5 * opt.viewNV);
        cn.lookAt(cc.Vec3.ZERO);
    }
    const loader = new cc.GLTFLoader({ directGGXMultiscatter: opt.quality === true });
    if (opt.normal)
        loader.register(() => ({
            name: 'owned_aniso_normal',
            resolveTextureSource: async () => ({
                data: new Uint8Array(Array.from({ length: 16 }, () => [158, 105, 250, 255]).flat()),
                mimeType: 'image/ktx2-decoded',
                width: 4,
                height: 4,
                format: cc.gfx.Format.RGBA8,
                compressed: false,
            }),
        }));
    const asset = await loader.parseAsync(makeGLB(opt));
    owned.push(asset);
    const inst = asset.instantiate();
    scene.addChild(inst.root);
    const renderer = inst.root.getComponentInChildren(cc.MeshRenderer),
        material = asset.materials[0];
    if (!renderer) throw Error('missing real glTF primitive');
    const frame = async () => {
        await clock.step(1 / 60);
        await clock.step(1 / 60);
        return center();
    };
    try {
        const lit = await frame(),
            row = { ...opt, lit, effect: material.effectAsset.name };
        if (opt.quality) {
            renderer.setMaterial(debugMaterial(material, 'energy'), 0);
            row.energy = await frame();
            row.reference = independentEss(opt.viewNV, opt.rough * opt.rough);
            row.relative = Math.abs(row.energy[0] - row.reference) / row.reference;
            row.whiteEnergy = row.reference * row.energy[1];
            if (opt.coat) {
                renderer.setMaterial(debugMaterial(material, 'coat'), 0);
                row.coatLayer = await frame();
                const v = [0, 0, 1],
                    h = normalize(add(v, L)),
                    f = 0.04 + 0.96 * (1 - dot(v, h)) ** 5,
                    ess = independentEss(1, 0.6 * 0.6);
                row.coatAttenuationReference = 1 - f * (1 + f * (1 / ess - 1));
                row.coatAttenuationActual = row.coatLayer[0] / row.coatLayer[1];
            }

            return row;
        }
        if (opt.strength === null || opt.strength === 0) return row;
        for (const kind of ['lobe', 'T', 'B', 'N']) {
            renderer.setMaterial(debugMaterial(material, kind), 0);
            row[kind] = await frame();
        }
        const wanted = oracle(
            opt.rough,
            opt.strength,
            opt.rotation,
            opt.axis,
            opt.normal ? normalize([(2 * 158) / 255 - 1, (2 * 105) / 255 - 1, (2 * 250) / 255 - 1]) : N,
            opt.sign ?? 1,
        );
        row.oracle = wanted;
        row.relative = Math.abs(row.lobe[0] - wanted.brdf) / Math.max(0.00001, wanted.brdf);
        row.tError = Math.hypot(...row.T.slice(0, 3).map((v, i) => v - wanted.T[i]));
        row.bError = Math.hypot(...row.B.slice(0, 3).map((v, i) => v - wanted.B[i]));
        return row;
    } finally {
        inst.dispose();
    }
}
function independentEss(v, alpha) {
    const N = 65536,
        vx = Math.sqrt(1 - v * v);
    let sum = 0;
    function radical(i) {
        let f = 0.5,
            p = 0;
        while (i) {
            p += (i & 1) * f;
            i >>>= 1;
            f *= 0.5;
        }
        return p;
    }
    for (let i = 0; i < N; i++) {
        const u = (i + 0.5) / N,
            phi = 2 * Math.PI * radical(i),
            ct = Math.sqrt((1 - u) / (1 + (alpha * alpha - 1) * u)),
            st = Math.sqrt(Math.max(0, 1 - ct * ct)),
            hx = st * Math.cos(phi),
            hy = st * Math.sin(phi),
            vh = v * ct + vx * hx,
            lz = 2 * vh * ct - v;
        if (lz <= 0 || vh <= 0) continue;
        const lx = 2 * vh * hx - vx,
            ly = 2 * vh * hy;
        const vis = 0.5 / (lz * Math.hypot(alpha * vx, 0, v) + v * Math.hypot(alpha * lx, alpha * ly, lz));
        sum += (vis * lz * 4 * vh) / ct;
    }
    return sum / N;
}
const energyConfigs = [];
for (const viewNV of [0.1, 0.6, 1])
    for (const rough of [0.2, 0.6, 1])
        energyConfigs.push({
            name: 'white ' + viewNV + '/' + rough,
            axis: [1, 0, 0],
            rough,
            strength: null,
            rotation: 0,
            quality: true,
            viewNV,
        });
energyConfigs.push({
    name: 'dielectric',
    axis: [1, 0, 0],
    rough: 1,
    strength: null,
    rotation: 0,
    quality: true,
    viewNV: 1,
    metallic: 0,
});
energyConfigs.push({
    name: 'white+clearcoat',
    axis: [1, 0, 0],
    rough: 1,
    strength: null,
    rotation: 0,
    quality: true,
    viewNV: 1,
    coat: true,
});
const configs = [
    { name: 'X tangent', axis: [1, 0, 0], rough: 0.42, strength: 0.8, rotation: 0 },
    { name: 'Y tangent', axis: [0, 1, 0], rough: 0.42, strength: 0.8, rotation: 0 },
    { name: 'X rotated 90', axis: [1, 0, 0], rough: 0.42, strength: 0.8, rotation: Math.PI / 2 },
    { name: 'X rotated 33', axis: [1, 0, 0], rough: 0.42, strength: 0.8, rotation: 0.57 },
    { name: 'X handedness -1 rotated33', axis: [1, 0, 0], sign: -1, rough: 0.42, strength: 0.8, rotation: 0.57 },
    { name: 'rough 0.75', axis: [1, 0, 0], rough: 0.75, strength: 0.8, rotation: 0 },
    { name: 'normal map asymmetric', axis: [1, 0, 0], rough: 0.42, strength: 0.8, rotation: 0, normal: true },
    { name: 'explicit zero', axis: [1, 0, 0], rough: 0.42, strength: 0, rotation: 0 },
    { name: 'no extension', axis: [1, 0, 0], rough: 0.42, strength: null, rotation: 0 },
];
const rows = [];
try {
    for (const opt of new URL(location.href).searchParams.has('energy') ? energyConfigs : configs)
        rows.push(await render(opt));
    window.anisoReceipt = { backend, N, V, L, H, rows };
} catch (e) {
    window.anisoError = e.stack || String(e);
    window.anisoReceipt = { backend, rows, failed: true };
} finally {
    clock.end();
    for (const r of owned.reverse()) r.destroy();
    target.destroy();
    await app.close();
}
