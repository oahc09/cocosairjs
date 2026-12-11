// Build the SDK first; run with Playwright and an installed Chromium.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { launchOptions } = require('./browser-engines.cjs');

const bundle = fs.readFileSync(process.argv[2] || path.resolve(__dirname, '../../build/cocosair.module.js'));
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<canvas id="GameCanvas"></canvas>
<script type="module">
    import { createAirApp, Input, input, macro, view } from '/bundle.js';
    const canvas = document.querySelector('canvas');
    await createAirApp({ canvas });
    view.resizeWithBrowserSize(false);
    const frame = document.getElementById('GameDiv');
    const host = document.getElementById('Cocos3dGameContainer');
    window.touches = [];
    canvas.addEventListener('touchstart', (e) => window.trusted = e.isTrusted, { capture: true });
    input.on(Input.EventType.TOUCH_START, (e) => {
        const { x, y } = e.getLocation();
        window.touches.push({ x, y, hit: Math.abs(x - 182) < 4 && Math.abs(y - 576) < 4 });
    });
    window.layout = (rotate) => {
        view.setOrientation(rotate ? macro.ORIENTATION_LANDSCAPE : macro.ORIENTATION_AUTO);
        const rotation = getComputedStyle(frame).transform;
        Object.assign(frame.style, { position: 'absolute', top: '29px', left: rotate ? '401px' : '17px', margin: '0' });
        Object.assign(host.style, { position: 'absolute', inset: '0 auto auto 0', margin: '0' });
        Object.assign(canvas.style, { display: 'block', width: '364px', height: '384px', touchAction: 'none' });
        canvas.width = 728;
        canvas.height = 768;
        return { rotation, dpr: devicePixelRatio };
    };
</script>`;

async function main() {
    const server = http.createServer((req, res) => {
        if (req.url === '/bundle.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bundle);
        if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
        res.writeHead(404).end();
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    let browser;
    try {
        browser = await chromium.launch({ headless: true, ...launchOptions('chromium') });
        const page = await browser.newPage({
            viewport: { width: 420, height: 700 },
            userAgent:
                'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/132.0.0.0 Mobile Safari/537.36',
            isMobile: true,
            hasTouch: true,
            deviceScaleFactor: 2,
        });
        page.on('pageerror', (error) => console.error(error));
        for (const rotated of [false, true]) {
            for (const hit of [true, false]) {
                // A fresh page prevents the previous tap/focus and orientation from changing layout.
                await page.goto(`http://127.0.0.1:${server.address().port}/`);
                await page.waitForFunction(() => !!window.layout, null, { timeout: 15000 });
                const { rotation, dpr } = await page.evaluate((v) => window.layout(v), rotated);
                assert.equal(dpr, 2);
                assert.equal(rotation, rotated ? 'matrix(0, 1, -1, 0, 0, 0)' : 'matrix(1, 0, 0, 1, 0, 0)');
                const canvas = page.locator('#GameCanvas');
                assert.deepEqual(
                    await canvas.boundingBox(),
                    rotated ? { x: 17, y: 29, width: 384, height: 364 } : { x: 17, y: 29, width: 364, height: 384 },
                );
                assert.deepEqual(await canvas.evaluate((c) => [c.width, c.height]), [728, 768]);
                const point = rotated ? [305, 120] : [108, 125];
                if (!hit) point.forEach((value, i) => (point[i] = value + 12));
                const [x, y] = point;
                assert.equal(
                    await page.evaluate(([vx, vy]) => document.elementFromPoint(vx, vy)?.id, point),
                    'GameCanvas',
                );
                await page.touchscreen.tap(x, y);
                const observed = await page.evaluate(() => ({ trusted: window.trusted, hits: window.touches }));
                console.log(JSON.stringify({ rotated, expectedHit: hit, ...observed }));
                assert.deepEqual(
                    observed,
                    {
                        trusted: true,
                        hits: [hit ? { x: 182, y: 576, hit } : { x: 206, y: rotated ? 600 : 552, hit }],
                    },
                    rotated ? 'rotated' : 'unrotated',
                );
            }
        }
    } finally {
        await browser?.close();
        server.close();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
