import * as cc from '/build/cocosair.module.js';
const backend = new URL(location.href).searchParams.get('backend') || 'webgpu';
const app = await cc.createAirApp({ canvas: document.querySelector('canvas'), renderer: backend });
const dev = cc.director.root.device,
    scene = new cc.Scene('Independent uniform white IBL furnace'),
    cn = new cc.Node('Camera');
scene.globals.skybox.useHDR = false;
scene.globals.ambient.skyIllum = 1;
scene.globals.ambient.skyColor = new cc.Vec4(1, 1, 1, 1);
scene.globals.ambient.groundAlbedo = new cc.Vec4(1, 1, 1, 1);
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
light.addComponent(cc.DirectionalLight).illuminance = 0;
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const fixture = await (await fetch('/fixture/plane.gltf')).json();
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

const images = [],
    cubes = [];
function cube(value) {
    const c = new cc.TextureCube('Uniform ' + value + ' cubemap');
    c.isRGBE = false;
    c.setMipFilter(cc.TextureCube.Filter.NONE);
    const mip = {};
    for (const side of ['right', 'left', 'top', 'bottom', 'front', 'back']) {
        const image = new cc.ImageAsset({
            _data: new Uint8Array([value, value, value, 255]),
            _compressed: false,
            width: 1,
            height: 1,
            format: cc.TextureCube.PixelFormat.RGBA8888,
        });
        images.push(image);
        mip[side] = image;
    }
    c.mipmaps = [mip];
    c.setFilters(cc.TextureCube.Filter.NEAREST, cc.TextureCube.Filter.NEAREST);
    cubes.push(c);
    return c;
}
const white = cube(255),
    black = cube(0);
scene.globals.skybox.envmap = white;
scene.globals.skybox.enabled = false;
scene.globals.skybox.envLightingType = 1;
scene.globals.ambient.skyIllum = 1;
scene.globals.ambient.skyColor = new cc.Vec4(1, 1, 1, 1);
scene.globals.ambient.groundAlbedo = new cc.Vec4(1, 1, 1, 1);
function documentFor(aniso) {
    const doc = JSON.parse(JSON.stringify(fixture));
    delete doc.materials[0].normalTexture;
    delete doc.materials[0].extensions;
    delete doc.textures;
    delete doc.images;
    delete doc.samplers;
    delete doc.extensionsUsed;
    delete doc.extensionsRequired;
    doc.materials[0].pbrMetallicRoughness = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: 0.6 };
    if (aniso) {
        const name = 'KHR_materials_anisotropy';
        doc.extensionsUsed = [name];
        doc.extensionsRequired = [name];
        doc.materials[0].extensions = { [name]: { anisotropyStrength: 0.65, anisotropyRotation: 0 } };
    }
    return JSON.stringify(doc);
}
const owned = [];
async function nativeVariant(quality, aniso, ibl) {
    const loader = new cc.GLTFLoader({ directGGXMultiscatter: quality, ...(ibl ? { iblGGXMultiscatter: true } : {}) });
    const asset = await loader.parseAsync(documentFor(aniso));
    owned.push(asset);
    const inst = asset.instantiate();
    scene.addChild(inst.root);
    const renderer = inst.root.getComponentInChildren(cc.MeshRenderer),
        m = asset.materials[0];
    return { inst, renderer, m };
}
async function frame() {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    if (dev.gl) dev.gl.finish();
    else await dev.nativeDevice.queue.onSubmittedWorkDone();
    return center();
}
let seq = 0;
function rawVariant(original, observeAB = false) {
    // Diagnostic only: retain loaded effect, existing shaders, material properties and
    // shading functions verbatim; bypass only final CCFragOutput output transfer.
    const effect = new cc.EffectAsset(),
        parent = original.effectAsset;
    effect.name = 'white-furnace-linear-witness-' + ++seq;
    effect.shaders = JSON.parse(JSON.stringify(parent.shaders));
    const tech = JSON.parse(JSON.stringify(parent.techniques[0]));
    for (const sh of effect.shaders) {
        const old = sh.name;
        sh.name = effect.name + '|' + old;
        sh.hash = (sh.hash ^ 0x144aa171 ^ seq) >>> 0;
        for (const language of ['glsl1', 'glsl3', 'glsl4']) {
            if (!sh[language]) continue;
            const orig = sh[language].frag;
            if (!observeAB) {
                sh[language].frag = orig.replace(/CCFragOutput\(color\)/g, 'color');
                continue;
            }
            const local = 'vec2 airIBLAB=airGGXDirectionalAB(abs(dot(N,V)),airIBLAlpha);';
            if (!orig.includes(local)) continue;
            const head = 'vec4 CCStandardShadingBase (StandardSurface s, vec4 shadowPos) {';
            if (!orig.includes(head)) throw Error('AB source witness anchor missing');
            sh[language].frag = orig
                .replace(head, 'vec4 airABWitness=vec4(0.0);\n' + head)
                .replace(local, local + '\nairABWitness=vec4(airIBLAB,airIBLAlpha,abs(dot(N,V)));')
                .replace(/CCFragOutput\(color\)/g, 'airABWitness');
        }
        for (const pass of tech.passes) if (pass.program === old) pass.program = sh.name;
    }
    effect.techniques = [tech];
    effect.onLoaded();
    const m = new cc.Material();
    m.initialize({ effectAsset: effect, defines: { ...original.passes[0].defines } });
    owned.push(effect, m);
    for (const key of Object.keys(tech.passes[0].properties || {})) {
        const v = original.getProperty(key);
        if (v !== undefined && v !== null) m.setProperty(key, v);
    }
    return m;
}
const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function view(nv, az) {
    const a = (az * Math.PI) / 180,
        r = 5 * Math.sqrt(1 - nv * nv);
    cn.setPosition(r * Math.cos(a), r * Math.sin(a), 5 * nv);
    cn.lookAt(cc.Vec3.ZERO);
}
function setCase(m, rough, metal) {
    m.setProperty('pbrParams', new cc.Vec4(1, rough, metal, 0.5));
}
const candidate = new URL(location.href).searchParams.has('ibl');
const observeAB = new URL(location.href).searchParams.has('ab');
const rows = [],
    controls = [],
    calibration = [],
    abWitness = [];
