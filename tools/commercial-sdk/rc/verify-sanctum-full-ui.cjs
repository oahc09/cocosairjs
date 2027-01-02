// Actual full guided browser run. Authored solutions are supplied explicitly; this measures
// UI traversal, not a first-time player or the 60–90 minute independent usability target.
const fs = require('fs'),
    path = require('path'),
    assert = require('node:assert/strict'),
    { performance } = require('node:perf_hooks'),
    { chromium } = require('playwright');
const [root, output] = process.argv.slice(2);
(async () => {
    const { createInstalledGameServer } = await import('../game-content/offline-server.mjs'),
        { server } = createInstalledGameServer(root);
    await new Promise((r, j) => {
        server.once('error', j);
        server.listen(0, '127.0.0.1', r);
    });
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    let browser;
    fs.mkdirSync(output);
    const result = {
        scope: 'Guided 18-level UI replay using authored solution. Not a human first-play duration.',
        clock: 'performance.now monotonic, no speedup',
        levels: [],
        errors: [],
    };
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        page.on('pageerror', (e) => result.errors.push(String(e)));
        const state = () => page.evaluate(() => __sanctum.inspect());
        async function click(id) {
            const s = await state(),
                c = s.controls[id];
            assert(c, id + ' on ' + s.screen);
            await page.waitForTimeout(145);
            await page.mouse.click(c.x, c.y, { delay: 65 });
            await page.waitForFunction((e) => window.__sanctum.inspect().epoch > e, s.epoch, { timeout: 60000 });
        }
        await page.goto(url);
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
        const start = performance.now();
        await click('new');
        await click('level-0');
        const played = new Set();
        for (let i = 0; i < 18; i++) {
            await page.waitForFunction(
                (i) => __sanctum.inspect().screen === 'puzzle' && __sanctum.inspect().levelIndex === i,
                i,
                { timeout: 90000 },
            );
            const s = await state(),
                l = JSON.parse(fs.readFileSync(path.join(root, 'resources/assets/levels', s.level + '.json')));
            assert(!s.state.solved && !played.has(l.id));
            played.add(l.id);
            const before = performance.now();
            let uiClicks = 0,
                commands = 0;
            for (const c of l.solution) {
                if ((await state()).state.solved) break;
                if ((await state()).selected !== c.id) {
                    await click('piece-' + c.id);
                    uiClicks++;
                }
                await click(c.kind === 'rotate' ? 'rotate' : c.delta === 1 ? 'plus' : 'minus');
                uiClicks++;
                commands++;
            }
            const solved = await state();
            assert(solved.state.solved, l.id);
            assert(solved.completed.includes(l.id));
            const entry = {
                id: l.id,
                theme: l.theme,
                authoredMoves: l.solution.length,
                commands,
                uiClicks,
                elapsedMs: Math.round(performance.now() - before),
            };
            result.levels.push(entry);
            fs.writeFileSync(path.join(output, 'progress.json'), JSON.stringify(result, null, 2) + '\n');
            await page.screenshot({ path: path.join(output, l.id + '.png') });
            await click('next');
        }
        await page.waitForFunction(() => __sanctum.inspect().screen === 'ending');
        const end = await state();
        assert.equal(end.completed.length, 18);
        assert.deepEqual(result.errors, []);
        result.totalElapsedMs = Math.round(performance.now() - start);
        result.completed = end.completed;
        result.status = 'GUIDED_UI_COMPLETE_NOT_HUMAN_ACCEPTANCE';
        await page.screenshot({ path: path.join(output, 'ending.png') });
        fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
        console.log(
            JSON.stringify({
                totalElapsedMs: result.totalElapsedMs,
                levels: result.levels.length,
                commands: result.levels.reduce((n, r) => n + r.commands, 0),
            }),
        );
    } catch (e) {
        result.error = String(e);
        fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify(result, null, 2) + '\n');
        throw e;
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
