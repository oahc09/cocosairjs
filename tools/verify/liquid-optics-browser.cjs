/** Native WebGL2-only regression of the rebuilt SDK; requires Playwright and a browser executable. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { transformSync } = require('esbuild');
const { chromium, webkit } = require('playwright');
const { verifySourceBinding } = require('../build/source-binding.cjs');

const root = path.resolve(__dirname, '../..');
const bundle = path.join(root, 'build/cocosair.module.js');
const source = verifySourceBinding(root, bundle);
assert(source.matches, 'use a source-bound SDK');
const executablePath = process.env.AIR_EVIDENCE_BROWSER_EXECUTABLE;
const wpe = process.env.AIR_LIQUID_BROWSER === 'webkit';
const base = 'http://127.0.0.1:4173/';
const entries = ['legacy', 'projected', 'rough', 'both'];

(async () => {
    const browser = await (wpe ? webkit : chromium).launch({
        ...(executablePath ? { executablePath } : {}),
        ...(wpe ? {} : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
        headless: true,
    });
    try {
        const reports = {};
        const consoleErrors = [];
        const images = {};
        for (const mode of entries) {
            const page = await browser.newPage({ viewport: { width: 512, height: 384 }, deviceScaleFactor: 1 });
            page.on('pageerror', (e) => consoleErrors.push(String(e)));
            page.on('console', (m) => {
                if (m.type() === 'error') consoleErrors.push(m.text());
            });
            await page.route(base + '**', async (route) => {
                const url = new URL(route.request().url());
                const p = url.pathname;
                if (p === '/favicon.ico') return route.fulfill({ status: 204 });
                if (p === '/build/cocosair.module.js')
                    return route.fulfill({ path: bundle, contentType: 'text/javascript' });
                let file = path.resolve(root, 'examples', '.' + p);
                if (
                    !/^\/(glass-refraction|shared)\//.test(p) ||
                    !file.startsWith(path.join(root, 'examples') + path.sep)
                )
                    return route.fulfill({ status: 404 });
                if (p.endsWith('/')) file = path.join(file, 'index.html');
                if (!fs.existsSync(file) && file.endsWith('.js')) file = file.slice(0, -3) + '.ts';
                if (file.endsWith('.ts'))
                    return route.fulfill({
                        body: transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'esm' }).code,
                        contentType: 'text/javascript',
                    });
                return route.fulfill({ path: file });
            });
            try {
                await page.goto(base + 'glass-refraction/?optics=' + mode);
                await page.waitForFunction(() => window.__appReady === true, {}, { timeout: 30_000 });
                const result = await page.evaluate(
                    async ({ mode }) => {
                        const cc = await import('cocosair');
                        const { game, director, Vec4, createAirRenderTarget, Camera, Node, Color } = cc;
                        game.pause();
                        director.pause();
                        __bench.reset();
                        const native = __glassNative;
                        native.renderer().node.setWorldScale(1.25, 0.85, 1);
                        native.capture().lateUpdate();
                        const material = native.material();
                        const capture = native.capture();
                        const gl = game.canvas.getContext('webgl2');
                        const draw = () => {
                            for (let i = 0; i < 3; i++) game.step();
                        };
                        const pixels = () => {
                            draw();
                            const bytes = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
                            gl.readPixels(
                                0,
                                0,
                                gl.drawingBufferWidth,
                                gl.drawingBufferHeight,
                                gl.RGBA,
                                gl.UNSIGNED_BYTE,
                                bytes,
                            );
                            return bytes;
                        };
                        const read = (name) => {
                            const value = new Vec4();
                            const pass = material.passes[0];
                            pass.getUniform(pass.getHandle(name), value);
                            return [value.x, value.y, value.z, value.w];
                        };
                        const setPbr = (roughness) => material.setProperty('pbrParams', new Vec4(1, roughness, 0, 0));
                        material.setProperty('airTransmission', new Vec4(1, 1.5, 1.6, 0));
                        material.setProperty('airAttenuation', new Vec4(1, 1, 1, 1e6));
                        setPbr(0);
                        const sharp = pixels();
                        setPbr(0.86);
                        const rough = pixels();
                        const sampled = capture.sampledSceneColor.getGFXTexture();
                        const rgba = (tex, level, W, H, target = gl.TEXTURE_2D, float = false) => {
                            const fbo = gl.createFramebuffer();
                            const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
                            const data = float ? new Float32Array(W * H * 4) : new Uint8Array(W * H * 4);
                            try {
                                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
                                gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, tex, level);
                                if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                                    throw new Error('mip read framebuffer incomplete at level ' + level);
                                gl.readPixels(0, 0, W, H, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, data);
                            } finally {
                                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
                                gl.deleteFramebuffer(fbo);
                            }
                            return data;
                        };
                        const baseColor = rgba(sampled.gpuTexture.glTexture, 0, 512, 384);
                        const raw = rgba(capture.sceneColor.getGFXTexture().gpuTexture.glTexture, 0, 512, 384);
                        const baseMismatch = baseColor.reduce((sum, value, i) => sum + Number(value !== raw[i]), 0);
                        const meanRGB = [0, 1, 2].map((c) => {
                            let sum = 0;
                            for (let i = c; i < raw.length; i += 4) sum += raw[i];
                            return sum / (raw.length / 4);
                        });
                        const tail = Array.from(rgba(sampled.gpuTexture.glTexture, sampled.levelCount - 1, 1, 1)).slice(
                            0,
                            3,
                        );
                        const proof = {
                            optics: read('airTransmissionOptics'),
                            mips: sampled.levelCount,
                            baseMismatch,
                            meanRGB,
                            tail,
                        };
                        if (mode === 'both') {
                            const pano = { width: 8, height: 4, radiance: new Float32Array(8 * 4 * 3).fill(2.4) };
                            const filtered = await cc.prefilterAirEnvironment(pano, {
                                source: 'constant HDR',
                                faceSize: 4,
                            });
                            const env = cc.createAirPrefilteredEnvironment(filtered);
                            const tex = env.texture.getGFXTexture().gpuTexture.glTexture;
                            const gpu = Array.from(rgba(tex, 2, 1, 1, gl.TEXTURE_CUBE_MAP_POSITIVE_Y));
                            const expected = Array.from(filtered.faces[2].top);
                            env.dispose();
                            // Independent true linear HDR color target; capture, resolve, generate then read one float mip.
                            const node = new Node('HDR-mip-clear');
                            native.cameraNode.scene.addChild(node);
                            const camera = node.addComponent(Camera);
                            camera.visibility = 0;
                            camera.priority = -15;
                            camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
                            camera.clearColor = new Color(192, 96, 55, 255);
                            const hdr = createAirRenderTarget({
                                width: 40,
                                height: 24,
                                filter: 'linear',
                                colorMipmaps: true,
                                colorFormat: 'rgba16f',
                            });
                            const events = director.root.pipelineEvent;
                            const stamp = (nativeCamera) => {
                                if (nativeCamera !== camera.camera) return;
                                const previous = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
                                const scissor = gl.isEnabled(gl.SCISSOR_TEST);
                                gl.bindFramebuffer(
                                    gl.DRAW_FRAMEBUFFER,
                                    hdr.renderTexture.window.framebuffer.getGpuFramebuffer().glFramebuffer,
                                );
                                if (scissor) gl.disable(gl.SCISSOR_TEST);
                                gl.clearBufferfv(gl.COLOR, 0, new Float32Array([2.25, 1.5, 0.25, 1]));
                                if (scissor) gl.enable(gl.SCISSOR_TEST);
                                gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previous);
                            };
                            // The generator's camera-end listener is later than this stamp.
                            events.on(cc.PipelineEventType.RENDER_CAMERA_END, stamp);
                            hdr.attachCamera(camera);
                            draw();
                            events.off(cc.PipelineEventType.RENDER_CAMERA_END, stamp);
                            const allocated = hdr.texture.getGFXTexture();
                            const hdrBase = Array.from(
                                rgba(allocated.gpuTexture.glTexture, 0, 1, 1, gl.TEXTURE_2D, true),
                            );
                            const hdrTail = Array.from(
                                rgba(
                                    allocated.gpuTexture.glTexture,
                                    allocated.levelCount - 1,
                                    1,
                                    1,
                                    gl.TEXTURE_2D,
                                    true,
                                ),
                            );
                            hdr.dispose();
                            const msaa = createAirRenderTarget({
                                width: 32,
                                height: 18,
                                filter: 'linear',
                                colorMipmaps: true,
                                samples: 4,
                                sampleFallback: 'lower',
                            });
                            msaa.attachCamera(camera);
                            draw();
                            const msaaTex = msaa.texture.getGFXTexture();
                            const msaaBase = Array.from(rgba(msaaTex.gpuTexture.glTexture, 0, 1, 1));
                            const msaaTail = Array.from(
                                rgba(msaaTex.gpuTexture.glTexture, msaaTex.levelCount - 1, 1, 1),
                            );
                            proof.msaa = { samples: msaa.info.samples, base: msaaBase, tail: msaaTail };
                            msaa.dispose();
                            node.destroy();
                            proof.env = { gpu, expected, disposed: !gl.isTexture(tex) };
                            proof.hdr = { base: hdrBase, tail: hdrTail };
                        }
                        // Keep transport bounded: only a fixed interior ROI, unrelated to DOM state.
                        const crop = (rgbaBytes) => {
                            const output = [];
                            for (let y = 144; y < 240; y++)
                                for (let x = 192; x < 320; x++) {
                                    const p = (y * 512 + x) * 4;
                                    output.push(rgbaBytes[p], rgbaBytes[p + 1], rgbaBytes[p + 2]);
                                }
                            return output;
                        };
                        return { proof, sharp: crop(sharp), rough: crop(rough), error: gl.getError() };
                    },
                    { mode },
                );
                assert.equal(result.error, 0, mode);
                const p = result.proof;
                assert.equal(p.mips, mode === 'rough' || mode === 'both' ? 10 : 1);
                assert.deepEqual(
                    p.optics,
                    mode === 'legacy' ? [0, 1, 1, 1] : [entries.indexOf(mode), 1.25, Math.fround(0.85), 1],
                );
                assert.equal(p.baseMismatch, 0, 'level zero must match the raw capture');
                if (p.mips > 1) {
                    assert(
                        p.meanRGB.every((v, i) => Math.abs(v - p.tail[i]) < 8),
                        'last mip should spatially average stripes',
                    );
                    await page.evaluate(async () => {
                        const { game, director } = await import('cocosair');
                        globalThis.__oldMipTexture = __glassNative
                            .capture()
                            .sampledSceneColor.getGFXTexture().gpuTexture.glTexture;
                        director.resume();
                        game.resume();
                    });
                    await page.setViewportSize({ width: 301, height: 223 });
                    await page.waitForFunction(() => __glassNative.capture().sampledSceneColor.width === 301);
                    const resized = await page.evaluate(async () => {
                        const { game } = await import('cocosair');
                        const next = __glassNative.capture().sampledSceneColor.getGFXTexture();
                        const gl = game.canvas.getContext('webgl2');
                        const old = globalThis.__oldMipTexture;
                        return [
                            next.width,
                            next.height,
                            next.levelCount,
                            old !== next.gpuTexture.glTexture,
                            !gl.isTexture(old),
                        ];
                    });
                    assert.deepEqual(resized, [301, 223, 9, true, true]);
                    p.resize = resized;
                }
                if (p.env) {
                    assert.deepEqual(p.env.gpu, p.env.expected);
                    assert(p.env.disposed, 'owned environment GPU storage was released');
                }
                if (p.hdr) {
                    assert.deepEqual(p.hdr.base, [2.25, 1.5, 0.25, 1]);
                    assert.deepEqual(p.hdr.base, p.hdr.tail);
                    assert(p.msaa.base[0] > 100);
                    assert.deepEqual(p.msaa.base, p.msaa.tail);
                }
                images[mode] = result;
                reports[mode] = p;
            } finally {
                await page.close();
            }
        }
        const diff = (a, b) => a.reduce((total, v, i) => total + (Math.abs(v - b[i]) > 7 ? 1 : 0), 0);
        const changed = {
            projected: diff(images.legacy.sharp, images.projected.sharp),
            rough: diff(images.projected.rough, images.both.rough),
        };
        assert(changed.projected > 150 && changed.rough > 150, JSON.stringify(changed));
        assert.deepEqual(consoleErrors, []);
        const report = {
            browser: browser.version(),
            sdkSha256: createHash('sha256').update(fs.readFileSync(bundle)).digest('hex'),
            changed,
            modes: reports,
        };
        if (process.env.AIR_LIQUID_REPORT)
            fs.writeFileSync(process.env.AIR_LIQUID_REPORT, JSON.stringify(report, null, 2), { flag: 'wx' });
        console.log(JSON.stringify(report));
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
