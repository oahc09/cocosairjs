/* Focused local Chromium check. Writes a new attempt, separate from Gallery evidence. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');
const { transformSync } = require('esbuild');
const { launchOptions } = require('./browser-engines.cjs');
const { serveStaticFile } = require('./static-file-response.cjs');

const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
assert(args.out, 'Use --out=<new-directory> [--bundle=<sdk.js>] [--chrome=<executable>]');
const root = path.resolve(__dirname, '../..');
const out = path.resolve(root, args.out);
const bundle = path.resolve(root, args.bundle || 'build/cocosair.module.js');
const dir = path.join(root, 'examples/liquid-glass-hud');
fs.mkdirSync(out);
const report = { completed: false, subset: true, cases: [], errors: [] };
const sourceFiles = [
    'index.html',
    'styles.css',
    'src/main.ts',
    'src/materials.ts',
    '../shader-glass/src/effect.generated.ts',
];
report.fingerprints = Object.fromEntries(
    [bundle, __filename, ...sourceFiles.map((file) => path.resolve(dir, file))].map((file) => [
        path.relative(root, file).replaceAll(path.sep, '/'),
        createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    ]),
);

const routes = new Map([
    ['/styles.css', path.join(dir, 'styles.css')],
    ['/src/main.ts', path.join(dir, 'src/main.ts')],
    ['/src/materials.js', path.join(dir, 'src/materials.ts')],
    ['/shader-glass/src/effect.generated.js', path.resolve(dir, sourceFiles[4])],
]);
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost').pathname;
    if (url === '/favicon.ico') return res.writeHead(204).end();
    if (url === '/') {
        const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
        return res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end(
                html.replace(
                    '</head>',
                    '<script type="importmap">{"imports":{"cocosair":"/engine.js"}}</script></head>',
                ),
            );
    }
    if (url === '/engine.js') return serveStaticFile(req, res, bundle, 'text/javascript');
    const file = routes.get(url);
    if (!file) return res.writeHead(404).end();
    if (file.endsWith('.css')) return serveStaticFile(req, res, file, 'text/css');
    return res
        .writeHead(200, { 'Content-Type': 'text/javascript' })
        .end(transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'esm', sourcefile: file }).code);
});

function difference(a, b, rect, dpr) {
    const x0 = Math.max(0, Math.floor(rect.x * dpr));
    const y0 = Math.max(0, Math.floor(rect.y * dpr));
    const x1 = Math.min(a.width, Math.ceil((rect.x + rect.width) * dpr));
    const y1 = Math.min(a.height, Math.ceil((rect.y + rect.height) * dpr));
    let changed = 0;
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
            const start = (y * a.width + x) * 4;
            const delta = [0, 1, 2].reduce((sum, c) => sum + Math.abs(a.data[start + c] - b.data[start + c]), 0);
            if (delta > 12) changed++;
        }
    }
    return changed;
}

function summarize(values) {
    if (!values.length) return null;
    const sorted = values.toSorted((a, b) => a - b);
    return {
        samples: sorted.length,
        p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
        p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
        p99: sorted[Math.ceil(sorted.length * 0.99) - 1],
    };
}

async function collectPerf(page, count) {
    const start = await page.evaluate(() => {
        const probe = window.__liquidGlassHud;
        probe.startPerf();
        const target = probe.captureHandles().target;
        window.__hudPerfTarget = target;
        return { ...probe.snapshot(), draws: window.__hudCaptureDraws(target) };
    });
    await page.waitForFunction(
        ([frame, count]) => window.__liquidGlassHud.snapshot().frame >= frame + count,
        [start.frame, count],
    );
    const raw = await page.evaluate(async () => {
        const probe = window.__liquidGlassHud;
        const end = probe.snapshot();
        const draws = window.__hudCaptureDraws(window.__hudPerfTarget);
        return { end, draws, ...(await probe.stopPerf()) };
    });
    const frames = raw.end.frame - start.frame;
    assert.equal(raw.end.captures - start.captures, frames);
    assert.equal(raw.draws - start.draws, frames, 'one native orbital draw into the shared FBO per frame');
    assert(raw.end.elapsed > start.elapsed);
    assert.equal(raw.sample.captureCounts.length, frames);
    assert(raw.sample.captureCounts.every((value) => value === 1));
    return {
        raw,
        summary: {
            frames,
            visibleSurfaces: raw.end.panels,
            captures: raw.end.captures - start.captures,
            nativeCaptureDraws: raw.draws - start.draws,
            frameMs: summarize(raw.sample.frames),
            cpuDrawMs: summarize(raw.sample.cpu),
            gpuMs: raw.gpuStatus === 'available' ? summarize(raw.gpu) : null,
            gpuStatus: raw.gpuStatus,
            gpuUnread: raw.unread,
        },
    };
}

function pixelAt(image, x, y, dpr) {
    const index = (Math.floor(y * dpr) * image.width + Math.floor(x * dpr)) * 4;
    return Array.from(image.data.subarray(index, index + 3));
}

async function runCase(browser, configuration) {
    const { name, width, height, dpr } = configuration;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    const evidence = { ...configuration, status: 'running' };
    report.cases.push(evidence);
    try {
        page.on('pageerror', (error) => report.errors.push(String(error.stack)));
        page.on('console', (entry) => {
            if (entry.type() === 'error') report.errors.push(entry.text());
        });
        await page.addInitScript(() => {
            // Observe actual draws to the attachment used by the capture camera.
            const gl = WebGL2RenderingContext.prototype;
            const activeDraw = new WeakMap();
            const counts = new WeakMap();
            const bind = gl.bindFramebuffer;
            const createBuffer = gl.createBuffer;
            window.__hudBufferWatch = null;
            gl.createBuffer = function () {
                const buffer = createBuffer.call(this);
                if (buffer) window.__hudBufferWatch?.push(buffer);
                return buffer;
            };
            gl.bindFramebuffer = function (kind, framebuffer) {
                if (kind === this.FRAMEBUFFER || kind === this.DRAW_FRAMEBUFFER) activeDraw.set(this, framebuffer);
                return bind.apply(this, arguments);
            };
            for (const method of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
                const original = gl[method];
                gl[method] = function () {
                    const framebuffer = activeDraw.get(this);
                    if (framebuffer) counts.set(framebuffer, (counts.get(framebuffer) || 0) + 1);
                    return original.apply(this, arguments);
                };
            }
            window.__hudCaptureDraws = (framebuffer) => counts.get(framebuffer) || 0;
        });
        await page.goto(`http://127.0.0.1:${server.address().port}/?probe`);
        await page.waitForFunction(() => window.__liquidGlassHud?.snapshot().frame >= 12);
        const snapshot = () => page.evaluate(() => window.__liquidGlassHud.snapshot());
        const afterFrames = (amount = 2) =>
            page.waitForFunction(
                (next) => window.__liquidGlassHud.snapshot().frame >= next,
                evidence.lastFrame + amount,
            );
        const wait = async (count = 2) => {
            evidence.lastFrame = (await snapshot()).frame;
            await afterFrames(count);
        };
        const shot = async (label) =>
            PNG.sync.read(await page.screenshot({ path: path.join(out, name + '-' + label + '.png') }));
        const initial = await snapshot();
        assert.deepEqual(initial.canvas, [width * dpr, height * dpr]);
        assert.deepEqual(initial.css, [width, height]);
        assert.equal(initial.panels, 4);
        assert.equal(initial.lastCaptureCount, 1);
        assert.equal(initial.target.framebufferComplete, true);
        assert.deepEqual([initial.target.width, initial.target.height], initial.canvas);
        evidence.initial = initial;
        // Freeze only the scene motion to enable actual pixel comparisons.
        const button = page.getByRole('button', { name: 'Pause orbit' });
        await button.click();
        await page.waitForFunction(
            () => window.__liquidGlassHud.snapshot().paused && window.__liquidGlassHud.snapshot().pressAmount < 0.01,
        );
        const glass = await shot('visible');
        const panel = await page.locator('#observation').boundingBox();
        await page.evaluate(() => window.__liquidGlassHud.setGlassVisible(false));
        await wait();
        const clear = await shot('glass-off');
        evidence.panelChangedPixels = difference(glass, clear, panel, dpr);
        assert(evidence.panelChangedPixels > panel.width * panel.height * dpr * dpr * 0.3);
        await page.evaluate(() => window.__liquidGlassHud.setGlassVisible(true));
        await wait();
        const press = await page.locator('#transport').boundingBox();
        await page.waitForFunction(() => {
            const current = window.__liquidGlassHud.snapshot();
            return Math.abs(current.lensX - current.lensTargetX) < 0.1;
        });
        const liftFrom = (await snapshot()).lensBounds;
        await page.mouse.move(press.x + press.width / 2, press.y + press.height / 2);
        await page.mouse.down();
        await page.waitForFunction(
            ([origin, target]) => {
                const s = window.__liquidGlassHud.snapshot();
                return Math.abs(s.lensTargetBounds?.x - target) < 0.1 && s.lensX > origin + 2 && s.lensX < target - 2;
            },
            [liftFrom.x, press.x],
        );
        evidence.crossLens = { start: liftFrom, transit: (await snapshot()).lensBounds, destination: press };
        await page.waitForFunction(() => window.__liquidGlassHud.snapshot().pressAmount > 0.8);
        evidence.heldAmount = (await snapshot()).pressAmount;
        const down = await shot('pressed');
        evidence.pressChangedPixels = difference(glass, down, press, dpr);
        assert(evidence.pressChangedPixels > press.width * press.height * dpr * dpr * 0.08);
        if (name === 'desktop-dpr1') {
            const outside = { x: press.x - 24, y: press.y, width: 18, height: press.height };
            assert(difference(glass, down, outside, dpr) > 20, 'held droplet extends beyond the button');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.waitForFunction(() => {
                const s = window.__liquidGlassHud.snapshot();
                return s.reducedMotion && s.pressAmount === 1 && s.lensX === s.lensTargetX;
            });
            await wait();
            const rest = await shot('reduce-while-pressed');
            evidence.liveReducedOutsideChangedPixels = difference(glass, rest, outside, dpr);
            assert.equal(evidence.liveReducedOutsideChangedPixels, 0);
            await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        await page.mouse.move(width / 2, 10);
        await page.mouse.up();
        await page.waitForFunction(() => window.__liquidGlassHud.snapshot().pressAmount < 0.02);
        await page.waitForFunction(() => {
            const s = window.__liquidGlassHud.snapshot();
            const selected = document.querySelector('input[name="spectrum"]:checked').parentElement;
            const origin =
                selected.getBoundingClientRect().left - document.querySelector('canvas').getBoundingClientRect().left;
            return Math.abs(s.lensTargetBounds?.x - origin) < 0.05 && Math.abs(s.lensX - origin) < 0.1;
        });
        assert.equal((await snapshot()).paused, true, 'release outside should not toggle orbit');
        const slide = await page.evaluate(async () => {
            const probe = window.__liquidGlassHud;
            const values = [];
            const done = new Promise((resolve) => {
                const next = () => {
                    values.push(probe.snapshot());
                    if (values.length < 28) requestAnimationFrame(next);
                    else resolve();
                };
                document
                    .querySelector('input[value="1"]')
                    .addEventListener('change', () => requestAnimationFrame(next), {
                        once: true,
                    });
            });
            window.__hudSlide = { values, done };
            return probe.snapshot().lensX;
        });
        await page.locator('input[value="1"]').click();
        const pathSamples = await page.evaluate(async () => {
            await window.__hudSlide.done;
            return window.__hudSlide.values.map(({ lensX, lensTargetX }) => ({ lensX, lensTargetX }));
        });
        const goal = pathSamples.at(-1).lensTargetX;
        assert(pathSamples.some(({ lensX }) => lensX > slide + 2 && lensX < goal - 2));
        assert(Math.abs(pathSamples.at(-1).lensX - goal) < 1.5);
        evidence.lens = { start: slide, target: goal, pathSamples };
        const thermal = await shot('thermal');
        evidence.modeChangedPixels = difference(
            glass,
            thermal,
            { x: width * 0.53, y: height * 0.18, width: width * 0.35, height: height * 0.5 },
            dpr,
        );
        assert(evidence.modeChangedPixels > 1000);
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => window.__liquidGlassHud.snapshot().selected === 2);
        await wait();
        const motionless = await shot('currents');
        const join = await page.evaluate(() => window.__liquidGlassHud.fusion('add'));
        await wait();
        const fused = pixelAt(await shot('droplet-fused'), join.x, join.y, dpr);
        await page.evaluate(() => window.__liquidGlassHud.fusion('hard'));
        await wait();
        const hard = pixelAt(await shot('droplet-hard'), join.x, join.y, dpr);
        const original = pixelAt(motionless, join.x, join.y, dpr);
        assert.deepEqual(hard, original, 'zero softness leaves the gap open');
        assert(fused[0] - hard[0] > 35 && fused[2] - hard[2] > 35, 'smooth SDF union draws inside the gap');
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.fusion('clear')), 4);
        evidence.fusion = { point: join, fused, hard, original };
        const area = await page.evaluate(() => window.__liquidGlassHud.overlap('add'));
        await wait();
        const middle = (image) => pixelAt(image, area.x + area.width / 2, area.y + area.height / 2, dpr);
        const blue = middle(await shot('overlap-blue'));
        assert(blue[2] - blue[0] > 50);
        await assert.rejects(
            page.evaluate(() => window.__liquidGlassHud.overlap('invalid')),
            /blur must be finite/,
        );
        await wait();
        assert.deepEqual(middle(await shot('overlap-invalid')), blue);
        await page.evaluate(() => window.__liquidGlassHud.overlap('reverse'));
        await wait();
        const red = middle(await shot('overlap-red'));
        assert(red[0] - red[2] > 50);
        await page.evaluate(() => window.__liquidGlassHud.overlap('tie'));
        await wait();
        assert.deepEqual(middle(await shot('overlap-tie')), blue);
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.overlap('remove')), 5);
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.overlap('remove')), 5);
        await assert.rejects(
            page.evaluate(() => window.__liquidGlassHud.overlap('reverse')),
            /surface has been disposed/,
        );
        await wait();
        assert.deepEqual(middle(await shot('overlap-remove')), blue);
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.overlap('clear')), 4);
        await wait();
        assert.deepEqual(middle(await shot('overlap-clear')), middle(motionless));
        evidence.overlap = { center: [area.x + area.width / 2, area.y + area.height / 2], blue, red };

        const extra = await page.evaluate(() => {
            window.__hudBufferWatch = [];
            return window.__liquidGlassHud.extraLayer(true);
        });
        assert(extra.shared);
        await wait(4);
        const extraX = extra.area.x + extra.area.width / 2;
        const extraY = extra.area.y + extra.area.height / 2;
        const extraPixel = pixelAt(await shot('second-layer'), extraX, extraY, dpr);
        assert(extraPixel[0] - extraPixel[2] > 50);
        const buffersBefore = await page.evaluate(() => {
            const gl = document.querySelector('canvas').getContext('webgl2');
            return window.__hudBufferWatch.filter((buffer) => gl.isBuffer(buffer)).length;
        });
        assert(buffersBefore >= 2);
        assert.deepEqual(await page.evaluate(() => window.__liquidGlassHud.extraLayer(false)), {
            disposed: true,
            captureAlive: true,
        });
        await wait(6);
        const objectsRetired = await page.evaluate(() => {
            const gl = document.querySelector('canvas').getContext('webgl2');
            const remaining = window.__hudBufferWatch.filter((buffer) => gl.isBuffer(buffer)).length;
            window.__hudBufferWatch = null;
            return { remaining, captureAlive: gl.isTexture(window.__liquidGlassHud.captureHandles().texture) };
        });
        assert.deepEqual(objectsRetired, { remaining: 0, captureAlive: true });
        assert.deepEqual(
            pixelAt(await shot('second-layer-released'), extraX, extraY, dpr),
            pixelAt(motionless, extraX, extraY, dpr),
        );
        evidence.secondLayer = { shared: true, buffersBefore, ...objectsRetired };

        // Resize with live attachments and prove the retired texture and FBO actually became invalid.
        await page.evaluate(() => (window.__hudOldTarget = window.__liquidGlassHud.captureHandles()));
        await page.setViewportSize({ width: width - 8, height: height - 12 });
        await page.waitForFunction(
            ([w, h]) =>
                window.__liquidGlassHud.snapshot().target.width === w &&
                window.__liquidGlassHud.snapshot().target.height === h,
            [(width - 8) * dpr, (height - 12) * dpr],
        );
        await wait(8);
        evidence.retiredOnResize = await page.evaluate(() => {
            const gl = document.querySelector('canvas').getContext('webgl2');
            const { texture, target } = window.__hudOldTarget;
            return !gl.isTexture(texture) && !gl.isFramebuffer(target);
        });
        assert.equal(evidence.retiredOnResize, true);
        await page.setViewportSize({ width, height });
        await page.waitForFunction(
            ([w, h]) => {
                const target = window.__liquidGlassHud.snapshot().target;
                return target.width === w && target.height === h;
            },
            [width * dpr, height * dpr],
        );
        await page.getByRole('button', { name: 'Resume orbit' }).click();
        await wait(12);
        const standard = await collectPerf(page, 180);
        evidence.perf = standard.summary;
        fs.writeFileSync(path.join(out, name + '-perf-raw.json'), JSON.stringify(standard.raw, null, 2) + '\n');
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.stress(28)), 32);
        await wait(12);
        const stress = await collectPerf(page, 120);
        evidence.stressPerf = stress.summary;
        fs.writeFileSync(
            path.join(out, name + '-32-surfaces-perf-raw.json'),
            JSON.stringify(stress.raw, null, 2) + '\n',
        );
        assert.equal(await page.evaluate(() => window.__liquidGlassHud.stress(0)), 4);
        evidence.release = await page.evaluate(() => window.__liquidGlassHud.close());
        assert.equal(evidence.release.result.status, 'released');
        assert.equal(evidence.release.cleaned, true);
        assert.equal(evidence.release.contextLost, false);
        assert.equal(evidence.release.textureAlive, false);
        assert.equal(evidence.release.framebufferAlive, false);
        assert(evidence.release.bufferCount >= 2);
        assert.equal(evidence.release.buffersAlive, 0);
        assert.equal(evidence.release.materialsAlive, 0);
        evidence.status = 'PASS';
    } finally {
        await context.close();
    }
}

async function runAccessibility(browser, dpr, fallback) {
    const context = await browser.newContext({
        viewport: { width: 960, height: 700 },
        deviceScaleFactor: dpr,
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const name = (fallback ? 'css-fallback' : 'reduced-motion') + '-dpr' + dpr;
    try {
        page.on('pageerror', (error) => report.errors.push(String(error.stack)));
        if (fallback) {
            await page.addInitScript(() => {
                const get = HTMLCanvasElement.prototype.getContext;
                HTMLCanvasElement.prototype.getContext = function (kind) {
                    return kind === 'webgl2' || kind === 'webgl' ? null : get.apply(this, arguments);
                };
            });
        }
        await page.goto(`http://127.0.0.1:${server.address().port}/?probe`);
        if (fallback) {
            await page.waitForFunction(() => document.querySelector('#signal').textContent === 'CSS controls');
        } else {
            await page.waitForFunction(() => window.__liquidGlassHud?.snapshot().frame >= 8);
        }
        await page.getByRole('radio').first().focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.querySelector('#mode-title').textContent === 'Thermal spectrum');
        const pathFor = (suffix) => path.join(out, `${name}-${suffix}.png`);
        if (fallback) {
            assert.equal(await page.locator('html').getAttribute('data-renderer'), 'fallback');
            assert.equal(await page.locator('#observation[data-air-glass-fallback]').count(), 1);
            assert.equal(await page.locator('label[data-air-glass-lens]:has(input[value="1"]:checked)').count(), 1);
            assert.equal(await page.evaluate(() => !!window.__liquidGlassHud), false);
            await page.getByRole('button', { name: 'Resume orbit' }).focus();
            await page.keyboard.press('Space');
            assert.equal(await page.getByRole('button', { name: 'Pause orbit' }).getAttribute('aria-pressed'), 'false');
            await page.screenshot({ path: pathFor('controls') });
            await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
            assert.equal(await page.locator('[data-air-glass-fallback], [data-air-glass-lens]').count(), 0);
            report.accessibility.push({ name, status: 'PASS', cssMarkersRetired: true });
        } else {
            await page.waitForFunction(() => {
                const s = window.__liquidGlassHud.snapshot();
                return s.selected === 1 && s.lensX === s.lensTargetX;
            });
            const state = await page.evaluate(() => window.__liquidGlassHud.snapshot());
            assert(state.reducedMotion && state.paused && state.elapsed === 0);
            assert.deepEqual(state.lensBounds, state.lensTargetBounds);
            const transport = page.locator('#transport');
            const rect = await transport.boundingBox();
            await page.keyboard.press('Tab');
            assert(await transport.evaluate((button) => button === document.activeElement));
            await page.waitForFunction((x) => {
                const s = window.__liquidGlassHud.snapshot();
                return Math.abs(s.lensX - x) < 0.1 && s.lensX === s.lensTargetX;
            }, rect.x);
            const before = PNG.sync.read(await page.screenshot({ path: pathFor('focus') }));
            await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
            await page.mouse.down();
            await page.waitForFunction(() => window.__liquidGlassHud.snapshot().pressAmount === 1);
            const pressed = PNG.sync.read(await page.screenshot({ path: pathFor('pressed') }));
            assert.equal(
                difference(before, pressed, { x: rect.x - 24, y: rect.y, width: 20, height: rect.height }, dpr),
                0,
            );
            await page.mouse.move(10, 10);
            await page.mouse.up();
            const release = await page.evaluate(() => window.__liquidGlassHud.close());
            assert.equal(release.result.status, 'released');
            assert.equal(release.textureAlive, false);
            report.accessibility.push({
                name,
                status: 'PASS',
                snappedAcrossControls: true,
                outsidePressChangedPixels: 0,
            });
        }
    } finally {
        await context.close();
    }
}

(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        browser = await chromium.launch({
            ...launchOptions('chromium'),
            ...(args.chrome ? { executablePath: args.chrome } : {}),
            headless: false,
        });
        report.browser = browser.version();
        const session = await browser.newBrowserCDPSession();
        report.gpu = (await session.send('SystemInfo.getInfo')).gpu.auxAttributes.glRenderer;
        await session.detach();
        for (const configuration of [
            { name: 'desktop-dpr1', width: 1440, height: 900, dpr: 1 },
            { name: 'desktop-dpr2', width: 1440, height: 900, dpr: 2 },
            { name: 'portrait-dpr2', width: 390, height: 844, dpr: 2 },
        ])
            await runCase(browser, configuration);
        report.accessibility = [];
        for (const dpr of [1, 2]) {
            await runAccessibility(browser, dpr, false);
            await runAccessibility(browser, dpr, true);
        }
        assert.deepEqual(report.errors, []);
        report.completed = true;
    } catch (error) {
        report.failure = String(error.stack);
        console.error(report.failure);
        process.exitCode = 1;
    } finally {
        await browser?.close();
        await new Promise((resolve) => server.close(resolve));
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
        if (report.completed)
            console.log(JSON.stringify(report.cases.map(({ name, status, perf }) => ({ name, status, perf }))));
    }
})();
