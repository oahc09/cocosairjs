/* D12-02 focused opt-in AIR-owned WebGPU compute witness; prints evidence, not a published baker. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const { gridData, trace } = require('./upstream-voxel-probe-reference.cjs');
const SH = require('./upstream-probe-sh-reference.js');

const root = path.resolve(__dirname, '../..');
const sdkDir = path.resolve(process.env.AIR_SDK_DIR || path.join(root,'build'));
const bundle = path.join(sdkDir, 'cocosair.module.js');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const origin = 'http://127.0.0.1:4173/';
const software = process.env.AIR_VOXEL_PROBE_SOFTWARE === '1';

const wgsl = /* wgsl */ `
struct Config {
    dimsSamples: vec4<u32>,
    sky: vec4<f32>,
    counts: vec4<u32>,
}
@group(0) @binding(0) var<uniform> cfg: Config;
@group(0) @binding(1) var<storage, read> voxels: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> probes: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> directions: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> sh: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> hits: array<i32>;

fn firstHit(origin: vec3<f32>, ray: vec3<f32>) -> i32 {
    let dims = vec3<i32>(cfg.dimsSamples.xyz);
    var cell = vec3<i32>(floor(origin));
    var advance = vec3<i32>(0);
    var next = vec3<f32>(1e30);
    var delta = vec3<f32>(1e30);
    for (var axis = 0u; axis < 3u; axis++) {
        let v = ray[axis];
        if (v == 0.0) { continue; }
        if (v < 0.0 && origin[axis] == floor(origin[axis])) {
            cell[axis] -= 1;
        }
        advance[axis] = select(-1, 1, v > 0.0);
        next[axis] = (f32(cell[axis]) + select(0.0, 1.0, v > 0.0) - origin[axis]) / v;
        delta[axis] = abs(1.0 / v);
    }
    let maxSteps = dims.x + dims.y + dims.z;
    for (var iter = 0; iter <= maxSteps; iter++) {
        if (any(cell < vec3<i32>(0)) || any(cell >= dims)) { return -1; }
        let i = cell.x + dims.x * (cell.y + dims.y * cell.z);
        if (voxels[u32(i)].w > 0.5) { return i; }
        let t = min(next.x, min(next.y, next.z));
        let tolerance = 1e-6 * max(1.0, abs(t));
        // Advance tied axes together to avoid phantom corner-contact hits.
        for (var axis = 0u; axis < 3u; axis++) {
            if (advance[axis] != 0 && next[axis] <= t + tolerance) {
                cell[axis] += advance[axis];
                next[axis] += delta[axis];
            }
        }
    }
    return -2; // diagnostic failure: impossible for a correctly traversed finite grid.
}
fn basis(d: vec3<f32>) -> array<f32, 9> {
    let x = d.x; let y = d.y; let z = d.z;
    return array<f32, 9>(
        0.2820947918,
        0.4886025119 * y, 0.4886025119 * z, 0.4886025119 * x,
        1.0925484306 * x * y, 1.0925484306 * y * z,
        0.9461746958 * (z * z - 1.0 / 3.0),
        1.0925484306 * x * z, 0.5462742153 * (x * x - y * y)
    );
}

@compute @workgroup_size(32)
fn bake(@builtin(global_invocation_id) id: vec3<u32>) {
    let probe = id.x;
    if (probe >= cfg.counts.x) { return; }
    let samples = cfg.dimsSamples.w;
    let weight = 12.566370614359172 / f32(samples);
    var coefficients: array<vec3<f32>, 9>;
    for (var k = 0u; k < 9u; k++) { coefficients[k] = vec3<f32>(0.0); }
    for (var rayIndex = 0u; rayIndex < samples; rayIndex++) {
        let d = normalize(directions[rayIndex].xyz);
        let hit = firstHit(probes[probe].xyz, d);
        hits[probe * samples + rayIndex] = hit;
        var color = cfg.sky.xyz;
        if (hit >= 0) { color = voxels[u32(hit)].xyz; }
        let y = basis(d);
        for (var k = 0u; k < 9u; k++) {
            coefficients[k] += color * (y[k] * weight);
        }
    }
    for (var k = 0u; k < 9u; k++) {
        sh[probe * 9u + k] = vec4<f32>(coefficients[k], 0.0);
    }
}
`;

