// Actual packaged Rune title observing a real saved game across page reloads.
const fs = require('node:fs'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
const [root, output, mode] = process.argv.slice(2);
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
        await page.addInitScript(() => {
            const write = Storage.prototype.setItem;
            window.__progressWrites = 0;
            Storage.prototype.setItem = function (k, v) {
                if (k === 'air.rune-exploration.progress.v1') window.__progressWrites++;
                return write.call(this, k, v);
            };
        });
        await page.goto(url);
        const ready = () => page.waitForFunction(() => window.__rune?.inspect().controls.new !== undefined);
        await ready();
        const state = () => page.evaluate(() => window.__rune.inspect());
        const click = async (id) => {
            const s = await state();
            const c = s.controls[id];
            assert(c, id);
            await page.waitForTimeout(190);
            await page.mouse.click(c.x, c.y, { delay: 85 });
            await page.waitForFunction((e) => window.__rune.inspect().epoch > e, s.epoch, { timeout: 90000 });
        };
        // Rune control metadata uses UI centers (same actual input path as verify-integrated-consumers.cjs).
        await click('new');
        await click('role-warden');
        await page.waitForFunction(() => localStorage.getItem('air.rune-exploration.v1') !== null);
        const saved = await page.evaluate(() => localStorage.getItem('air.rune-exploration.v1'));
        const raw = () => page.evaluate(() => localStorage.getItem('air.rune-exploration.progress.v1'));
        const probes = [];
        const inputs = [
            [
                'future',
                JSON.stringify({
                    version: 2,
                    victoriousRoles: ['warden'],
                    practiceComplete: true,
                    expansion: 'future-data',
                }),
            ],
            ['invalid', '{not-valid-json'],
        ];
        for (const [name, value] of inputs) {
            await page.evaluate((v) => localStorage.setItem('air.rune-exploration.progress.v1', v), value);
            await page.reload();
            await ready();
            const s = await state(),
                after = await raw(),
                writes = await page.evaluate(() => window.__progressWrites);
            assert.equal(await page.evaluate(() => localStorage.getItem('air.rune-exploration.v1')), saved);
            const preserved = after === value;
            if (mode === 'baseline') {
                assert.equal(preserved, false);
                assert(writes >= 1);
            } else {
                assert.equal(preserved, true);
                assert.equal(writes, 0);
                assert(s.notice.length > 0);
            }
            probes.push({ name, preserved, writes, notice: s.notice });
        }
        await page.evaluate(() =>
            localStorage.setItem(
                'air.rune-exploration.progress.v1',
                JSON.stringify({
                    version: 1,
                    victoriousRoles: [],
                    maxBosses: 0,
                    discoveredCards: [],
                    practiceComplete: false,
                }),
            ),
        );
        await page.reload();
        await ready();
        const valid = await raw();
        assert(JSON.parse(valid).discoveredCards.length > 0);
        await page.reload();
        await ready();
        assert.equal(await raw(), valid);
        assert.equal(await page.evaluate(() => window.__progressWrites), 0);
        fs.writeFileSync(
            output,
            JSON.stringify(
                {
                    mode,
                    probes,
                    validIdempotent: true,
                    actualSavePreserved: true,
                    discoveredCards: JSON.parse(valid).discoveredCards.length,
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
