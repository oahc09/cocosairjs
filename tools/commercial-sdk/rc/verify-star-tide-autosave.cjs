// Normal private test campaign with controlled quota failure in the game's own storage adapter.
const fs = require('fs'),
    { chromium } = require('playwright'),
    assert = require('node:assert/strict');
const [root, output, mode] = process.argv.slice(2);
(async () => {
    const { createInstalledGameServer } = await import('../game-content/offline-server.mjs');
    const { server } = createInstalledGameServer(root);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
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
            const original = Storage.prototype.setItem;
            window.__saveWitness = { fail: false, attempts: 0, errors: 0 };
            Storage.prototype.setItem = function (k, v) {
                if (k === 'air.star-tide-defense.save.v1') {
                    window.__saveWitness.attempts++;
                    if (window.__saveWitness.fail) {
                        window.__saveWitness.errors++;
                        throw new DOMException('Test quota unavailable', 'QuotaExceededError');
                    }
                }
                return original.call(this, k, v);
            };
        });
        const errs = [];
        page.on('pageerror', (e) => errs.push(String(e)));
        await page.goto(url);
        await page.waitForFunction(() => window.__ready === true);
        const snap = () => page.evaluate(() => window.__tide.inspect());
        const raw = () => page.evaluate(() => localStorage.getItem('air.star-tide-defense.save.v1'));
        const clicks = async (id) => {
            let s = await snap();
            const c = s.controls[id];
            assert(c, id);
            await page.waitForTimeout(180);
            await page.mouse.click(c.x, c.y);
            await page.waitForTimeout(260);
        };
        await clicks('new');
        await clicks('role-navigator');
        await clicks('map-lunar-basin');
        await page.waitForFunction(() => __tide.inspect().state?.tick >= 15 && __tide.inspect().state?.tick < 100);
        const original = await raw();
        assert(original);
        await page.evaluate(() => (__saveWitness.fail = true));
        await page.waitForFunction(() => __tide.inspect().state?.tick >= 210, null, { timeout: 120000 });
        const s = await snap(),
            n = await page.evaluate(() => ({ ...__saveWitness }));
        assert.equal(s.screen, 'game');
        assert.equal(await raw(), original);
        assert(n.errors > 0);
        const failures = n.errors;
        if (mode === 'baseline') assert(failures >= 40);
        else assert.equal(failures, 1);
        await page.screenshot({ path: output + '-during-failure.png' });
        await page.evaluate(() => (__saveWitness.fail = false));
        await page.waitForFunction(
            () => {
                const s = __tide.inspect();
                return s.lastSaved >= 300 && s.saveError === '';
            },
            null,
            { timeout: 120000 },
        );
        const recovered = await snap(),
            saved = await raw();
        assert.notEqual(saved, original);
        assert.equal(errs.length, 0);
        await page.screenshot({ path: output + '.png' });
        const recoveredTick = recovered.lastSaved;
        await page.reload();
        await page.waitForFunction(() => window.__ready === true);
        await clicks('continue');
        const resumed = await snap();
        assert(resumed.state.tick >= recoveredTick);
        fs.writeFileSync(
            output + '.json',
            JSON.stringify(
                {
                    mode,
                    failedAttempts: failures,
                    failedAtTick: s.state.tick,
                    previousSavePreserved: true,
                    recoveredTick,
                    resumedTick: resumed.state.tick,
                    pageErrors: errs,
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
