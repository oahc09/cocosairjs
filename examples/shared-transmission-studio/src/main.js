import * as cc from '/build/cocosair.module.js';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';

const $ = (id) => document.getElementById(id),
    args = new URL(location.href).searchParams;
const custom = args.get('pipeline') === 'custom';
const backend = args.get('backend') || 'webgl2';
const report = (text) => ($('status').textContent = text);
let registration;
if (backend !== 'webgl2') {
    report(
        'NOT SUPPORTED: scene-colour transmission requires native WebGL2 immediate submission. No fallback is rendered.',
    );
    for (const control of document.querySelectorAll('fieldset input,fieldset select,fieldset button'))
        control.disabled = true;
    window.studio = { unsupported: true, backend };
} else {
    if (custom) {
        const effects = await (
            await fetch(new URL('../../shared/custom-pipeline/custom-effects.json', import.meta.url))
        ).json();
        cc.settings.overrideSettings('rendering', 'customPipeline', true);
        cc.settings.overrideSettings(
            'rendering',
            'effectSettingsPath',
            new URL('../../shared/custom-pipeline/custom-layout.bin', import.meta.url).href,
        );
        cc.macro.CUSTOM_PIPELINE_NAME = 'Custom';
        registration = () => {
            for (const data of effects) Object.assign(new cc.EffectAsset(), data).onLoaded();
        };
        cc.game.onPreProjectInitDelegate.add(registration);
    }
    let app;
    try {
        app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgl2', pixelRatioCap: 1 });
    } finally {
        if (registration) cc.game.onPreProjectInitDelegate.remove(registration);
    }
    if (!app.canvas.getContext('webgl2') || cc.director.root.usesCustomPipeline !== custom)
        throw Error('Native pipeline unavailable');
    const scene = new cc.Scene('Shared transmission studio'),
        device = cc.director.root.device;
    const A = 1 << 11,
        B = 1 << 12,
        common = cc.Layers.Enum.DEFAULT;
    const resources = [],
        materialInstances = [],
        retiredTargets = [],
        extras = [];
    const makeCamera = (name, x, layer, priority, width = 288, height = 192) => {
        const node = new cc.Node(name);
        scene.addChild(node);
        node.setPosition(x, 0, 6);
        node.lookAt(new cc.Vec3(x, 0, 0));
        const camera = node.addComponent(cc.Camera);
        camera.projection = cc.Camera.ProjectionType.PERSPECTIVE;
        camera.fov = 55;
        camera.near = 0.1;
        camera.far = 30;
        camera.visibility = common | layer;
        camera.priority = priority;
        camera.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
        camera.clearColor = new cc.Color(10, 18, 25, 255);
        const rt = new cc.RenderTexture();
        rt.reset({ width, height });
        camera.targetTexture = rt;
        resources.push(rt);
        return { node, camera, rt, visibility: camera.visibility };
    };
    const a = makeCamera('Jade main camera', 0, A, 0),
        b = makeCamera('Ultramarine main camera', 0.35, B, 4);
    const spare = makeCamera('Spare jade camera', -0.35, A, 8);
    spare.camera.enabled = false;
    const cube = cc.utils.createMesh(cc.primitives.box());
    resources.push(cube);
    function block(name, layer, x, y, z, sx, sy, sz, color) {
        const node = new cc.Node(name);
        scene.addChild(node);
        node.layer = layer;
        node.setPosition(x, y, z);
        node.setScale(sx, sy, sz);
        const r = node.addComponent(cc.MeshRenderer);
        r.mesh = cube;
        const mat = new cc.Material();
        mat.initialize({ effectName: 'builtin-unlit' });
        mat.setProperty('mainColor', new cc.Color(...color, 255));
        r.setMaterial(mat, 0);
        resources.push(mat);
    }
    for (const [layer, palette] of [
        [
            A,
            [
                [9, 66, 71],
                [39, 153, 143],
                [129, 212, 180],
                [242, 190, 93],
            ],
        ],
        [
            B,
            [
                [22, 37, 92],
                [59, 102, 185],
                [132, 183, 239],
                [224, 141, 121],
            ],
        ],
    ]) {
        block('Back wall', layer, 0, 0, -1.1, 20, 20, 0.1, palette[0]);
        for (let i = 0; i < 7; i++)
            block('Coloured vertical fin', layer, -6 + 2 * i, 0, -0.97, 0.65, 14, 0.08, palette[1 + (i % 3)]);
        for (let i = 0; i < 5; i++) block('Slatted horizon', layer, 0, -4 + 2 * i, -0.875, 20, 0.11, 0.05, palette[2]);
        block('Upper arch', layer, 0, 1.65, -0.74, 5.5, 0.33, 0.1, palette[3]);
        block('Lower arch', layer, 0, -1.65, -0.74, 5.5, 0.33, 0.1, palette[3]);
    }
    function capture(name, view) {
        const node = new cc.Node(name);
        node.active = false;
        scene.addChild(node);
        const cap = node.addComponent(cc.AirTransmissionCapture);
        cap.mainCamera = view.camera;
        node.active = true;
        return cap;
    }
    const ca = capture('Jade capture', a),
        cb = capture('Ultramarine capture', b);
    app.run(scene);
    const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
    clock.begin();
    const step = async () => {
        await clock.step();
        await clock.step();
        await clock.step();
    };
    // Original authored glTF geometry. One shared glass template; an additional mixed
    // renderer shows the per-slot OPAQUE, MASK, BLEND and transmission contract.
    function gltf(mixed) {
        const bytes = [],
            bufferViews = [],
            accessors = [];
        function add(values, kind, type, count, min, max) {
            const binary = new Uint8Array(
                kind === 'f' ? new Float32Array(values).buffer : new Uint16Array(values).buffer,
            );
            while (bytes.length % 4) bytes.push(0);
            const byteOffset = bytes.length;
            bytes.push(...binary);
            const view = bufferViews.push({ buffer: 0, byteOffset, byteLength: binary.length }) - 1;
            const row = { bufferView: view, componentType: kind === 'f' ? 5126 : 5123, count, type };
            if (min) row.min = min;
            if (max) row.max = max;
            return accessors.push(row) - 1;
        }
        function quad(x, y, w, h, slot, z = 0, nx = 0.22) {
            const l = x - w / 2,
                r = x + w / 2,
                b = y - h / 2,
                t = y + h / 2,
                nz = Math.sqrt(1 - nx * nx);
            return {
                attributes: {
                    POSITION: add([l, b, z, r, b, z, l, t, z, r, t, z], 'f', 'VEC3', 4, [l, b, z], [r, t, z]),
                    NORMAL: add([nx, 0, nz, -nx, 0, nz, nx, 0, nz, -nx, 0, nz], 'f', 'VEC3', 4),
                    TEXCOORD_0: add([0, 0, 1, 0, 0, 1, 1, 1], 'f', 'VEC2', 4),
                },
                indices: add([0, 1, 2, 2, 1, 3], 'u', 'SCALAR', 6, [0], [3]),
                material: slot,
            };
        }
        const materials = [
            {
                name: 'Optical glass',
                alphaMode: 'OPAQUE',
                pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.03 },
                extensions: {
                    KHR_materials_transmission: { transmissionFactor: 1 },
                    KHR_materials_ior: { ior: 1.5 },
                    KHR_materials_volume: {
                        thicknessFactor: 0.3,
                        attenuationDistance: 4,
                        attenuationColor: [0.85, 0.98, 1],
                    },
                },
            },
            ...[
                [[0.025, 0.9, 0.035, 1], 'OPAQUE'],
                [[0.95, 0.78, 0.055, 1], 'MASK'],
                [[1, 0.02, 0.02, 0.15], 'MASK'],
                [[0.98, 0.012, 0.72, 0.8], 'BLEND'],
            ].map(([baseColorFactor, alphaMode], i) => ({
                name: ['Opaque green', 'Cutout surviving', 'Cutout discarded', 'Alpha blend magenta'][i],
                alphaMode,
                ...(alphaMode === 'MASK' ? { alphaCutoff: 0.5 } : {}),
                pbrMetallicRoughness: { baseColorFactor, metallicFactor: 0, roughnessFactor: 1 },
                extensions: { KHR_materials_unlit: {} },
            })),
        ];
        const primitives = mixed
            ? [
                  quad(-1.8, -2.02, 0.7, 0.38, 1, 0.22, 0),
                  quad(-0.9, -2.02, 0.7, 0.38, 2, 0.22, 0),
                  quad(0, -2.02, 0.7, 0.38, 3, 0.22, 0),
                  quad(0.9, -2.02, 0.7, 0.38, 4, 0.22, 0),
                  quad(1.8, -2.02, 0.7, 0.38, 0, 0.22),
              ]
            : [quad(0, 0, 1.1, 1.25, 0)];
        return JSON.stringify({
            asset: { version: '2.0' },
            extensionsUsed: [
                'KHR_materials_unlit',
                'KHR_materials_transmission',
                'KHR_materials_ior',
                'KHR_materials_volume',
            ],
            extensionsRequired: ['KHR_materials_transmission'],
            buffers: [
                {
                    byteLength: bytes.length,
                    uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes)),
                },
            ],
            bufferViews,
            accessors,
            materials,
            meshes: [{ primitives }],
            nodes: [{ mesh: 0 }],
            scenes: [{ nodes: [0] }],
            scene: 0,
        });
    }
    let asset, mixedAsset, external, mixed, mixedR, mixedGlass, templateOptics, templateTexture;
    const originalOptics = new cc.Vec4(0, 0.8, 1.2, 1.4);
    async function acquireGlass() {
        asset = await new cc.GLTFLoader().parseAsync(gltf(false), location.href);
        mixedAsset = await new cc.GLTFLoader().parseAsync(gltf(true), location.href);
        templateOptics = JSON.stringify(asset.materials[0].getProperty('airTransmission'));
        templateTexture = asset.materials[0].getProperty('cc_sceneColorTex');
        external = new cc.Texture2D();
        external.reset({ width: 1, height: 1, format: cc.Texture2D.PixelFormat.RGBA8888 });
        external.uploadData(new Uint8Array([181, 17, 73, 255]));
        mixed = mixedAsset.instantiate();
        scene.addChild(mixed.root);
        mixedR = mixed.root.getComponentsInChildren(cc.MeshRenderer)[0];
        mixedR.visibility = 0;
        mixedGlass = mixedR.getMaterialInstance(4);
        track(mixedGlass);
    }
    function track(mat) {
        mat.setProperty('cc_sceneColorTex', external);
        mat.setProperty('airSceneColorInfo', new cc.Vec4(1, 1, 1, 1));
        mat.setProperty('airTransmissionOptics', originalOptics);
    }
    await acquireGlass();
    function enabled(cap, on) {
        cap.enabled = on;
    }
    function populate(count) {
        enabled(ca, false);
        enabled(cb, false);
        while (extras.length) extras.pop().instance.dispose();
        materialInstances.length = 0;
        const cols = count === 10 ? 5 : 10,
            rows = count / cols,
            scale = count === 10 ? 0.78 : 0.34;
        for (let i = 0; i < count; i++) {
            const instance = asset.instantiate();
            instance.root.setPosition(
                ((i % cols) / (cols - 1) - 0.5) * 5.1,
                (Math.floor(i / cols) / (rows - 1) - 0.5) * 2.8,
                0,
            );
            instance.root.setScale(scale, scale, scale);
            scene.addChild(instance.root);
            const renderer = instance.root.getComponentsInChildren(cc.MeshRenderer)[0];
            renderer.visibility = 0;
            const mat = renderer.getMaterialInstance(0);
            track(mat);
            materialInstances.push(mat);
            extras.push({ instance, renderer });
        }
        enabled(ca, $('capture-a').checked);
        enabled(cb, $('capture-b').checked);
    }
    const digest = async (raw) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), (v) =>
            v.toString(16).padStart(2, '0'),
        ).join('');
    const vector = (v) => v && [v.x, v.y, v.z, v.w];
    let currentA = a,
        closed = false,
        queue = Promise.resolve(),
        last,
        lastDuplicate = null;
    function renderReadback(id, rt) {
        const canvas = $(id),
            ctx = canvas.getContext('2d');
        if (!rt?.isValid) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            return null;
        }
        const raw = rt.readPixels(),
            w = rt.width,
            h = rt.height;
        if (!raw) throw Error('No actual readback ' + id);
        canvas.width = w;
        canvas.height = h;
        const image = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++) image.data.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
        ctx.putImageData(image, 0, 0);
        return { raw, w, h };
    }
    const pixel = (raw, w, x, y) => Array.from(raw.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
    async function view(id, v, cap) {
        const main = renderReadback(id + '-main', v.rt),
            captured = renderReadback(id + '-capture', cap.enabledInHierarchy ? cap.sceneColor : null);
        let different = 0;
        if (captured && captured.raw.length === main.raw.length)
            for (let i = 0; i < main.raw.length; i += 4)
                if (
                    Math.abs(main.raw[i] - captured.raw[i]) +
                        Math.abs(main.raw[i + 1] - captured.raw[i + 1]) +
                        Math.abs(main.raw[i + 2] - captured.raw[i + 2]) >
                    20
                )
                    different++;
        function colors(p) {
            let green = 0,
                yellow = 0,
                red = 0,
                magenta = 0;
            for (let i = 0; i < p.raw.length; i += 4) {
                const [r, g, b] = p.raw.subarray(i, i + 3);
                if (g > 150 && r < 80 && b < 80) green++;
                if (r > 150 && g > 140 && b < 70) yellow++;
                if (r > 150 && g < 80 && b < 70) red++;
                if (r > 150 && g < 80 && b > 130) magenta++;
            }
            return { green, yellow, red, magenta };
        }
        return {
            extent: [main.w, main.h],
            captureExtent: captured ? [captured.w, captured.h] : null,
            mainHash: await digest(main.raw),
            captureHash: captured ? await digest(captured.raw) : null,
            different,
            mainColors: colors(main),
            captureColors: captured ? colors(captured) : null,
            center: pixel(main.raw, main.w, Math.floor(main.w / 2), Math.floor(main.h / 2)),
            visibility: v.camera.visibility,
        };
    }
    function applyOptics() {
        const mode = $('optics').value;
        for (const mat of materialInstances.concat(mixedGlass)) {
            // The glTF volume is genuine; the public material changes its optical amount.
            const v = mat.getProperty('airTransmission');
            if (v) mat.setProperty('airTransmission', new cc.Vec4(v.x, 1.5, mode === 'clear' ? 0.06 : 0.65, v.w));
        }
    }
    async function refresh() {
        await step();
        const caTarget = ca.sceneColor,
            cbTarget = cb.sceneColor;
        const cameras = scene.getComponentsInChildren(cc.Camera).filter((c) => c.enabledInHierarchy);
        const live = materialInstances.concat(mixedGlass);
        last = {
            pipeline: custom ? 'Custom' : 'Legacy',
            count: extras.length,
            a: await view('a', currentA, ca),
            b: await view('b', b, cb),
            sceneMainCameras: cameras.filter((c) => [a.camera, b.camera, spare.camera].includes(c)).length,
            captureCameras: cameras.filter(
                (c) => c.targetTexture && (c.targetTexture === caTarget || c.targetTexture === cbTarget),
            ).length,
            uniqueTargets:
                ca.enabledInHierarchy && cb.enabledInHierarchy && !!caTarget && !!cbTarget && caTarget !== cbTarget,
            cachedDisabledTargets: [ca, cb].filter((c) => !c.enabledInHierarchy && c.sceneColor?.isValid).length,
            drawCalls: device.numDrawCalls,
            authoredShared: extras.every((x) => x.renderer.sharedMaterials[0] === asset.materials[0]),
            untouchedTemplate:
                templateOptics === JSON.stringify(asset.materials[0].getProperty('airTransmission')) &&
                templateTexture === asset.materials[0].getProperty('cc_sceneColorTex'),
            distinctLive: new Set(materialInstances).size,
            mixedSlots: mixedR.sharedMaterials.length,
            materialBindings: live.map((mat) => ({
                a: mat.getProperty('cc_sceneColorTex') === ca.sampledSceneColor,
                b: mat.getProperty('cc_sceneColorTex') === cb.sampledSceneColor,
                external: mat.getProperty('cc_sceneColorTex') === external,
                info: vector(mat.getProperty('airSceneColorInfo')),
                optics: vector(mat.getProperty('airTransmissionOptics')),
            })),
            mixedLayer: mixedR.node.layer,
            sourceLayer: common,
            duplicate: lastDuplicate,
            retired: retiredTargets.map((t) => !t.isValid),
            aCamera: currentA.node.name,
        };
        report(
            last.pipeline +
                ' / ' +
                last.count +
                ' shared glass instances + 1 mixed renderer\nNative main cameras ' +
                last.sceneMainCameras +
                ' · capture cameras ' +
                last.captureCameras +
                ' · draw calls ' +
                last.drawCalls +
                '\nA / B distinct target: ' +
                last.uniqueTargets +
                ' · Live material instances: ' +
                last.distinctLive +
                '\n' +
                (lastDuplicate || '') +
                '\nChanged pixels from capture: A ' +
                last.a.different +
                ' · B ' +
                last.b.different,
        );
        return last;
    }
    const schedule = (fn) => {
        queue = queue
            .then(async () => {
                if (closed) return;
                await fn();
                if (!closed) await refresh();
            })
            .catch((e) => {
                window.studioError = e.stack;
                report(String(e));
                throw e;
            });
        return queue;
    };
    function bindA(v) {
        if (ca.sceneColor) retiredTargets.push(ca.sceneColor);
        ca.mainCamera = null;
        currentA.camera.enabled = false;
        currentA = v;
        v.camera.enabled = true;
        ca.mainCamera = v.camera;
    }
    $('count').onchange = () =>
        schedule(() => {
            populate(Number($('count').value));
            applyOptics();
        });
    $('capture-a').onchange = () => schedule(() => enabled(ca, $('capture-a').checked));
    $('capture-b').onchange = () => schedule(() => enabled(cb, $('capture-b').checked));
    $('optics').onchange = () => schedule(applyOptics);
    $('resize').onclick = () =>
        schedule(() => b.rt.resize(b.rt.width === 288 ? 336 : 288, b.rt.height === 192 ? 216 : 192));
    $('rebind').onclick = () => schedule(() => bindA(currentA === a ? spare : a));
    $('duplicate').onclick = () =>
        schedule(() => {
            try {
                ca.mainCamera = b.camera;
                lastDuplicate = 'ERROR: duplicate accepted';
            } catch (e) {
                lastDuplicate = String(e);
            }
        });
    $('reset').onclick = () =>
        schedule(() => {
            if (currentA !== a) bindA(a);
            b.rt.resize(288, 192);
            $('count').value = '10';
            $('optics').value = 'clear';
            $('capture-a').checked = $('capture-b').checked = true;
            lastDuplicate = null;
            populate(10);
            applyOptics();
        });
    async function dispose() {
        if (closed) return;
        enabled(ca, false);
        enabled(cb, false);
        await step();
        const restoration = materialInstances
            .concat(mixedGlass)
            .every(
                (mat) =>
                    mat.getProperty('cc_sceneColorTex') === external &&
                    vector(mat.getProperty('airSceneColorInfo')).every((v) => v === 1) &&
                    vector(mat.getProperty('airTransmissionOptics')).every((n, i) => n === vector(originalOptics)[i]),
            );
        for (const cap of [ca, cb]) {
            if (cap.sceneColor) retiredTargets.push(cap.sceneColor);
            cap.mainCamera = null;
        }
        await step();
        clock.end();
        extras.forEach((x) => x.instance.dispose());
        mixed.dispose();
        asset.destroy();
        mixedAsset.destroy();
        external.destroy();
        for (const resource of resources) resource.destroy();
        await app.close();
        closed = true;
        window.studio.closed = {
            restoration,
            retired: retiredTargets.every((t) => !t.isValid),
            retiredCount: retiredTargets.length,
            remainingSceneValid: scene.isValid,
        };
        report('Retired native scene; external binding restored before destroying every owner.');
    }
    // §25 retires the actual shareable glass resources and capture targets on
    // a healthy device while the backdrop/cameras remain available for settling.
    function heldGlass() {
        if (!asset?.isValid || closed) return [];
        const oldAsset = asset,
            oldMixedAsset = mixedAsset;
        const owned = [
            { name: 'shared glTF asset', ref: oldAsset, released: () => !oldAsset.isValid && oldAsset.refCount === 0 },
            {
                name: 'mixed glTF asset',
                ref: oldMixedAsset,
                released: () => !oldMixedAsset.isValid && oldMixedAsset.refCount === 0,
            },
            { name: 'external texture', ref: external },
            { name: 'mixed root', ref: mixed.root },
        ];
        for (const [name, cap] of [
            ['A scene color', ca],
            ['B scene color', cb],
        ])
            if (cap.sceneColor?.isValid) owned.push({ name, ref: cap.sceneColor });
        for (const [i, item] of extras.entries()) owned.push({ name: 'panel root ' + i, ref: item.instance.root });
        for (const [name, src] of [
            ['panel', oldAsset],
            ['mixed', oldMixedAsset],
        ]) {
            for (const [i, ref] of src.meshes.entries()) owned.push({ name: name + ' mesh ' + i, ref });
            for (const [i, ref] of src.materials.entries()) owned.push({ name: name + ' material ' + i, ref });
        }
        for (const [i, ref] of materialInstances.concat(mixedGlass).entries())
            owned.push({ name: 'private glass material ' + i, ref, released: () => ref.passes.length === 0 });
        return owned;
    }
    installAssetLifecycle({
        label: 'shared-transmission-studio',
        hold: heldGlass,
        release: () => {
            enabled(ca, false);
            enabled(cb, false);
            // Both capture owners restore borrowed binding state before the real
            // main-camera teardown destroys its render texture.
            const restored = materialInstances
                .concat(mixedGlass)
                .every(
                    (mat) =>
                        mat.getProperty('cc_sceneColorTex') === external &&
                        vector(mat.getProperty('airSceneColorInfo')).every((v) => v === 1),
                );
            if (!restored) throw Error('External glass binding did not restore before retirement');
            for (const cap of [ca, cb]) {
                if (cap.sceneColor) retiredTargets.push(cap.sceneColor);
                cap.mainCamera = null;
            }
            for (const item of extras) item.instance.root.removeFromParent();
            mixed.root.removeFromParent();
            for (const ref of materialInstances.concat(mixedGlass)) ref.destroy();
            for (const item of extras) item.instance.dispose();
            mixed.dispose();
            asset.destroy();
            mixedAsset.destroy();
            external.destroy();
            extras.length = materialInstances.length = 0;
        },
        reacquire: async () => {
            ca.mainCamera = currentA.camera;
            cb.mainCamera = b.camera;
            // Transmission asset loading requires an armed capture; preserve
            // the user's enabled choices after the real source is reloaded.
            enabled(ca, true);
            await acquireGlass();
            populate(Number($('count').value));
            applyOptics();
            return heldGlass();
        },
    });
    const realLifecycle = window.__lifecycle;
    let lifecycleRun;
    window.__lifecycle = () => {
        if (lifecycleRun) return lifecycleRun;
        lifecycleRun = queue.then(async () => {
            if (closed) throw Error('Scene already retired');
            clock.end();
            try {
                return await realLifecycle();
            } finally {
                clock.begin();
                await refresh();
            }
        });
        queue = lifecycleRun;
        return lifecycleRun;
    };
    $('lifecycle').onclick = async () => {
        $('lifecycle').disabled = true;
        try {
            const receipt = await window.__lifecycle();
            $('lifecycle').textContent =
                receipt.released && receipt.reloaded && !receipt.errors.length
                    ? 'Rebuilt ' + receipt.held + ' resources'
                    : 'Lifecycle failed';
        } catch (error) {
            window.studioError = String(error);
            report(String(error));
        }
    };
    $('close').onclick = () => schedule(dispose);
    addEventListener(
        'pagehide',
        () => {
            if (!closed) void dispose();
        },
        { once: true },
    );
    window.studio = { snapshot: () => last, settled: () => queue, closed: null };
    populate(Number($('count').value));
    applyOptics();
    await refresh();
}
