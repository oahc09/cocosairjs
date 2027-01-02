const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const [cli, built, manifest, pin, output, mode] = process.argv.slice(2);
async function run() {
    const server = spawn(process.execPath, [cli, 'serve', built, '0', '--release', manifest, pin], {
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    let browser;
    const exit = once(server, 'exit');
    try {
        const url = await Promise.race([
            once(server.stdout, 'data').then(([d]) => d.toString().trim()),
            exit.then(([code]) => {
                throw Error('server exit ' + code);
            }),
        ]);
        assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const p = await browser.newPage({ viewport: { width: 800, height: 450 } }),
            errors = [],
            served = {};
        p.on('pageerror', (e) => errors.push(String(e)));
        p.on('response', (r) => {
            if (r.url().startsWith(url + 'assets/')) served[r.url().slice(url.length)] = r.status();
        });
        await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        await p.goto(url, { waitUntil: 'networkidle' });
        const assets = ['assets/theme.css', 'assets/checker.png', 'assets/levels.json', 'assets/label.mjs'];
        const servedAtStartup = { ...served };
        const probes = {};
        for (const asset of assets) probes[asset] = await p.evaluate(async (a) => (await fetch(a)).status, asset);
        const result = { mode, servedAtStartup, probes, errors, title: await p.title() };
        if (mode === 'baseline') {
            assert.equal(probes['assets/label.mjs'], 404);
            assert.equal(await p.locator('#right').isEnabled(), false);
        } else {
            assert(assets.every((a) => probes[a] === 200));
            await p.locator('#right:enabled').waitFor({ timeout: 15000 });
            await p.waitForFunction(() => document.title === 'Crystal Plus');
            await p.locator('#right').click();
            assert.equal((await p.evaluate(() => window.__crystal())).score, 1);
            const image = await p.evaluate(async () => {
                const im = new Image();
                im.src = './assets/checker.png';
                await im.decode();
                return [im.naturalWidth, im.naturalHeight];
            });
            assert.deepEqual(image, [32, 32]);
            assert.equal(errors.length, 0);
            result.title = await p.title();
            result.decodedImage = image;
            result.scoreAfterClick = 1;
        }
        await p.screenshot({ path: output + '.png' });
        fs.writeFileSync(output + '.json', JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    } finally {
        if (browser) await browser.close();
        server.kill();
        await exit;
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
