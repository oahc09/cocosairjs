// Original deterministic calibration scene. No borrowed assets, audio or reference frames.
import * as cc from '/build/cocosair.module.js';
const W = 128,
    H = 128;
const canvas = document.querySelector('canvas');
const app = await cc.createAirApp({ canvas, renderer: 'webgl2', pixelRatioCap: 1 });
const scene = new cc.Scene('EX06 linear Gaussian and local glow');
const cameraNode = new cc.Node('source');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.ORTHO,
    orthoHeight: 1,
    near: 0.1,
    far: 10,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(0, 0, 0, 0),
    visibility: cc.Layers.Enum.DEFAULT,
});
const effect = cc.createAirScreenEffect({
    name: 'gaussian-calibration-source',
    constants: ['pattern'],
    body:
        'void main(){vec2 p=floor(gl_FragCoord.xy);float a=0.0;vec3 c=vec3(0.0);' +
        'if(pattern.x<0.5){if(p.x==64.0&&p.y==64.0){a=1.0;c=vec3(0.75,0.2,0.1);}}' +
        'else if(pattern.x<1.5){a=1.0;c=mod(p.x+p.y,2.0)<1.0?vec3(0.1,0.6,0.3):vec3(0.8,0.2,0.4);}' +
        'else if(pattern.x<2.5){if(p.x>=20.0&&p.x<41.0&&p.y>=77.0&&p.y<91.0){a=(p.x-19.0)/28.0;c=vec3(0.3,0.8,0.15)*a;}}' +
        'else if(pattern.x<3.5){if(p.x<5.0&&p.y>=52.0&&p.y<63.0){a=1.0;c=vec3(32.0,4.0,1.0);}}' +
        'else if(pattern.x<4.5){if(p.x>=pattern.y&&p.x<pattern.y+10.0&&p.y>=pattern.z&&p.y<pattern.z+8.0){a=1.0;c=vec3(6.0,0.8,0.15);}}' +
        'else if(pattern.x>5.5){a=1.0;c=vec3(0.035,0.055,0.07);if(p.x>=pattern.y&&p.x<pattern.y+10.0&&p.y>=pattern.z&&p.y<pattern.z+8.0){c=vec3(6.0,0.8,0.15);}}' +
        'cc_FragColor=vec4(c,a);}',
});
const material = new cc.Material();
material.initialize({ effectAsset: effect });
const mesh = cc.utils.createMesh({
    positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
    uvs: [0, 0, 1, 0, 0, 1, 1, 1],
    indices: [0, 1, 2, 1, 3, 2],
});
const quad = new cc.Node('original calibration emitter');
scene.addChild(quad);
const renderer = quad.addComponent(cc.MeshRenderer);
renderer.mesh = mesh;
renderer.setSharedMaterial(material, 0);
material.setProperty('pattern', new cc.Vec4(0, 0, 0, 0));
let post = null,
    current = { pattern: 0, x: 30, y: 41 },
    boundMode = 'unknown';
function bounds() {
    if (boundMode === 'unknown') return null;
    if (current.pattern === 5) return [];
    let rect;
    if (current.pattern === 1) rect = [0, 0, W, H];
    else if (current.pattern === 0) rect = [64, 64, 65, 65];
    else if (current.pattern === 2) rect = [20, 77, 41, 91];
    else if (current.pattern === 3) rect = [0, 52, 5, 63];
    else rect = [current.x, current.y, current.x + 10, current.y + 8];
    // Real camera matrix inverse of the authored screen-space emitter; the projection
    // implementation under test must recover the conservative world-space bound.
    const inv = camera.camera.matViewProjInv;
    const a = cc.Vec3.transformMat4(new cc.Vec3(), new cc.Vec3((rect[0] * 2) / W - 1, (rect[1] * 2) / H - 1, 0), inv);
    const b = cc.Vec3.transformMat4(new cc.Vec3(), new cc.Vec3((rect[2] * 2) / W - 1, (rect[3] * 2) / H - 1, 0), inv);
    return [
        {
            center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 },
            halfExtents: { x: Math.abs(a.x - b.x) / 2, y: Math.abs(a.y - b.y) / 2, z: 0 },
            opaque: boundMode !== 'transparent',
        },
    ];
}
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
const gl = canvas.getContext('webgl2');
const root = cc.director.root;
let timerRequest = null;
const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const events = root.pipelineEvent,
    cameraEnd = 'render-camera-end';