try {
    for (const ibl of candidate ? [false, true] : [false])
        for (const quality of [false, true])
            for (const aniso of [false, true]) {
                const { inst, renderer, m } = await nativeVariant(quality, aniso, ibl);
                const raw = rawVariant(m);
                const set = (r, k) => {
                    setCase(m, r, k);
                    setCase(raw, r, k);
                };
                scene.globals.ambient.skyIllum = 0;
                m.setProperty('emissive', new cc.Vec4(0.25, 0.5, 0.75, 1));
                raw.setProperty('emissive', new cc.Vec4(0.25, 0.5, 0.75, 1));
                view(1, 0);
                renderer.setSharedMaterial(m, 0);
                const stored = await frame();
                renderer.setSharedMaterial(raw, 0);
                const linear = await frame();
                const err = (x, y) => Math.max(...x.slice(0, 3).map((v, i) => Math.abs(v - y[i]))),
                    ref = [0.25, 0.5, 0.75];
                const linearError = err(stored, ref),
                    srgbError = err(stored.map(srgbDecode), ref);
                // Legacy gamma.chunk implements sqrt, not the IEC sRGB transfer.
                const gamma2Error = err(
                    stored.map((v) => v * v),
                    ref,
                );
                const transfer = linearError < gamma2Error ? 'linear' : 'legacy-gamma2';
                calibration.push({
                    ibl,
                    quality,
                    aniso,
                    stored,
                    linear,
                    transfer,
                    linearError,
                    srgbError,
                    gamma2Error,
                });
                if (Math.min(linearError, gamma2Error) > 0.004 || err(linear, ref) > 0.004)
                    throw Error(
                        'Independent emissive output transfer calibration failed ' + JSON.stringify(calibration.at(-1)),
                    );
                m.setProperty('emissive', new cc.Vec4(0, 0, 0, 1));
                raw.setProperty('emissive', new cc.Vec4(0, 0, 0, 1));
                scene.globals.ambient.skyIllum = 1;
                for (const rough of [0.2, 0.6, 1])
                    for (const metal of [0, 0.5, 1])
                        for (const nv of [1, 0.6, 0.2])
                            for (const az of aniso && nv !== 1 ? [0, 90] : [0]) {
                                set(rough, metal);
                                view(nv, az);
                                renderer.setSharedMaterial(m, 0);
                                const native = await frame();
                                renderer.setSharedMaterial(raw, 0);
                                const linear = await frame();
                                const decoded = native
                                    .slice(0, 3)
                                    .map((x) => (transfer === 'legacy-gamma2' ? x * x : x));
                                const pairError = err(decoded, linear);
                                if (pairError > 0.008 || linear[3] < 0.99 || linear.some((x) => !Number.isFinite(x)))
                                    throw Error(
                                        'native/linear witness mismatch ' +
                                            JSON.stringify({ rough, metal, nv, az, native, linear, pairError }),
                                    );
                                rows.push({
                                    ibl,
                                    quality,
                                    aniso,
                                    roughness: rough,
                                    metal,
                                    nv,
                                    az,
                                    anisotropy: aniso ? 0.65 : 0,
                                    stored: native,
                                    linear,
                                    pairError,
                                    defines: {
                                        quality: m.passes[0].defines.USE_AIR_DIRECT_MULTISCATTER === true,
                                        aniso: m.passes[0].defines.USE_AIR_ANISOTROPY === true,
                                        ibl: m.passes[0].defines.USE_AIR_IBL_MULTISCATTER === true,
                                    },
                                });
                            }
                view(0.6, 0);
                set(0.6, 1);
                renderer.setSharedMaterial(raw, 0);
                scene.globals.skybox.envmap = black;
                const blackEnv = await frame();
                scene.globals.skybox.envmap = white;
                const whiteEnv = await frame();
                scene.globals.skybox.envLightingType = 0;
                const disabled = await frame();
                scene.globals.skybox.envLightingType = 1;
                const restored = await frame();
                set(0.6, 0);
                scene.globals.skybox.envLightingType = 0;
                const diffuseOnly = await frame();
                scene.globals.skybox.envLightingType = 1;
                const dielectricWhite = await frame();
                // Independent direct-light control: no environment illumination, compare IBL option off/on at same direct option.
                set(0.6, 1);
                scene.globals.ambient.skyIllum = 0;
                light.getComponent(cc.DirectionalLight).illuminance = 1;
                const directOnly = await frame();
                light.getComponent(cc.DirectionalLight).illuminance = 0;
                scene.globals.ambient.skyIllum = 1;
                controls.push({
                    ibl,
                    quality,
                    aniso,
                    blackEnv,
                    whiteEnv,
                    disabled,
                    restored,
                    diffuseOnly,
                    dielectricWhite,
                    directOnly,
                });

                if (observeAB && ibl && !quality) {
                    const witness = rawVariant(m, true);
                    renderer.setSharedMaterial(witness, 0);
                    for (const roughness of [0.2, 0.6, 1])
                        for (const nv of [1, 0.6, 0.2]) {
                            const az = 0;
                            view(nv, az);
                            setCase(witness, roughness, 1);
                            const rgba = await frame();
                            if (Math.abs(rgba[3] - nv) > 0.003)
                                throw Error(
                                    'AB witness actual view mismatch ' + JSON.stringify({ roughness, nv, rgba }),
                                );
                            abWitness.push({ roughness, nv, az, aniso, rgba });
                        }
                }
                inst.dispose();
                await clock.step();
            }
    window.furnaceResult = {
        backend,
        rows,
        calibration,
        controls,
        abWitness,
        format: 'RGBA16F',
        directIlluminance: light.getComponent(cc.DirectionalLight).illuminance,
        ambientIlluminance: scene.globals.ambient.skyIllum,
        whiteFaces: 6,
        whiteTexel: [255, 255, 255, 255],
        ambientSky: ['x', 'y', 'z'].map((k) => cc.director.root.pipeline.pipelineSceneData.ambient.skyColor[k]),
        ambientGround: ['x', 'y', 'z'].map((k) => cc.director.root.pipeline.pipelineSceneData.ambient.groundAlbedo[k]),
    };
} catch (e) {
    window.furnaceFailure = String(e.stack || e);
    window.furnacePartial = { rows, calibration, controls, abWitness };
    throw e;
} finally {
    for (const x of owned.reverse()) x.destroy();
    camera.targetTexture = null;
    target.destroy();
    scene.globals.skybox.envmap = null;
    cubes.forEach((c) => c.destroy());
    images.forEach((i) => i.destroy());
    clock.end();
    await app.close();
}
window.furnaceReady = true;
