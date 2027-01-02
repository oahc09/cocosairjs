// Run after npm run build. AIR_TAB_BASELINE=1 expects the old focus trap (for an A/B run).
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { verifySourceBinding } = require('../build/source-binding.cjs');
const { launchOptions } = require('./browser-engines.cjs');
const { startExampleServer } = require('./competitive/competitive-example-server.cjs');

async function main() {
    const root = path.resolve(__dirname, '../..');
    const bundle = process.env.AIR_TAB_BUNDLE || path.join(root, 'build/cocosair.module.js');
    const baseline = process.env.AIR_TAB_BASELINE === '1';
    const bytes = fs.readFileSync(bundle);
    const binding = baseline ? null : verifySourceBinding(root, bundle);
    if (binding) assert.equal(binding.matches, true, JSON.stringify(binding));
    const browser = await chromium.launch(launchOptions('chromium'));
    const server = await startExampleServer(root);
    try {
        const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('**/build/cocosair.module.js', (r) =>
            r.fulfill({ contentType: 'text/javascript', body: bytes }),
        );
        await page.goto(server.origin + '/test/fixtures/air-input/index.html');
        await page.waitForFunction(() => window.__airInputProbe?.state.ready);
        await page.evaluate(async () => {
            const { input, Input } = await import('/build/cocosair.module.js');
            window.keys = [];
            window.bubbled = [];
            for (const type of [Input.EventType.KEY_DOWN, Input.EventType.KEY_PRESSING, Input.EventType.KEY_UP])
                input.on(type, (ev) => window.keys.push([type, ev.keyCode]));
            const add = (where, id) => {
                const b = document.createElement('button');
                b.id = id;
                b.textContent = id;
                window.clicks = 0;
                b.onclick = () => window.clicks++;
                document.querySelector('#GameDiv')[where](b);
            };
            add('before', 'before');
            add('after', 'toolbar');
            window.addEventListener('keydown', (e) =>
                window.bubbled.push([e.code, e.target.id, e.defaultPrevented, e.isTrusted]),
            );
        });
        const canvas = page.locator('canvas');
        const focus = () => page.evaluate(() => document.activeElement.id);
        const keys = () =>
            page.evaluate(async () => {
                await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                return window.keys.splice(0);
            });
        const dom = () => page.evaluate(() => window.bubbled.splice(0));
        const navigation = [];
        const nav = async (press, id) => {
            const from = await focus();
            await page.keyboard.press(press);
            const to = await focus();
            assert.equal(to, id);
            navigation.push({ from, press, to });
        };
        const pair = (code) => [
            ['keydown', code],
            ['keyup', code],
        ];
        const gameplay = async (names, codes) => {
            for (const name of names) await page.keyboard.press(name);
            assert.deepEqual(await keys(), codes.flatMap(pair));
            assert.deepEqual(await dom(), []);
        };
        await canvas.focus();
        await gameplay(['Tab', 'ArrowLeft', 'q', 'Space'], [9, 37, 81, 32]);
        assert.equal(await focus(), 'GameCanvas');
        await canvas.evaluate((c) => {
            c.dataset.airTabNavigation = 'browser';
        });
        if (baseline) {
            await nav('Tab', 'GameCanvas');
            assert.deepEqual(await keys(), pair(9));
            assert.deepEqual(await dom(), []);
        } else {
            await nav('Tab', 'toolbar');
            assert.deepEqual(await keys(), []);
            assert.deepEqual(await dom(), [['Tab', 'GameCanvas', false, true]]);
            await nav('Shift+Tab', 'GameCanvas');
            assert.deepEqual(await keys(), []);
            await dom();
            await nav('Shift+Tab', 'before');
            assert.deepEqual(await keys(), pair(16));
            assert.deepEqual(await dom(), [['Tab', 'GameCanvas', false, true]]);
            await nav('Tab', 'GameCanvas');
            assert.deepEqual(await keys(), []);
            await dom();
            await gameplay(['ArrowLeft', 'q', 'Space'], [37, 81, 32]);
            await page.keyboard.down('q');
            await nav('Tab', 'toolbar');
            await page.keyboard.up('q');
            assert.deepEqual(await keys(), pair(81));
            await nav('Space', 'toolbar');
            await nav('Enter', 'toolbar');
            assert.equal(await page.evaluate(() => window.clicks), 2);
            await nav('Tab', 'editable');
            await page.keyboard.type('q hello');
            await page.keyboard.press('Home');
            await page.keyboard.press('ArrowRight');
            assert.deepEqual(await page.locator('#editable').evaluate((e) => [e.value, e.selectionStart]), [
                'q hello',
                1,
            ]);
            assert.deepEqual(await keys(), []);
            await page.locator('canvas').focus();
            await canvas.evaluate((c) => {
                delete c.dataset.airTabNavigation;
            });
            await dom();
            await gameplay(['Tab'], [9]);
            assert.equal(await focus(), 'GameCanvas');
        }
        assert.deepEqual(errors, []);
        console.log(
            JSON.stringify({
                passed: true,
                baseline,
                browser: browser.version(),
                sdkSha256: createHash('sha256').update(bytes).digest('hex'),
                focus: await focus(),
                navigation,
                boundSourceCount: binding?.compared ?? null,
                errors,
            }),
        );
    } finally {
        await browser.close();
        await server.close();
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