function beforePost(native) {
    if (native !== camera.camera || !timerRequest) return;
    timerRequest.started = performance.now();
    if (timerRequest.query) gl.beginQuery(timerExt.TIME_ELAPSED_EXT, timerRequest.query);
}
function afterPost(native) {
    if (native !== camera.camera || !timerRequest || !Number.isFinite(timerRequest.started)) return;
    if (timerRequest.query) gl.endQuery(timerExt.TIME_ELAPSED_EXT);
    timerRequest.submitMs = performance.now() - timerRequest.started;
    timerRequest.ended = true;
    timerRequest.scissor = Array.from(gl.getParameter(gl.SCISSOR_BOX));
    timerRequest.viewport = Array.from(gl.getParameter(gl.VIEWPORT));
}
let sourcePrev;
function configuration(sigma, radius, mode, local, step = 1, threshold = 0) {
    events.off(cameraEnd, beforePost);
    events.off(cameraEnd, afterPost);
    post?.dispose();
    events.on(cameraEnd, beforePost);
    boundMode = local ? 'sparse' : 'unknown';
    post = cc.createAirPostProcess(camera, {
        toneMapping: 'none',
        bloom: { enabled: true, intensity: 0.6, threshold, softKnee: 0 },
        gaussianGlow: { sigma, radius, mode, step, bounds },
    });
    events.on(cameraEnd, afterPost);
    return post.info;
}
function direct(source, sigma, radius, step, threshold) {
    const weights = Array.from({ length: radius * 2 + 1 }, (_, n) =>
        Math.exp(-((n - radius) ** 2) / (2 * sigma * sigma)),
    );
    const sum = weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < weights.length; i++) weights[i] /= sum;
    const horizontal = new Float64Array(source.length),
        output = new Float64Array(source.length);
    const cl = (x, n) => Math.min(n - 1, Math.max(0, x));
    function sample(data, x, y, c, axis) {
        const i = Math.floor(axis === 0 ? x : y),
            u = (axis === 0 ? x : y) - i;
        const a = axis === 0 ? (y * W + cl(i, W)) * 4 + c : (cl(i, H) * W + x) * 4 + c;
        const b = axis === 0 ? (y * W + cl(i + 1, W)) * 4 + c : (cl(i + 1, H) * W + x) * 4 + c;
        return data[a] * (1 - u) + data[b] * u;
    }
    // Independent threshold operation in linear premultiplied RGBA; then unconsolidated taps.
    const premul = Float64Array.from(source);
    for (let i = 0; i < source.length; i += 4) {
        const b = Math.max(source[i], source[i + 1], source[i + 2]),
            gain = Math.max(b - threshold, 0) / Math.max(b, 0.00001);
        for (let c = 0; c < 4; c++) premul[i + c] *= gain;
    }
    for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
            for (let c = 0; c < 4; c++) {
                let value = 0;
                for (let j = 0; j < weights.length; j++)
                    value += sample(premul, x + (j - radius) * step, y, c, 0) * weights[j];
                horizontal[(y * W + x) * 4 + c] = value;
            }
    for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
            for (let c = 0; c < 4; c++) {
                let value = 0;
                for (let j = 0; j < weights.length; j++)
                    value += sample(horizontal, x, y + (j - radius) * step, c, 1) * weights[j];
                output[(y * W + x) * 4 + c] = value;
            }
    return output;
}
const compare = (actual, expected) => {
    const max = [0, 0, 0, 0];
    let mean = 0,
        peak = 0,
        nonfinite = 0;
    for (let i = 0; i < actual.length; i++) {
        if (!Number.isFinite(actual[i])) nonfinite++;
        const d = Math.abs(actual[i] - expected[i]);
        max[i % 4] = Math.max(max[i % 4], d);
        mean += d;
        if (i % 4 !== 3) peak = Math.max(peak, Math.abs(expected[i]));
    }
    return { max, mean: mean / actual.length, peak, nonfinite };
};
let frames = {};
async function nativeRun(label, pattern, x = 30, y = 41, bmode = boundMode, checkOracle = true) {
    current = { pattern, x, y };
    boundMode = bmode;
    material.setProperty('pattern', new cc.Vec4(pattern, x, y, 0));
    await clock.step();
    await clock.step();
    gl.finish();
    const source = post.source.readColor(),
        glow = post.readGaussianGlow();
    const result = {
        label,
        pattern,
        bmode,
        info: post.info.gaussianGlow,
        sourceMax: 0,
        sourceAlphaMax: 0,
        glowNonzero: 0,
        glError: gl.getError(),
    };
    for (let i = 0; i < source.length; i += 4) {
        result.sourceMax = Math.max(result.sourceMax, source[i], source[i + 1], source[i + 2]);
        result.sourceAlphaMax = Math.max(result.sourceAlphaMax, source[i + 3]);
        if (glow[i] > 0 || glow[i + 1] > 0 || glow[i + 2] > 0) result.glowNonzero++;
    }
    window.lastSource = source;
    window.lastGlow = glow;
    if (sourcePrev) result.sourcePrevious = compare(source, sourcePrev);
    sourcePrev = source;
    if (checkOracle) {
        const params = window.gaussianParams;
        result.oracle = compare(glow, direct(source, params.sigma, params.radius, params.step, params.threshold));
    }
    return result;
}
window.gaussian = {
    init(sigma, radius, mode, local, step, threshold = 0) {
        window.gaussianParams = { sigma, radius, step: step ?? 1, threshold };
        return configuration(sigma, radius, mode, local, step, threshold);
    },
    run: nativeRun,
    remember(label) {
        frames[label] = { source: window.lastSource.slice(), glow: window.lastGlow.slice() };
    },
    against(label) {
        return {
            source: compare(window.lastSource, frames[label].source),
            glow: compare(window.lastGlow, frames[label].glow),
        };
    },
    clearFrames() {
        frames = {};
    },
    async timing(count) {
        const measured = [];
        // Surround only the registered native camera-end HDR chain (all three glow passes
        // plus tone-map/composite), not main scene rendering or unrelated cameras.
        for (let i = 0; i < count; i++) {
            const q = timerExt ? gl.createQuery() : null;
            timerRequest = { query: q, ended: false };
            await clock.step();
            const request = timerRequest;
            timerRequest = null;
            gl.finish();
            let gpuNs = null,
                disjoint = false;
            if (q) {
                for (let j = 0; j < 40 && request.ended && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); j++)
                    await new Promise((r) => setTimeout(r, 4));
                disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
                if (request.ended && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !disjoint)
                    gpuNs = gl.getQueryParameter(q, gl.QUERY_RESULT);
                gl.deleteQuery(q);
            }
            measured.push({ submitted: request.ended, cpuSubmitMs: request.submitMs ?? null, gpuNs, disjoint });
        }
        return {
            scope: 'native camera-end HDR chain (prefilter, both Gaussian axes, output); software adapter only; query null means unavailable',
            timerExtension: !!timerExt,
            measured,
        };
    },
    async disabled() {
        post.setOptions({ bloom: { enabled: false } });
        await clock.step();
        let rejected = false;
        try {
            post.readGaussianGlow();
        } catch {
            rejected = true;
        }
        return { rejected, gaussian: post.info.gaussianGlow, glError: gl.getError() };
    },
    async close() {
        events.off(cameraEnd, beforePost);
        events.off(cameraEnd, afterPost);
        post?.dispose();
        clock.end();
        await app.close();
    },
};
window.gaussianReady = {
    renderer: root.device.renderer,
    vendor: root.device.vendor,
    version: gl.getParameter(gl.VERSION),
    dimensions: [canvas.width, canvas.height],
};