function sampleDirections() {
    return Array.from({ length: 128 }, (_, i) => {
        const z = 1 - (2 * (i + 0.5)) / 128;
        const r = Math.sqrt(1 - z * z),
            a = i * Math.PI * (3 - Math.sqrt(5));
        return Array.from(Float32Array.of(r * Math.cos(a), r * Math.sin(a), z));
    });
}
function fixtures() {
    const sphere = sampleDirections(),
        sky = [0.25, 0.5, 1];
    const make = (name, size, occupied, probes, directions = sphere) => {
        const n = size.reduce((a, b) => a * b, 1);
        const solid = new Uint8Array(n);
        const colors = new Float32Array(n * 3);
        for (const [i, color] of occupied) {
            solid[i] = 1;
            colors.set(color, 3 * i);
        }
        return { name, size, solid: [...solid], colors: [...colors], probes, directions, sky };
    };
    const closed = Array.from({ length: 27 }, (_, i) => i)
        .filter((i) => i !== 13)
        .map((i) => [i, [0, 0, 0]]);
    return [
        make(
            'open-sky',
            [3, 3, 3],
            [],
            [
                [1.5, 1.5, 1.5],
                [0.5, 0.5, 0.5],
            ],
        ),
        make('opaque-black-enclosure', [3, 3, 3], closed, [[1.5, 1.5, 1.5]]),
        make(
            'colored-enclosure',
            [3, 3, 3],
            closed.map(([i]) => [i, [0.125 + i / 32, 0.4, 0.85]]),
            [[1.5, 1.5, 1.5]],
        ),
        make(
            'edge-corner-boundary',
            [3, 3, 1],
            [
                [1, [1, 0, 0]],
                [4, [0, 1, 0]],
                [8, [0, 0, 1]],
            ],
            [
                [0.5, 0.5, 0.5],
                [2, 1.5, 0.5],
            ],
            [
                [1, 0, 0],
                [-1, 0, 0],
                [0, 1, 0],
                [1, 1, 0],
                [-1, -1, 0],
                [0, 0, 1],
                [0, 0, -1],
            ],
        ),
    ];
}
function expected(config) {
    const grid = gridData(config.size, config.solid, config.colors);
    const hits = [],
        coefficients = [];
    for (const probe of config.probes) {
        const result = Array.from({ length: 9 }, () => [0, 0, 0, 0]);
        for (const direction of config.directions) {
            const hit = trace(grid, probe, direction);
            hits.push(hit);
            const color = hit >= 0 ? grid.radiance.subarray(3 * hit, 3 * hit + 3) : config.sky;
            const basis = SH.basis(direction),
                w = (4 * Math.PI) / config.directions.length;
            for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) result[k][c] += basis[k] * color[c] * w;
        }
        coefficients.push(...result.flat());
    }
    return { hits, coefficients };
}

