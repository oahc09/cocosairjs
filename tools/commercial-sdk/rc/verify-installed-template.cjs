// Test the installed CLI and the actual, built Crystal Trail from a fresh browser context.
// Run from the engine checkout; the served consumer must be the independent npm installation.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const [cli, built, manifest, pin, file] = process.argv.slice(2);
async function run() {
    assert(cli && built && manifest && pin && file && process.env.CHROME);
    const server = spawn(process.execPath, [cli, 'serve', built, '0', '--release', manifest, pin], {
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    const exit = once(server, 'exit');
    let browser;
    try {
        const url = await Promise.race([
            once(server.stdout, 'data').then(([data]) => data.toString().trim()),
            exit.then(([code]) => {
                throw Error('server exited: ' + code);
            }),
        ]);
        assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const p = await browser.newPage({ viewport: { width: 800, height: 450 } });
        const errors = [],
            external = [];
        p.on('pageerror', (e) => errors.push(String(e)));
        await p.route('**/*', (r) => {
            if (!r.request().url().startsWith(url)) {
                external.push(r.request().url());
                return r.abort();
            }
            return r.continue();
        });
        await p.goto(url);
        await p.locator('#right:enabled').waitFor();
        const state = () => p.evaluate(() => window.__crystal());
        assert.equal((await state()).score, 0);
        await p.getByRole('button', { name: 'Right →' }).click();
        assert.equal((await state()).score, 1);
        await p.keyboard.press('ArrowRight');
        await p.keyboard.press('ArrowRight');
        assert.equal((await state()).score, 3);
        await p.reload();
        await p.locator('#right:enabled').waitFor();
        assert.equal((await state()).score, 3);
        assert.equal((await state()).activeCrystals, 0);
        await p.getByRole('button', { name: 'Restart' }).click();
        assert.equal((await state()).score, 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        fs.writeFileSync(
            file,
            JSON.stringify(
                {
                    scope: 'Linux Chromium software WebGL2 only; not physical GPU, native Windows or Steam',
                    browser: browser.version(),
                    chromiumSandbox: true,
                    states: ['initial', 'click', 'keyboard', 'complete', 'reload-persist', 'restart'],
                    releaseManifestSha256: pin,
                    external,
                    errors,
                },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    } finally {
        try {
            if (browser) await browser.close();
        } finally {
            if (server.exitCode === null) server.kill();
            await exit;
        }
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
