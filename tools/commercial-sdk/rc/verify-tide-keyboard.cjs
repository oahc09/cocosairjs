// Actual packaged gameplay, trusted browser keyboard events; not a physical controller witness.
const fs = require('fs'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
const [root, output] = process.argv.slice(2);
(async () => {
    const { createInstalledGameServer } = await import('../game-content/offline-server.mjs'),
        { server } = createInstalledGameServer(root);
    await new Promise((r, j) => {
        server.once('error', j);
        server.listen(0, '127.0.0.1', r);
    });
    let browser;
    try {
        const url = 'http://127.0.0.1:' + server.address().port + '/';
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        const errs = [];
        page.on('pageerror', (e) => errs.push(String(e)));
        await page.goto(url);
        await page.waitForFunction(() => window.__ready === true);
        const state = () => page.evaluate(() => __tide.inspect());
        const click = async (id) => {
            const s = await state(),
                c = s.controls[id];
            assert(c, id);
            await page.waitForTimeout(175);
            await page.mouse.click(c.x, c.y, { delay: 85 });
            await page.waitForFunction((e) => __tide.inspect().epoch > e, s.epoch, { timeout: 60000 });
        };
        await click('new');
        await click('role-navigator');
        await click('map-lunar-basin');
        const x = (await state()).state.player.x;
        await page.keyboard.down('ArrowRight');
        await page.waitForFunction((x) => __tide.inspect().state.player.x > x + 10, x);
        assert.equal((await state()).input.x, 1);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => __tide.inspect().screen === 'pause');
        const paused = await state();
        assert.equal(paused.input.x, 0);
        assert.equal(paused.input.y, 0);
        await page.waitForTimeout(400);
        assert.equal((await state()).state.tick, paused.state.tick);
        await page.keyboard.up('ArrowRight');
        await click('settings');
        await click('controls');
        const old = (await state()).inputBindings.keyboard.dash[0];
        await click('dash-key');
        const remap = (await state()).inputBindings.keyboard.dash[0];
        assert.notEqual(remap, old);
        await click('back');
        await click('back');
        await click('resume');
        const resumed = await state();
        assert.equal(resumed.input.x, 0);
        assert.equal(resumed.input.y, 0);
        await page.reload();
        await page.waitForFunction(() => window.__ready === true);
        assert.equal((await state()).inputBindings.keyboard.dash[0], remap);
        await click('continue');
        assert.equal((await state()).input.x, 0);
        assert.equal((await state()).screen, 'game');
        assert.equal(errs.length, 0);
        fs.writeFileSync(
            output,
            JSON.stringify(
                {
                    scope: 'Actual software browser trusted keyboard and menu controls, not physical gamepad',
                    moved: true,
                    pausedTick: paused.state.tick,
                    pausedAfter400Ms: paused.state.tick,
                    resumeNeutral: true,
                    oldDash: old,
                    newDash: remap,
                    reloadPersisted: true,
                    errors: errs,
                },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