// Same native device as current Cocos AIR; no independent requestDevice or CPU-result upload.
async function computeProbe({ shader, configs }) {
    const cc = await import('/build/cocosair.module.js');
    const app = await cc.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu' });
    const owner = cc.director.root.device;
    const native = owner.nativeDevice;
    if (!native || owner.gfxAPI !== cc.gfx.API.WEBGPU) {
        await app.close();
        throw new Error('AIR WebGPU device required');
    }
    const clock = cc.createStepClock();
    clock.begin();
    const uncaptured = [],
        results = [];
    const errorListener = (event) => uncaptured.push(event.error.message);
    native.addEventListener('uncapturederror', errorListener);
    try {
        native.pushErrorScope('validation');
        try {
            const module = native.createShaderModule({ label: 'D12 voxel DDA and SH', code: shader });
            const diagnostics = (await module.getCompilationInfo()).messages;
            if (diagnostics.some((m) => m.type === 'error'))
                throw Error(diagnostics.map((m) => m.lineNum + ':' + m.linePos + ' ' + m.message).join('; '));
            const pipeline = await native.createComputePipelineAsync({
                layout: 'auto',
                compute: { module, entryPoint: 'bake' },
            });
            const usage = GPUBufferUsage;
            for (const c of configs) {
                const owns = [];
                const make = (size, flags, initial) => {
                    if (
                        size > native.limits.maxBufferSize ||
                        (flags & usage.STORAGE && size > native.limits.maxStorageBufferBindingSize)
                    )
                        throw new Error('fixture exceeds native buffer limits');
                    const b = native.createBuffer({ size, usage: flags });
                    owns.push(b);
                    if (initial) native.queue.writeBuffer(b, 0, initial);
                    return b;
                };
                try {
                    const params = new ArrayBuffer(48);
                    new Uint32Array(params, 0, 4).set([...c.size, c.directions.length]);
                    new Float32Array(params, 16, 4).set(c.sky);
                    new Uint32Array(params, 32, 4)[0] = c.probes.length;
                    const cells = Float32Array.from(
                        c.solid.flatMap((solid, i) => [...c.colors.slice(3 * i, 3 * i + 3), solid]),
                    );
                    const vectors = (rows) => Float32Array.from(rows.flatMap((v) => [...v, 0]));
                    const p = vectors(c.probes),
                        rays = vectors(c.directions);
                    const coeffBytes = c.probes.length * 9 * 16,
                        hitBytes = c.probes.length * c.directions.length * 4;
                    const uniform = make(48, usage.UNIFORM | usage.COPY_DST, params);
                    const voxel = make(cells.byteLength, usage.STORAGE | usage.COPY_DST, cells);
                    const probe = make(p.byteLength, usage.STORAGE | usage.COPY_DST, p);
                    const direction = make(rays.byteLength, usage.STORAGE | usage.COPY_DST, rays);
                    const coefficients = make(coeffBytes, usage.STORAGE | usage.COPY_SRC);
                    const hits = make(hitBytes, usage.STORAGE | usage.COPY_SRC);
                    const coeffRead = make(coeffBytes, usage.COPY_DST | usage.MAP_READ);
                    const hitRead = make(hitBytes, usage.COPY_DST | usage.MAP_READ);
                    const bind = native.createBindGroup({
                        layout: pipeline.getBindGroupLayout(0),
                        entries: [uniform, voxel, probe, direction, coefficients, hits].map((buffer, binding) => ({
                            binding,
                            resource: { buffer },
                        })),
                    });
                    const groups = Math.ceil(c.probes.length / 32);
                    if (groups > native.limits.maxComputeWorkgroupsPerDimension) throw Error('dispatch limit');
                    const encoder = native.createCommandEncoder({ label: c.name });
                    const pass = encoder.beginComputePass();
                    pass.setPipeline(pipeline);
                    pass.setBindGroup(0, bind);
                    pass.dispatchWorkgroups(groups);
                    pass.end();
                    encoder.copyBufferToBuffer(coefficients, 0, coeffRead, 0, coeffBytes);
                    encoder.copyBufferToBuffer(hits, 0, hitRead, 0, hitBytes);
                    native.queue.submit([encoder.finish()]);
                    await Promise.all([coeffRead.mapAsync(GPUMapMode.READ), hitRead.mapAsync(GPUMapMode.READ)]);
                    results.push({
                        name: c.name,
                        groups,
                        rays: c.probes.length * c.directions.length,
                        coefficients: [...new Float32Array(coeffRead.getMappedRange())],
                        hits: [...new Int32Array(hitRead.getMappedRange())],
                    });
                } finally {
                    for (const b of owns) {
                        if (b.mapState === 'mapped') b.unmap();
                        b.destroy();
                    }
                }
            }
        } finally {
            const validation = await native.popErrorScope();
            if (validation) throw new Error('GPU validation: ' + validation.message);
        }
        if (uncaptured.length) throw Error(uncaptured.join('; '));
        const info = native.adapterInfo;
        return {
            backend: owner.gfxAPI,
            adapter: {
                vendor: info?.vendor ?? null,
                description: info?.description ?? null,
                device: info?.device ?? null,
                fallback: info?.isFallbackAdapter ?? null,
            },
            results,
        };
    } finally {
        native.removeEventListener('uncapturederror', errorListener);
        clock.end();
        await app.close();
    }
}

