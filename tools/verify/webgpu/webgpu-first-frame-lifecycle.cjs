/* Opt-in native-canvas lifecycle regression. Does not substitute the canvas or publish evidence. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { PNG } = require('pngjs');
const { startExampleServer } = require('../competitive/competitive-example-server.cjs');
const { launchOptions } = require('../browser-engines.cjs');
const { loopbackBrowserEnv } = require('../loopback-browser-env.cjs');
const { verifySourceBinding } = require('../../build/source-binding.cjs');
const root = path.resolve(__dirname, '../../..');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function start(sdk) {
    const m = await import(sdk);
    const app = await m.createAirApp({ canvas: '#GameCanvas', renderer: 'webgpu' });
    const { gfx: g, director } = m;
    const device = director.root.device;
    const clock = m.createStepClock();
    clock.begin();
    const native = device.nativeDevice;
    if (device.gfxAPI !== g.API.WEBGPU || !native) throw Error('native WebGPU required');
    const errors = [];
    const uncaptured = (event) => errors.push(event.error.message);
    native.addEventListener('uncapturederror', uncaptured);
    const commands = new Set();
    const manualPass = (pass, fb, rect, color) => {
        const command = device.createCommandBuffer(new g.CommandBufferInfo(device.queue));
        commands.add(command);
        command.begin();
        command.beginRenderPass(pass, fb, rect, [new g.Color(...color)], 1, 0);
        return command;
    };
    const end = (command) => {
        try {
            command.endRenderPass();
            command.end();
            device.queue.submit([command]);
        } finally {
            command.destroy();
            commands.delete(command);
        }
    };
    const assert = (condition, text) => {
        if (!condition) throw Error(text);
    };
    window.__lifecycle = {
        async canvas() {
            const swapchain = device.getSwapchains()[0];
            const attachment = new g.ColorAttachment(swapchain.colorTexture.format);
            const pass = device.createRenderPass(new g.RenderPassInfo([attachment]));
            const fb = device.createFramebuffer(new g.FramebufferInfo(pass, [swapchain.colorTexture]));
            const w = swapchain.width;
            const h = swapchain.height;
            assert(w === 64 && h === 64, 'unexpected canvas size ' + [w, h]);
            native.pushErrorScope('validation');
            try {
                end(manualPass(pass, fb, new g.Rect(0, 0, w, h), [0, 0, 1, 1]));
                end(manualPass(pass, fb, new g.Rect(16, 16, 32, 32), [1, 0, 0, 1]));
                await native.queue.onSubmittedWorkDone();
            } finally {
                fb.destroy();
                pass.destroy();
                const error = await native.popErrorScope();
                if (error) throw Error('WebGPU validation: ' + error.message);
            }
            const info = native.adapterInfo;
            return {
                width: w,
                height: h,
                adapter: {
                    vendor: info?.vendor || null,
                    architecture: info?.architecture || null,
                    description: info?.description || null,
                    fallback: info?.isFallbackAdapter ?? null,
                },
            };
        },
        async offscreen() {
            const owned = [];
            const own = (obj) => (owned.push(obj), obj);
            const counts = new WeakMap();
            const destroy = GPUBuffer.prototype.destroy;
            GPUBuffer.prototype.destroy = function () {
                counts.set(this, (counts.get(this) || 0) + 1);
                return destroy.call(this);
            };
            native.pushErrorScope('validation');
            try {
                const pass = own(
                    device.createRenderPass(new g.RenderPassInfo([new g.ColorAttachment(g.Format.RGBA8)])),
                );
                const target = own(
                    device.createTexture(
                        new g.TextureInfo(
                            g.TextureType.TEX2D,
                            g.TextureUsageBit.COLOR_ATTACHMENT | g.TextureUsageBit.TRANSFER_SRC,
                            g.Format.RGBA8,
                            4,
                            4,
                        ),
                    ),
                );
                const fb = own(device.createFramebuffer(new g.FramebufferInfo(pass, [target])));
                const binding = new g.DescriptorSetLayoutBinding(
                    0,
                    g.DescriptorType.UNIFORM_BUFFER,
                    1,
                    g.ShaderStageFlagBit.FRAGMENT,
                );
                const layout = own(device.createDescriptorSetLayout(new g.DescriptorSetLayoutInfo([binding])));
                const pipelineLayout = own(device.createPipelineLayout(new g.PipelineLayoutInfo([layout])));
                const shaderInfo = new g.ShaderInfo('first-frame-lifecycle', [
                    new g.ShaderStage(
                        g.ShaderStageFlagBit.VERTEX,
                        'void main(){vec2 p=vec2((gl_VertexIndex<<1)&2,gl_VertexIndex&2); gl_Position=vec4(p*2.0-1.0,0.0,1.0);}',
                    ),
                    new g.ShaderStage(
                        g.ShaderStageFlagBit.FRAGMENT,
                        'layout(location=0) out vec4 color; layout(set=0,binding=0) uniform Constants{ vec4 tint; }; void main(){color=tint;}',
                    ),
                ]);
                shaderInfo.blocks.push(
                    new g.UniformBlock(0, 0, 'Constants', [new g.Uniform('tint', g.Type.FLOAT4, 1)], 1),
                );
                const pi = new g.PipelineStateInfo();
                pi.shader = own(device.createShader(shaderInfo));
                pi.pipelineLayout = pipelineLayout;
                pi.renderPass = pass;
                pi.rasterizerState.cullMode = g.CullMode.NONE;
                pi.depthStencilState.depthTest = pi.depthStencilState.depthWrite = false;
                const pipeline = own(device.createPipelineState(pi));
                const descriptors = [0, 1].map(() => own(device.createDescriptorSet(new g.DescriptorSetInfo(layout))));
                const ubo = own(
                    device.createBuffer(new g.BufferInfo(g.BufferUsageBit.UNIFORM, g.MemoryUsageBit.DEVICE, 16)),
                );
                const vertices = own(
                    device.createBuffer(new g.BufferInfo(g.BufferUsageBit.VERTEX, g.MemoryUsageBit.DEVICE, 12, 4)),
                );
                const assembler = own(device.createInputAssembler(new g.InputAssemblerInfo([], [vertices])));
                assembler.vertexCount = 3;
                for (const descriptor of descriptors) {
                    descriptor.bindBuffer(0, ubo);
                    descriptor.update();
                }
                const encode = (descriptor, state = pipeline, ia = assembler, set = 0) => {
                    const cmd = manualPass(pass, fb, new g.Rect(0, 0, 4, 4), [0, 0, 0, 1]);
                    cmd.bindPipelineState(state);
                    cmd.bindDescriptorSet(set, descriptor);
                    cmd.bindInputAssembler(ia);
                    cmd.draw(ia);
                    return cmd;
                };
                const read = async (expected) => {
                    const bytes = new Uint8Array(64);
                    const region = new g.BufferTextureCopy();
                    region.texExtent.width = region.texExtent.height = 4;
                    await device.copyTextureToBuffersAsync(target, [bytes], [region]);
                    assert(
                        bytes.every((v, i) => v === expected[i % 4]),
                        'expected ' + expected + '; got ' + Array.from(bytes.slice(0, 4)),
                    );
                    return [...bytes.slice(0, 4)];
                };
                const red = [255, 0, 0, 255],
                    green = [0, 255, 0, 255];
                ubo.update(new Float32Array([1, 0, 0, 1]));
                end(encode(descriptors[0]));
                await read(red);
                end(encode(descriptors[1]));
                await read(red);
                const old = ubo.gpuBuffer.gpuBuffer;
                const pending = encode(descriptors[0]);
                ubo.resize(32);
                ubo.update(new Float32Array([0, 1, 0, 1]));
                const destroyedBeforeSubmit = counts.get(old) || 0;
                end(pending);
                const oldPixel = await read(red);
                assert(
                    destroyedBeforeSubmit === 0 && counts.get(old) === 1,
                    'old UBO was not retired exactly once after submit',
                );
                // Neither user descriptor is rebound/updated. Preparing one may consume the dirty flag.
                end(encode(descriptors[0]));
                const currentPixel = await read(green);
                end(encode(descriptors[1]));
                const secondConsumerPixel = await read(green);
                const abandonedNative = ubo.gpuBuffer.gpuBuffer;
                const abandoned = encode(descriptors[0]);
                ubo.resize(48);
                const destroyedBeforeAbandon = counts.get(abandonedNative) || 0;
                abandoned.destroy();
                commands.delete(abandoned);
                assert(
                    destroyedBeforeAbandon === 0 && counts.get(abandonedNative) === 1,
                    'old UBO was not retired exactly once when its last use was abandoned',
                );
                const quadVertices = own(
                    device.createBuffer(new g.BufferInfo(g.BufferUsageBit.VERTEX, g.MemoryUsageBit.DEVICE, 36, 12)),
                );
                quadVertices.update(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]));
                const quad = own(
                    device.createInputAssembler(
                        new g.InputAssemblerInfo(
                            [new g.Attribute('a_position', g.Format.RGB32F, false, 0, false, 0)],
                            [quadVertices],
                        ),
                    ),
                );
                const before = device.memoryStatus.bufferSize;
                const cycles = 20;
                let retired = 0;
                const glsl = {
                    vert: 'precision highp float; layout(location = 0) in vec3 a_position; void main() { gl_Position = vec4(a_position, 1.0); }',
                    frag: 'precision highp float; layout(std140) uniform Constants { vec4 tint; }; layout(location = 0) out vec4 color; void main() { color = tint; }',
                };
                for (let i = 0; i < cycles; i++) {
                    const name = 'p0-lifecycle-effect';
                    const program = 'p0-lifecycle-effect-program';
                    const effect = Object.assign(new m.EffectAsset(), {
                        name,
                        techniques: [
                            {
                                passes: [
                                    {
                                        program,
                                        properties: {
                                            tint: { value: i % 2 ? [1, 0, 0, 1] : [0, 1, 0, 1], type: g.Type.FLOAT4 },
                                        },
                                    },
                                ],
                            },
                        ],
                        shaders: [
                            {
                                name: program,
                                hash: 0x06ca40bf,
                                builtins: {
                                    statistics: {
                                        CC_EFFECT_USED_VERTEX_UNIFORM_VECTORS: 0,
                                        CC_EFFECT_USED_FRAGMENT_UNIFORM_VECTORS: 1,
                                    },
                                    globals: { blocks: [], samplerTextures: [], buffers: [], images: [] },
                                    locals: { blocks: [], samplerTextures: [], buffers: [], images: [] },
                                },
                                defines: [],
                                attributes: [{ name: 'a_position', defines: [], format: g.Format.RGB32F, location: 0 }],
                                blocks: [
                                    {
                                        name: 'Constants',
                                        defines: [],
                                        binding: 0,
                                        stageFlags: g.ShaderStageFlagBit.FRAGMENT,
                                        members: [{ name: 'tint', type: g.Type.FLOAT4, count: 1 }],
                                    },
                                ],
                                samplerTextures: [],
                                buffers: [],
                                images: [],
                                textures: [],
                                samplers: [],
                                subpassInputs: [],
                                glsl3: glsl,
                                glsl4: glsl,
                                wgsl: {
                                    vert: '@vertex fn main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {return vec4(position, 1.0);}',
                                    frag: 'struct Constants { tint: vec4<f32> }; @group(1) @binding(0) var<uniform> constants: Constants; @fragment fn main() -> @location(0) vec4<f32>{return constants.tint;}',
                                },
                            },
                        ],
                        combinations: [],
                    });
                    effect.onLoaded();
                    const material = new m.Material();
                    let state;
                    try {
                        material.initialize({ effectAsset: effect });
                        const materialPass = material.passes[0];
                        materialPass.update();
                        const rootBuffer = materialPass._rootBuffer.gpuBuffer.gpuBuffer;
                        const p = new g.PipelineStateInfo();
                        p.shader = materialPass.getShaderVariant();
                        p.pipelineLayout = materialPass.pipelineLayout;
                        p.renderPass = pass;
                        p.rasterizerState.cullMode = g.CullMode.NONE;
                        p.depthStencilState.depthTest = p.depthStencilState.depthWrite = false;
                        state = device.createPipelineState(p);
                        end(encode(materialPass.descriptorSet, state, quad, 1));
                        await read(i % 2 ? red : green);
                        state.destroy();
                        state = undefined;
                        material.destroy();
                        effect.destroy();
                        await clock.step(0);
                        assert(!m.EffectAsset.get(name), 'destroyed effect still registered');
                        assert(counts.get(rootBuffer) === 1, 'material root UBO not destroyed exactly once');
                        retired++;
                    } finally {
                        state?.destroy();
                        if (material.isValid) material.destroy();
                        if (effect.isValid) effect.destroy();
                    }
                }
                assert(
                    device.memoryStatus.bufferSize === before,
                    'Effect/Material cycles changed logical buffer bytes',
                );
                return {
                    oldPixel,
                    currentPixel,
                    secondConsumerPixel,
                    oldDestroyCount: counts.get(old),
                    abandonedDestroyCount: counts.get(abandonedNative),
                    cycles,
                    retired,
                    bufferByteDelta: device.memoryStatus.bufferSize - before,
                };
            } finally {
                for (const command of commands) command.destroy();
                commands.clear();
                for (const obj of owned.reverse()) obj.destroy();
                GPUBuffer.prototype.destroy = destroy;
                const error = await native.popErrorScope();
                if (error) throw Error('WebGPU validation: ' + error.message);
            }
        },
        async close() {
            native.removeEventListener('uncapturederror', uncaptured);
            for (const command of commands) command.destroy();
            commands.clear();
            clock.end();
            await app.close();
            return errors;
        },
    };
}

async function main() {
    const raw = process.argv.slice(2);
    assert(
        raw.every((arg) => /^--(?:bundle|software|lane)=.+$/.test(arg)),
        'unknown probe argument',
    );
    const args = Object.fromEntries(
        raw.map((arg) => [arg.slice(2, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]),
    );
    assert.equal(Object.keys(args).length, raw.length, 'duplicate probe argument');
    const lane = args.lane || 'both';
    assert(['both', 'canvas', 'offscreen'].includes(lane));
    assert(args.software === undefined || args.software === '1');
    const bundle = path.resolve(root, args.bundle || 'build/cocosair.module.js');
    assert(bundle.startsWith(root + path.sep), 'bundle must be inside checkout');
    const sourceBinding = verifySourceBinding(root, bundle);
    assert(sourceBinding.matches, 'bundle must bind current sources');
    const bundleSha256 = hash(readFileSync(bundle));
    const sdk = '/' + path.relative(root, bundle).split(path.sep).map(encodeURIComponent).join('/');
    const flags = args.software
        ? [
              '--use-gl=angle',
              '--use-angle=swiftshader',
              '--enable-unsafe-swiftshader',
              '--enable-unsafe-webgpu',
              '--use-vulkan=swiftshader',
              '--enable-features=Vulkan',
          ]
        : [];
    const result = { status: 'PASS', lane, bundleSha256, sourceBinding, softwareRequested: args.software === '1' };
    let browser, server, page;
    try {
        server = await startExampleServer(root);
        browser = await require('playwright').chromium.launch({
            executablePath: launchOptions('chromium').executablePath,
            chromiumSandbox: true,
            env: loopbackBrowserEnv(),
            args: flags,
            timeout: 15000,
        });
        result.browser = browser.version();
        page = await browser.newPage({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1 });
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.route('**/__lifecycle.html', (route) =>
            route.fulfill({
                contentType: 'text/html',
                body: '<!doctype html><style>body{margin:0}</style><canvas id="GameCanvas" width="64" height="64"></canvas>',
            }),
        );
        await page.goto(server.origin + '/__lifecycle.html');
        const [response] = await Promise.all([page.waitForResponse(server.origin + sdk), page.evaluate(start, sdk)]);
        assert(response.ok());
        assert.equal(hash(await response.body()), bundleSha256);
        try {
            if (lane !== 'offscreen') {
                const metadata = await page.evaluate(() => window.__lifecycle.canvas());
                const png = PNG.sync.read(await page.locator('#GameCanvas').screenshot({ timeout: 10000 }));
                assert.deepEqual([png.width, png.height], [64, 64]);
                const pixel = (x, y) => [...png.data.slice((y * png.width + x) * 4, (y * png.width + x + 1) * 4)];
                let insideMismatches = 0,
                    outsideMismatches = 0;
                for (let y = 0; y < png.height; y++) {
                    for (let x = 0; x < png.width; x++) {
                        const inside = x >= 16 && x < 48 && y >= 16 && y < 48;
                        const expected = inside ? [255, 0, 0, 255] : [0, 0, 255, 255];
                        if (pixel(x, y).some((value, channel) => value !== expected[channel])) {
                            if (inside) insideMismatches++;
                            else outsideMismatches++;
                        }
                    }
                }
                result.canvas = {
                    ...metadata,
                    outside: pixel(4, 4),
                    inside: pixel(32, 32),
                    insidePixels: 1024,
                    outsidePixels: 3072,
                    insideMismatches,
                    outsideMismatches,
                };
                assert.equal(insideMismatches, 0, 'inside partial clear');
                assert.equal(outsideMismatches, 0, 'outside partial clear');
            }
            if (lane !== 'canvas') result.offscreen = await page.evaluate(() => window.__lifecycle.offscreen());
            assert.equal(hash(readFileSync(bundle)), bundleSha256, 'candidate changed during probe');
            assert.deepEqual(verifySourceBinding(root, bundle), sourceBinding, 'source binding changed during probe');
        } finally {
            const uncaptured = await page.evaluate(() => window.__lifecycle.close());
            assert.deepEqual(errors, []);
            assert.deepEqual(uncaptured, []);
        }
    } catch (error) {
        result.status = 'FAIL';
        result.error = String(error);
        process.exitCode = 1;
    } finally {
        await browser?.close();
        await server?.close();
    }
    console.log(JSON.stringify(result, null, 2));
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
