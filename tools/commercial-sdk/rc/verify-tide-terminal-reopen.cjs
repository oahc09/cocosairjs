// Reopen the same real persistent profile after a naturally completed campaign. Never seed localStorage.
const fs = require('node:fs'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
const [root, profile, checkpointFile, output] = process.argv.slice(2);
(async () => {
    const checkpoint = JSON.parse(fs.readFileSync(checkpointFile));
    assert.equal(checkpoint.phase, 'victory');
    assert.equal(checkpoint.savedTick, 36000);
    const origin = new URL(checkpoint.origin);
    assert.equal(origin.hostname, '127.0.0.1');
    const { createInstalledGameServer } = await import('../game-content/offline-server.mjs'),
        { server } = createInstalledGameServer(root);
    await new Promise((r, j) => {
        server.once('error', j);
        server.listen(Number(origin.port), '127.0.0.1', r);
    });
    let ctx;
    try {
        ctx = await chromium.launchPersistentContext(profile, {
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            viewport: { width: 1280, height: 720 },
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const page = await ctx.newPage();
        await page.route('**/*', (r) =>
            r
                .request()
                .url()
                .startsWith(origin.origin + '/')
                ? r.continue()
                : r.abort(),
        );
        await page.goto(origin.origin + '/');
        await page.waitForFunction(() => window.__ready === true);
        const raw = await page.evaluate(() => localStorage.getItem('air.star-tide-defense.save.v1'));
        assert.equal(raw, checkpoint.raw);
        const before = await page.evaluate(() => __tide.inspect()),
            c = before.controls.continue;
        assert(c);
        await page.waitForTimeout(180);
        await page.mouse.click(c.x, c.y, { delay: 85 });
        await page.waitForFunction(() => __tide.inspect().screen === 'result');
        const s = await page.evaluate(() => __tide.inspect());
        assert.equal(s.state.phase, 'victory');
        assert.equal(s.state.tick, 36000);
        assert.equal(s.state.defeatedBosses.length, 3);
        await page.screenshot({ path: output + '.png' });
        fs.writeFileSync(
            output + '.json',
            JSON.stringify(
                {
                    scope: 'Real persistent same-origin browser profile reopened after process exited; no localStorage seeding.',
                    exactStoredRecord: true,
                    phase: s.state.phase,
                    tick: s.state.tick,
                    bosses: s.state.defeatedBosses,
                    screen: s.screen,
                },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    } finally {
        if (ctx) await ctx.close();
        await new Promise((r) => server.close(r));
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