async function main() {
    const binding = verifySourceBinding(root, bundle);
    assert(binding.matches, 'Rebuild the source-bound SDK first');
    const bundleHash = sha256(fs.readFileSync(bundle));
    const configs = fixtures();
    const browser = await chromium.launch({
        executablePath: process.env.AIR_EVIDENCE_BROWSER_EXECUTABLE,
        headless: true,
        args: software
            ? ['--no-sandbox','--use-angle=swiftshader','--ignore-gpu-blocklist','--use-vulkan=swiftshader','--enable-features=Vulkan','--disable-vulkan-surface','--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']
            : [],
        timeout: 20000,
    });
    try {
        const page = await browser.newPage({ viewport: { width: 96, height: 96 } });
        // Existing GPU-particle probe uses the same test-only offscreen substitution on headless
        // Linux. This changes presentation only, not native WebGPU commands or device ownership.
        if (software && process.env.AIR_VOXEL_NATIVE_CANVAS !== '1')
            await page.addInitScript(() => {
                const get = HTMLCanvasElement.prototype.getContext;
                const shims = new WeakMap();
                HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
                    if (kind !== 'webgpu' || this.id !== 'GameCanvas') return get.call(this, kind, ...args);
                    if (!shims.has(this)) {
                        const canvas = this;
                        let config, texture;
                        const drop = () => {
                            texture?.destroy();
                            texture = undefined;
                        };
                        shims.set(this, {
                            configure(value) {
                                drop();
                                config = value;
                            },
                            unconfigure() {
                                drop();
                                config = undefined;
                            },
                            getConfiguration() {
                                return config;
                            },
                            getCurrentTexture() {
                                const width = Math.max(1, canvas.width),
                                    height = Math.max(1, canvas.height);
                                if (texture && (texture.width !== width || texture.height !== height)) drop();
                                texture ??= config.device.createTexture({
                                    size: [width, height],
                                    format: config.format,
                                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
                                });
                                return texture;
                            },
                        });
                    }
                    return shims.get(this);
                };
            });
        await page.route(origin + '**', (route) => {
            const name = new URL(route.request().url()).pathname.slice(1);
            if (name === '__voxel.html')
                return route.fulfill({
                    contentType: 'text/html',
                    body: '<!doctype html><meta charset="utf-8"><canvas id="GameCanvas" width="96" height="96"></canvas>',
                });
            if (name !== 'build/cocosair.module.js' && !/^build\/webgpu\/[a-zA-Z0-9_.-]+$/.test(name))
                return route.fulfill({ status: 404 });
            return route.fulfill({
                path: path.join(sdkDir, name.slice('build/'.length)),
                contentType:
                    {
                        '.js': 'text/javascript',
                        '.wasm': 'application/wasm',
                        '.json': 'application/json',
                    }[path.extname(name)] || 'application/octet-stream',
            });
        });
        await page.goto(origin + '__voxel.html');
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => {
            if (m.type() === 'error') errors.push(m.text());
        });
        const [response, observed] = await Promise.all([
            page.waitForResponse(origin + 'build/cocosair.module.js', { timeout: 60000 }),
            page.evaluate(computeProbe, { shader: wgsl, configs }),
        ]);
        assert.equal(response.ok(), true);
        assert.equal(sha256(await response.body()), bundleHash);
        assert.deepEqual(errors, []);
        const comparisons = observed.results.map((result, i) => {
            const want = expected(configs[i]);
            assert.equal(result.name, configs[i].name);
            assert.deepEqual(result.hits, want.hits, result.name + ' first-hit index');
            assert.equal(result.coefficients.length, want.coefficients.length);
            let maxAbs = 0;
            for (let k = 0; k < want.coefficients.length; k++) {
                assert(Number.isFinite(result.coefficients[k]), 'finite GPU SH');
                maxAbs = Math.max(maxAbs, Math.abs(result.coefficients[k] - want.coefficients[k]));
            }
            assert(maxAbs <= 1e-4, result.name + ' SH maxAbs ' + maxAbs);
            return { name: result.name, dispatchedGroups: result.groups, rays: result.rays, maxAbs };
        });
        assert.equal(sha256(fs.readFileSync(bundle)), bundleHash);
        assert.deepEqual(verifySourceBinding(root, bundle), binding);
        console.log(
            JSON.stringify({
                status: 'PASS',
                scope: 'AIR-owned native WebGPU storage-buffer compute/readback; synthetic grid, no runtime render or GPU timing',
                software,
                browser: browser.version(),
                bundleSha256: bundleHash,
                sourceBinding: binding,
                comparisons,
                ...observed,
            }),
        );
    } finally {
        await browser.close();
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
