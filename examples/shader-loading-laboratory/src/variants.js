import * as cc from '/build/cocosair.module.js';
import { installAssetLifecycle } from '../../shared/asset-lifecycle.js';
const $ = (id) => document.getElementById(id),
    canvas = $('stage'),
    log = $('status');
const report = (text) => {
    log.textContent = text;
};
const bank = new cc.AssetBank(),
    resources = [],
    variantNodes = [],
    restores = [];
let activeResource,
    activeURL,
    originalRefs = 0;
let gl,
    compileFailure = null,
    currentProgram,
    drawPrograms = new Set(),
    drawCount = 0,
    compileCount = 0,
    linkCount = 0,
    frameOrdinal = 0;
const nativeContext = canvas.getContext;
canvas.getContext = function (type, ...args) {
    const ctx = nativeContext.call(this, type, ...args);
    if (type === 'webgl2' && ctx && !gl) {
        gl = ctx;
        const hook = (name, before) => {
            const fn = gl[name];
            gl[name] = function (...xs) {
                before(...xs);
                return fn.apply(this, xs);
            };
            restores.push(() => (gl[name] = fn));
        };
        const compile = gl.compileShader;
        gl.compileShader = function (shader) {
            compile.call(gl, shader);
            compileCount++;
            if (
                gl.getShaderSource(shader)?.includes('AIR_EX01_NATIVE_BAD') &&
                !gl.getShaderParameter(shader, gl.COMPILE_STATUS)
            )
                compileFailure = gl.getShaderInfoLog(shader);
        };
        restores.push(() => (gl.compileShader = compile));
        hook('linkProgram', () => linkCount++);
        hook('useProgram', (p) => (currentProgram = p));
        for (const method of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'])
            hook(method, () => {
                if (currentProgram) drawPrograms.add(currentProgram);
                drawCount++;
            });
    }
    return ctx;
};
const app = await cc.createAirApp({
    canvas,
    renderer: 'webgl2',
    pixelRatioCap: 1,
    screenMode: 'container',
    container: '#host',
});
if (!gl) throw Error('Native WebGL2 unavailable');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const clock = cc.createStepClock({ stepTimeoutMs: 15000 });
let controller,
    scene,
    closed = false,
    result = null,
    busy = false,
    started = 0,
    gate,
    releaseGate;
const stages = [];
const counts = () => ({ compileCount, linkCount });
const stage = (name, detail = {}) => {
    stages.push({ name, elapsedMs: performance.now() - started, ...detail });
    report(stages.map((s) => s.name + ' · ' + Math.round(s.elapsedMs) + 'ms').join('\n'));
};
const terminal = (p) =>
    p.then(
        (value) => ({ state: 'ready', value }),
        (error) => ({ state: 'failed', error: String(error.message || error), code: error.code }),
    );
const drawReceipt = () => ({
    drawCount,
    programCount: drawPrograms.size,
    linked: [...drawPrograms].every((p) => gl.getProgramParameter(p, gl.LINK_STATUS)),
    error: gl.getError(),
    frameOrdinal,
});
function makeBody(fault) {
    return fault
        ? 'void main(){cc_FragColor=AIR_EX01_NATIVE_BAD;}'
        : `
void main(){
 vec2 xy=v_uv*grid.zw-grid.xy;
 if(any(lessThan(xy,vec2(0.0)))||any(greaterThanEqual(xy,vec2(1.0))))discard;
 float id=0.0;
 ${Array.from({ length: 8 }, (_, i) => '#if FEATURE_' + i + '\nid+=' + Math.pow(2, i).toFixed(1) + ';\n#endif').join('\n')}
 vec3 c=vec3(0.14+mod(id,16.0)*0.046,0.24+floor(id/16.0)*0.045,0.30+mod(id,7.0)*0.083);
 float border=step(.06,min(min(xy.x,xy.y),min(1.0-xy.x,1.0-xy.y)));
 float image=texture(pattern,xy).r;
 cc_FragColor=vec4(mix(vec3(.035,.064,.09),c*(.66+.34*image),border),1.0);
}`;
}
function buildVariants(resource, n, mode) {
    const texture = new cc.Texture2D();
    texture.image = resource;
    resources.push(texture);
    texture.setFilters(cc.Texture2D.Filter.NEAREST, cc.Texture2D.Filter.NEAREST);
    const mesh = cc.utils.createMesh(
        {
            positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
            uvs: [0, 0, 1, 0, 0, 1, 1, 1],
            indices: [0, 1, 2, 2, 1, 3],
        },
        undefined,
        { calculateBounds: true },
    );
    resources.push(mesh);
    const flags = Array.from({ length: 8 }, (_, i) => 'FEATURE_' + i);
    const effect = cc.createAirScreenEffect({
        name: 'shader-loading-lab',
        constants: ['grid'],
        samplers: ['pattern'],
        defines: flags,
        body: makeBody(mode === 'fault'),
    });
    resources.push(effect);
    const cols = n === 20 ? 5 : n === 100 ? 10 : 20,
        rows = n / cols;
    const before = counts(),
        materials = [];
    for (let i = 0; i < (mode === 'fault' ? 1 : n); i++) {
        const mat = new cc.Material();
        resources.push(mat);
        mat.initialize({
            effectAsset: effect,
            defines: Object.fromEntries(flags.map((flag, j) => [flag, Boolean(i & (1 << j))])),
        });
        if (compileFailure) throw Error('NATIVE_SHADER_FAILED: ' + compileFailure);
        mat.setProperty('grid', new cc.Vec4(i % cols, Math.floor(i / cols), cols, rows));
        mat.setProperty('pattern', texture);
        materials.push(mat);
        const node = new cc.Node('Variant ' + i);
        scene.addChild(node);
        variantNodes.push(node);
        const r = node.addComponent(cc.MeshRenderer);
        r.mesh = mesh;
        r.setSharedMaterial(mat, 0);
    }
    // Independent material with identical shader key. It draws the same tile and should
    // not introduce a new native program. This is observed, not inferred from a counter.
    const duplicate = new cc.Material();
    resources.push(duplicate);
    const preDuplicate = counts();
    duplicate.initialize({ effectAsset: effect, defines: Object.fromEntries(flags.map((flag) => [flag, false])) });
    duplicate.setProperty('grid', new cc.Vec4(0, 0, cols, rows));
    duplicate.setProperty('pattern', texture);
    const dn = new cc.Node('Same key');
    scene.addChild(dn);
    variantNodes.push(dn);
    const dr = dn.addComponent(cc.MeshRenderer);
    dr.mesh = mesh;
    dr.setSharedMaterial(duplicate, 0);
    const afterDuplicate = counts();
    return { cols, rows, before, preDuplicate, afterDuplicate };
}

async function run() {
    if (busy || closed) return;
    busy = true;
    $('start').disabled = true;
    $('variants').disabled = true;
    $('mode').disabled = true;
    started = performance.now();
    const mode = $('mode').value,
        n = Number($('variants').value),
        url = new URL('../assets/probe.png', import.meta.url).href + '?mode=' + mode;
    controller = new AbortController();
    const surviving = new AbortController(),
        progressA = [],
        progressB = [];
    let timeout,
        resource,
        first = null;
    try {
        stage('asset requested', { mode, n });
        if (mode === 'slow' || mode === 'timeout') {
            gate = new Promise((resolve) => (releaseGate = resolve));
            $('cancel').disabled = false;
            $('release').disabled = false;
        } else gate = Promise.resolve();
        const a = terminal(
            bank.load(url, { ext: 'png', signal: controller.signal, onProgress: (x, y) => progressA.push([x, y]) }),
        );
        const b = terminal(
            bank.load(url, { ext: 'png', signal: surviving.signal, onProgress: (x, y) => progressB.push([x, y]) }),
        );
        const flight = bank.inFlightCount;
        // The UI hold separates readiness admission from real resource receipt. The acceptance
        // server also delays the actual asset response in slow and timeout scenarios.
        const deadline = mode === 'timeout' ? 300 : 15000;
        const wait = Promise.all([a, b, gate]);
        const race = await Promise.race([
            wait,
            new Promise((resolve) => (timeout = setTimeout(() => resolve('deadline'), deadline))),
        ]);
        clearTimeout(timeout);
        if (race === 'deadline') {
            controller.abort();
            surviving.abort();
            releaseGate?.();
            const actual = await Promise.all([a, b]);
            result = {
                mode,
                n,
                status: 'TIMED_OUT',
                flight,
                assetStates: actual.map((x) => x.state),
                progressA,
                progressB,
                frames: frameOrdinal,
                compileFailure,
                stages,
                bank: { size: bank.size, inFlight: bank.inFlightCount },
            };
            stage('TIMED_OUT · no native scene submitted');
            return;
        }
        const [aResult, bResult] = race;
        if (bResult.state !== 'ready') throw Error(bResult.error);
        resource = bResult.value;
        stage('assets settled', {
            flight,
            a: aResult.state,
            b: bResult.state,
            shared: aResult.value === bResult.value,
            refs: bank.refCount(url, 'png'),
        });
        activeResource = resource;
        activeURL = url;
        originalRefs = bank.refCount(url, 'png');
        scene = new cc.Scene('Variant laboratory');
        const cn = new cc.Node('Variant camera');
        scene.addChild(cn);
        cn.setPosition(0, 0, 5);
        cn.lookAt(new cc.Vec3());
        const cam = cn.addComponent(cc.Camera);
        cam.projection = cc.Camera.ProjectionType.ORTHO;
        cam.orthoHeight = 1;
        cam.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
        cam.clearColor = new cc.Color(0, 255, 0, 255);
        const { cols, rows, before, preDuplicate, afterDuplicate } = buildVariants(resource, n, mode);
        stage('native variant materials initialized', { before, preDuplicate, afterDuplicate });
        cc.director.on(cc.Director.EVENT_AFTER_DRAW, captureFirst);
        drawCount = 0;
        drawPrograms = new Set();
        function captureFirst() {
            if (app.getScene() !== scene) return;
            frameOrdinal++;
            if (frameOrdinal !== 1) return;
            const width = canvas.width,
                height = canvas.height,
                raw = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
            const pixels = [];
            for (let i = 0; i < n; i++) {
                const x = Math.floor((((i % cols) + 0.5) * width) / cols),
                    y = Math.floor(((Math.floor(i / cols) + 0.5) * height) / rows);
                pixels.push({ i, x, y, rgba: Array.from(raw.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)) });
            }
            first = {
                width,
                height,
                pixels,
                cols,
                rows,
                ...drawReceipt(),
                nativeHashPromise: crypto.subtle.digest('SHA-256', raw),
            };
        }
        app.run(scene);
        clock.begin();
        await clock.step();
        cc.director.off(cc.Director.EVENT_AFTER_DRAW, captureFirst);
        if (!first) throw Error('First native submission absent');
        const { nativeHashPromise, ...fields } = first;
        const nativeHash = Array.from(new Uint8Array(await nativeHashPromise), (v) =>
            v.toString(16).padStart(2, '0'),
        ).join('');
        // Exact variant code output at each tile center (the original texture is white there).
        const expected = (i) => [
            Math.round((0.14 + (i % 16) * 0.046) * 255),
            Math.round((0.24 + Math.floor(i / 16) * 0.045) * 255),
            Math.round((0.3 + (i % 7) * 0.083) * 255),
            255,
        ];
        const allTiles = fields.pixels.every((p) => p.rgba.every((v, j) => Math.abs(v - expected(p.i)[j]) <= 3));
        result = {
            mode,
            n,
            status:
                allTiles && fields.programCount === n && fields.linked && fields.error === 0 ? 'SUBMITTED' : 'FAILED',
            first: { ...fields, nativeHash },
            allTiles,
            flight,
            assetStates: [aResult.state, bResult.state],
            shared: aResult.value === bResult.value,
            progressA,
            progressB,
            cache: { before, preDuplicate, afterDuplicate, afterDraw: counts() },
            bank: { size: bank.size, refs: bank.refCount(url, 'png') },
            stages,
        };
        stage(result.status + ' · ' + fields.programCount + ' linked programs / ' + n + ' checked tile centers');
        if (result.status === 'SUBMITTED') $('lifecycle').disabled = false;
    } catch (e) {
        result = {
            mode,
            n,
            status: 'FAILED',
            error: String(e),
            nativeShaderFailure: compileFailure,
            frames: frameOrdinal,
            stages,
        };
        stage('FAILED · ' + String(e));
    } finally {
        clearTimeout(timeout);
        $('cancel').disabled = $('release').disabled = true;
        $('close').disabled = false;
        busy = false;
    }
}
// A successful recipe owns real assets. Healthy-device lifecycle is separate
// from failed/timeout scenarios, whose zero-resource state is deliberately not a pass.
function heldVariants() {
    if (!activeResource || result?.status !== 'SUBMITTED' || closed) return [];
    const source = activeResource,
        url = activeURL;
    return [
        {
            name: 'decoded pattern',
            ref: source,
            released: () => bank.refCount(url, 'png') === 0 && source.refCount === 0,
        },
        ...resources.map((ref, i) => ({ name: 'variant resource ' + i, ref })),
        ...variantNodes.map((ref, i) => ({ name: 'variant node ' + i, ref })),
    ];
}
installAssetLifecycle({
    label: 'shader-loading-laboratory-webgl2',
    hold: heldVariants,
    release: () => {
        for (const node of variantNodes) {
            node.removeFromParent();
            node.destroy();
        }
        for (const resource of [...resources].reverse()) resource.destroy();
        variantNodes.length = resources.length = 0;
        bank.releaseAll();
    },
    reacquire: async () => {
        const assets = await Promise.all(
            Array.from({ length: originalRefs }, () => bank.load(activeURL, { ext: 'png' })),
        );
        activeResource = assets[0];
        buildVariants(activeResource, result.n, 'cold');
        return heldVariants();
    },
});
const actualLifecycle = window.__lifecycle;
let lifecycleRun;
window.__lifecycle = () => {
    if (lifecycleRun) return lifecycleRun;
    if (!heldVariants().length || busy) throw Error('A successful variant submission is required first');
    lifecycleRun = (async () => {
        clock.end();
        try {
            return await actualLifecycle();
        } finally {
            // The helper waited on actual normal engine cycles. Capture a
            // separate fresh native frame only after settling has completed.
            clock.begin();
            let raw;
            const read = () => {
                raw = new Uint8Array(canvas.width * canvas.height * 4);
                gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
            };
            cc.director.on(cc.Director.EVENT_AFTER_DRAW, read);
            try {
                await clock.step();
            } finally {
                cc.director.off(cc.Director.EVENT_AFTER_DRAW, read);
            }
            if (!raw) throw Error('S25 reacquired draw did not submit');
            window.lab.lifecycleFrame = {
                hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), (v) =>
                    v.toString(16).padStart(2, '0'),
                ).join(''),
                width: canvas.width,
                height: canvas.height,
            };
        }
    })();
    return lifecycleRun;
};
$('lifecycle').onclick = async () => {
    $('lifecycle').disabled = true;
    try {
        const r = await window.__lifecycle();
        $('lifecycle').textContent =
            r.released && r.reloaded && !r.errors.length ? 'Rebuilt ' + r.held + ' resources' : 'Lifecycle failed';
    } catch (e) {
        report(String(e));
    }
};
$('start').onclick = () => void run();
$('cancel').onclick = () => controller?.abort();
$('release').onclick = () => releaseGate?.();
$('reset').onclick = () => location.reload();
async function close() {
    if (closed) return;
    if (lifecycleRun) await lifecycleRun;
    closed = true;
    controller?.abort();
    releaseGate?.();
    clock.end();
    const release = await app.releaseScene();
    for (const r of resources.reverse()) if (r.isValid) r.destroy();
    bank.releaseAll();
    const final = await app.close();
    for (const restore of restores.reverse()) restore();
    canvas.getContext = nativeContext;
    window.lab.closed = {
        release,
        final,
        bank: { size: bank.size, inFlight: bank.inFlightCount },
        sceneValid: scene?.isValid ?? false,
        resources: resources.map((r) => r.isValid),
    };
    report('Retired · bank ' + bank.size + ' · in-flight ' + bank.inFlightCount);
    $('close').disabled = true;
}
$('close').onclick = () => void close();
window.addEventListener(
    'pagehide',
    () => {
        if (!closed && !busy) void close();
    },
    { once: true },
);
window.lab = {
    snapshot: () => result,
    closed: null,
    state: () => ({ busy, stages, flight: bank.inFlightCount, frameOrdinal }),
    backend: 'webgl2',
};
report('Native WebGL2 ready. Start a cold recipe.');

if (!new URL(location.href).searchParams.has('manual')) {
    await run();
}
