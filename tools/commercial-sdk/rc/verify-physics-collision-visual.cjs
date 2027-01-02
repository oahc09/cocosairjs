// Run the actual static sample with the reviewed SDK in site/build.
// Keep the native simulation and rendered geometry assertions independent.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('../../../examples/star-tide-defense/serve.cjs');

const [siteArg, outputArg, example = 'physics-3d-collision'] = process.argv.slice(2);
if (!siteArg || !outputArg || !['physics-3d-collision', 'physics-3d-collision-fixed'].includes(example)) {
    throw Error('Expected <static-example-site> <output-dir> [example]');
}
const site = path.resolve(siteArg);
const output = path.resolve(outputArg);
fs.mkdirSync(output, { recursive: true });

(async () => {
    const server = createServer(site);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const report = { example, errors: [], complete: false };
    const persist = () => fs.writeFileSync(path.join(output, 'receipt.json'), JSON.stringify(report, null, 2));
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
        page.on('pageerror', (error) => report.errors.push(String(error)));
        page.on('response', (response) => {
            if (response.status() >= 400) report.errors.push(response.status() + ' ' + response.url());
        });
        await page.goto('http://127.0.0.1:' + server.address().port + '/examples/' + example + '/index.html');
        await page.waitForFunction(() => window.__geom?.restStable === true);
        report.actual = await page.evaluate(async () => {
            const { director, MeshRenderer } = await import('/build/cocosair.module.js');
            const balls = director.getScene().children.filter((node) => ['BallA', 'BallB'].includes(node.name));
            return {
                physics: await window.__probe(),
                balls: balls.map((node) => {
                    const mesh = node.getComponent(MeshRenderer)?.mesh;
                    const positions = mesh?.readAttribute(0, 'a_position');
                    return {
                        name: node.name,
                        scalars: positions?.length ?? 0,
                        finite: positions ? Array.from(positions).filter(Number.isFinite).length : 0,
                    };
                }),
            };
        });
        await page.screenshot({ path: path.join(output, 'cannon.png') });
        persist();
        const physics = report.actual.physics;
        assert.equal(physics.backendWorldCtor, 'CannonWorld');
        assert.equal(physics.restYA, 0.5);
        assert.equal(physics.restYB, 1.5);
        assert.equal(physics.enterTotal, 2);
        assert.equal(physics.exitTotal, 0);
        assert.equal(physics.rayHitName, 'BallB');
        assert.equal(physics.rayHitNormalY, 1);
        assert.deepEqual(report.actual.balls.map((ball) => ball.name).sort(), ['BallA', 'BallB']);
        for (const ball of report.actual.balls) {
            assert.ok(ball.scalars > 0 && ball.finite === ball.scalars, ball.name + ' rendered mesh positions must be finite');
        }
        assert.deepEqual(report.errors, []);
        report.complete = true;
        persist();
    } catch (error) {
        report.error = String(error.stack ?? error);
        persist();
        throw error;
    } finally {
        if (browser) await browser.close();
        server.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
