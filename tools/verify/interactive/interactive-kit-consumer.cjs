'use strict';
const fs = require('fs'),
    path = require('path'),
    os = require('os'),
    cp = require('child_process'),
    http = require('http'),
    crypto = require('crypto'),
    { PNG } = require('pngjs');
const { checkReport, selectedEngines, KIT_INPUTS } = require('./interactive-kit-evidence.cjs');
const ROOT = path.resolve(__dirname, '../../..'),
    KIT = 'docs/manual/examples/interactive-kit',
    { IDS } = require('../../examples/interactive-kit.cjs');
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex'),
    identity = (p) => {
        const b = fs.readFileSync(p);
        return { bytes: b.length, sha256: hash(b) };
    };
// Official Node distributions place npm beside node.exe on Windows and in
// ../lib/node_modules on POSIX. Never infer a CLI from an arbitrary PATH command.
function resolveNpmCli(execPath = process.execPath, env = process.env) {
    const candidates = env.npm_execpath
        ? [env.npm_execpath]
        : [
              path.join(path.dirname(execPath), 'node_modules/npm/bin/npm-cli.js'),
              path.join(path.dirname(execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
          ];
    for (const candidate of candidates) {
        if (!path.isAbsolute(candidate) || !fs.existsSync(candidate)) continue;
        const cli = fs.realpathSync(candidate);
        if (!fs.statSync(cli).isFile() || path.basename(cli) !== 'npm-cli.js') continue;
        const packageRoot = path.resolve(path.dirname(cli), '..');
        const metadata = path.join(packageRoot, 'package.json');
        if (!fs.existsSync(metadata)) continue;
        const pkg = JSON.parse(fs.readFileSync(metadata, 'utf8'));
        if (pkg.name === 'npm' && path.resolve(packageRoot, pkg.bin?.npm || '') === cli) return cli;
    }
    throw Error('npm CLI unavailable: expected explicit npm_execpath or the official Node installation layout');
}
async function click(page, id) {
    await page.locator(id).click();
    await page.evaluate(() => window.scrollTo(0, 0));
}
async function main() {
    const selection = process.argv.find((x) => x.startsWith('--browser='))?.slice(10) || 'all',
        engines = selectedEngines(selection),
        selected = selection !== 'all';
    const verify = process.argv.find((x) => x.startsWith('--verify='))?.slice(9);
    if (verify) {
        const previous = JSON.parse(fs.readFileSync(verify));
        if (selected && JSON.stringify(engines) !== JSON.stringify(previous.engines))
            throw Error('verification browser selection mismatch');
        const result = checkReport(previous, { selected });
        console.log(JSON.stringify(result, null, 2));
        process.exitCode = (selected ? result.selectedScopePassed : result.scopePassed) ? 0 : 1;
        return;
    }
    const out = process.argv.find((x) => x.startsWith('--out='))?.slice(6);
    if (!out || fs.existsSync(out)) throw Error('explicit new --out required');
    const artifacts = path.resolve(out.replace(/\.json$/, '') + '-artifacts');
    fs.mkdirSync(artifacts, { recursive: true });
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ier-installed-kit-'));
    let server;
    const report = {
        schemaVersion: 'ier-installed-kit/2',
        engines,
        executionChannel: 'Lead',
        method: 'ACTUAL_TARBALL_OFFLINE_INSTALL',
        sourceStatus: 'recreated',
        subset: true,
        completed: false,
        startedAt: new Date().toISOString(),
        command: process.argv.join(' '),
        cwd: ROOT,
        attempts: [],
        rows: [],
        limitations: [
            'Consumer copies are generated from author examples; no workspace SDK fallback',
            'Focused normal/reset/resize/release smoke does not replace complete source collectors',
            'Original references and target devices NOT_RUN',
            'Historical WebKit results do not establish current browser capability',
        ],
    };
    const defaults = ['build/cocosair.module.js', 'build/cocosair.module.d.ts', 'build/npm/cocosair.module.js'];
    report.fingerprints = KIT_INPUTS.map((p) => ({ path: p, ...identity(path.join(ROOT, p)) }));
    report.defaultsBefore = Object.fromEntries(defaults.map((p) => [p, identity(path.join(ROOT, p))]));
    try {
        if (!require('../../examples/interactive-kit.cjs').run(false).ok) throw Error('regenerate consumer kit first');
        const npmCli = resolveNpmCli();
        const run = (args, cwd) => {
            const command = [process.execPath, npmCli, ...args],
                start = new Date().toISOString();
            try {
                const output = cp.execFileSync(process.execPath, [npmCli, ...args], {
                    cwd,
                    encoding: 'utf8',
                    maxBuffer: 16 * 1024 * 1024,
                });
                report.attempts.push({
                    command,
                    cwd,
                    startedAt: start,
                    endedAt: new Date().toISOString(),
                    exitCode: 0,
                    output,
                });
                return output;
            } catch (e) {
                report.attempts.push({
                    command,
                    cwd,
                    startedAt: start,
                    endedAt: new Date().toISOString(),
                    exitCode: e.status,
                    output: String(e.stdout || ''),
                    error: String(e.stderr || e),
                });
                throw e;
            }
        };
        const providedTarball = process.argv.find((x) => x.startsWith('--tarball='))?.slice(10);
        const pack = providedTarball
                ? { filename: path.basename(providedTarball) }
                : JSON.parse(run(['pack', '--json', '--pack-destination=' + temp], ROOT))[0],
            tarball = providedTarball ? path.resolve(providedTarball) : path.join(temp, path.basename(pack.filename));
        report.packMode = providedTarball ? 'PROVIDED_ACTUAL_TARBALL' : 'NPM_PACK';
        const retainedTarball = path.join(artifacts, path.basename(pack.filename));
        fs.copyFileSync(tarball, retainedTarball);
        report.tarball = {
            filename: pack.filename,
            path: path.relative(ROOT, retainedTarball).replace(/\\/g, '/'),
            ...identity(tarball),
        };
        fs.writeFileSync(
            path.join(temp, 'package.json'),
            JSON.stringify({ type: 'module', private: true, dependencies: { 'cocosair.js': 'file:' + tarball } }),
        );
        run(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], temp);
        const installed = path.join(temp, 'node_modules/cocosair.js'),
            kit = path.join(installed, KIT),
            manifest = JSON.parse(fs.readFileSync(path.join(kit, 'manifest.json')));
        report.sourceFiles = manifest.sources.map((s) => {
            const file = path.join(kit, s.kitPath),
                actual = identity(file);
            if (
                actual.sha256 !== s.sha256 ||
                actual.bytes !== s.bytes ||
                !fs.readFileSync(file).equals(fs.readFileSync(path.join(ROOT, s.path)))
            )
                throw Error('installed source drift ' + s.path);
            return { ...s, actual };
        });
        report.installedRuntime = identity(path.join(installed, 'build/npm/cocosair.module.js'));
        if (report.installedRuntime.sha256 !== report.defaultsBefore['build/npm/cocosair.module.js'].sha256)
            throw Error('installed runtime differs');
        const config = path.join(temp, 'kit-types.json');
        fs.writeFileSync(
            config,
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2022',
                    module: 'ESNext',
                    moduleResolution: 'Node',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                    lib: ['ES2022', 'DOM'],
                    types: [],
                    baseUrl: temp,
                    paths: { cocosair: [installed] },
                },
                files: IDS.map((id) => path.join(kit, id, 'src/main.ts')),
            }),
        );
        const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc'),
            typesOutput = cp.execFileSync(process.execPath, [tsc, '-p', config, '--listFiles'], {
                cwd: temp,
                encoding: 'utf8',
                maxBuffer: 8 * 1024 * 1024,
            });
        const declarationPath =
            Number(require('typescript/package.json').version.split('.')[0]) < 5
                ? 'build/cocosair.legacy.d.ts'
                : 'build/cocosair.module.d.ts';
        const declarationFile = path.join(installed, declarationPath);
        if (
            !typesOutput
                .split(/\r?\n/)
                .some((p) => p.replaceAll('\\', '/') === declarationFile.replaceAll('\\', '/')) ||
            typesOutput.replaceAll('\\', '/').includes(ROOT.replaceAll('\\', '/') + '/build/')
        )
            throw Error('consumer declaration isolation');
        report.typecheck = {
            version: require('typescript/package.json').version,
            command: [process.execPath, tsc, '-p', config, '--listFiles'],
            exitCode: 0,
            installedDeclarationsOnly: true,
            declaration: { path: declarationPath, ...identity(declarationFile) },
            rawOutput: typesOutput,
        };
        report.installedPackage = identity(path.join(installed, 'package.json'));
        const packageData = JSON.parse(fs.readFileSync(path.join(installed, 'package.json')));
        report.packageEntry = { requested: 'cocosair.js', exportTarget: packageData.exports['.'].import };
        report.installedRuntimeMaps = fs
            .readdirSync(path.join(installed, 'build/npm'), { recursive: true })
            .filter((p) => p.endsWith('.map'));
        const esbuild = require('esbuild'),
            runtime = path.join(temp, 'runtime.ts');
        fs.writeFileSync(runtime, "export * from 'cocosair.js';\n");
        const built = await esbuild.build({
                entryPoints: { runtime },
                outdir: path.join(temp, 'sdk'),
                bundle: true,
                splitting: true,
                format: 'esm',
                platform: 'browser',
                target: 'es2022',
                write: false,
                metafile: true,
            }),
            contents = new Map(),
            mime = new Map();
        const entryInputs = Object.keys(built.metafile.inputs)
            .map((p) => path.resolve(p))
            .filter((p) => p.endsWith('/cocosair.module.js'));
        if (entryInputs.length !== 1 || entryInputs[0] !== path.join(installed, 'build/npm/cocosair.module.js'))
            throw Error('package entry resolution isolation');
        report.packageEntry.resolved = path.relative(installed, entryInputs[0]).replaceAll('\\', '/');
        report.chunks = [];
        for (const file of built.outputFiles) {
            const key = '/sdk/' + path.basename(file.path);
            contents.set(key, file.contents);
            mime.set(key, 'text/javascript');
            const retained = path.join(artifacts, path.basename(file.path));
            fs.writeFileSync(retained, file.contents);
            report.chunks.push({
                url: key,
                path: path.relative(ROOT, retained).replace(/\\/g, '/'),
                bytes: file.contents.length,
                sha256: hash(file.contents),
            });
        }
        for (const id of IDS) {
            const base = '/kit/' + id + '/';
            const html = fs
                .readFileSync(path.join(kit, id, 'index.html'), 'utf8')
                .replaceAll('/build/cocosair.module.js', '/sdk/runtime.js');
            contents.set(base, Buffer.from(html));
            mime.set(base, 'text/html');
            const dir = path.join(kit, id, 'src');
            for (const file of fs.readdirSync(dir)) {
                if (!file.endsWith('.ts')) continue;
                const result = await esbuild.build({
                    entryPoints: [path.join(dir, file)],
                    bundle: true,
                    write: false,
                    format: 'esm',
                    target: 'es2022',
                    platform: 'browser',
                    external: ['cocosair', 'cocosair'],
                });
                const key = base + 'src/' + file;
                contents.set(key, result.outputFiles[0].contents);
                mime.set(key, 'text/javascript');
            }
            for (const s of manifest.sources.filter((s) => s.kitPath.startsWith(id + '/assets/'))) {
                const key = '/kit/' + s.kitPath;
                contents.set(key, fs.readFileSync(path.join(kit, s.kitPath)));
                mime.set(key, s.kitPath.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream');
            }
        }
        server = http.createServer((req, res) => {
            const key = new URL(req.url, 'http://localhost').pathname,
                body = contents.get(key);
            res.writeHead(body === undefined ? 404 : 200, {
                'Content-Type': mime.get(key) || 'application/octet-stream',
            });
            res.end(body);
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const origin = 'http://127.0.0.1:' + server.address().port;
        for (const engine of engines) {
            const browser = await require('playwright')[engine].launch({
                ...require('../browser-engines.cjs').launchOptions(engine),
                headless: true,
            });
            try {
                for (const id of IDS) {
                    const context = await browser.newContext({
                            viewport: { width: 1050, height: 900 },
                            deviceScaleFactor: 1,
                        }),
                        page = await context.newPage(),
                        row = {
                            engine,
                            id,
                            version: browser.version(),
                            pageErrors: [],
                            consoleErrors: [],
                            requests: [],
                            states: [],
                            controls: [],
                        };
                    report.rows.push(row);
                    page.on('pageerror', (e) => row.pageErrors.push(String(e)));
                    page.on('console', (m) => {
                        if (m.type() === 'error') row.consoleErrors.push(m.text());
                    });
                    page.on('request', (r) => row.requests.push(r.url()));
                    try {
                        const query = id === 'interactive-geometry' ? '?mode=mesh' : '';
                        await page.goto(origin + '/kit/' + id + '/' + query, { waitUntil: 'domcontentloaded' });
                        const variable = {
                            'interactive-multipass': '__multipassNormal',
                            'interactive-geometry': '__geometryNormal',
                            'interactive-input': '__mixedInput',
                            'interactive-container': '__containerReady',
                            'interactive-timeline': '__timeline',
                        }[id];
                        await page.waitForFunction((v) => window[v], variable, { polling: 20, timeout: 20000 });
                        if (id === 'interactive-container') {
                            await click(page, '#run');
                            await page.waitForFunction(
                                () => {
                                    const s = window.__containerReady.snapshot();
                                    return (
                                        s.ready &&
                                        s.frames > 3 &&
                                        s.camera?.width === s.buffer.width &&
                                        s.submitted === s.sequence &&
                                        s.appliedNavigationGeneration === s.navigationGeneration
                                    );
                                },
                                null,
                                { polling: 20, timeout: 20000 },
                            );
                        }
                        await page.waitForTimeout(150);
                        const snapshot = () => page.evaluate((v) => window[v].snapshot(), variable);
                        for (const phase of ['initial', 'input', 'reset', 'resize']) {
                            if (phase === 'input') {
                                const control = {
                                    'interactive-multipass': '#pause',
                                    'interactive-geometry': '#reset',
                                    'interactive-input': '#activate',
                                    'interactive-container': '#narrow',
                                    'interactive-timeline': '#target1',
                                }[id];
                                await click(page, control);
                                row.controls.push({ phase, selector: control, method: 'PLAYWRIGHT_TRUSTED_MOUSE' });
                                if (id === 'interactive-multipass') await click(page, '#resume');
                                await page.waitForTimeout(650);
                            }
                            if (phase === 'reset') {
                                const control = id === 'interactive-container' ? '#wide' : '#reset';
                                await click(page, control);
                                await page.waitForTimeout(150);
                            }
                            if (phase === 'resize') {
                                await page.setViewportSize({ width: 980, height: 820 });
                                await page.waitForTimeout(200);
                            }
                            const before = await snapshot(),
                                canvasRect = await page.locator('#GameCanvas').evaluate((el) => {
                                    const r = el.getBoundingClientRect();
                                    return { left: r.left, top: r.top, width: r.width, height: r.height };
                                }),
                                file = path.join(artifacts, engine + '-' + id + '-' + phase + '.png');
                            await page.screenshot({ path: file });
                            const bytes = fs.readFileSync(file),
                                p = PNG.sync.read(bytes);
                            let visiblePixels = 0;
                            for (
                                let y = Math.max(0, Math.ceil(canvasRect.top));
                                y < Math.min(p.height, canvasRect.top + canvasRect.height);
                                y++
                            )
                                for (
                                    let x = Math.max(0, Math.ceil(canvasRect.left));
                                    x < Math.min(p.width, canvasRect.left + canvasRect.width);
                                    x++
                                ) {
                                    const i = (y * p.width + x) * 4,
                                        R = p.data[i],
                                        G = p.data[i + 1],
                                        B = p.data[i + 2];
                                    if (Math.max(R, G, B) > 110 && Math.max(R, G, B) - Math.min(R, G, B) > 65)
                                        visiblePixels++;
                                }
                            row.states.push({
                                phase,
                                snapshot: before,
                                canvasRect,
                                png: {
                                    path: path.relative(ROOT, file).replace(/\\/g, '/'),
                                    bytes: bytes.length,
                                    sha256: hash(bytes),
                                },
                                visiblePixels,
                                observationTimestamp: new Date().toISOString(),
                            });
                        }
                        if (id === 'interactive-multipass') {
                            await click(page, '#release');
                            await page.waitForFunction(() => window.__multipassNormal.snapshot().released, null, {
                                polling: 20,
                            });
                            row.release = await snapshot();
                        } else
                            row.release = await page.evaluate(async (v) => {
                                const a = window[v].release(),
                                    b = window[v].release();
                                return { samePromise: a === b, receipt: await a };
                            }, variable);
                        if (id === 'interactive-multipass')
                            row.userEvents = await page.evaluate(() => window.__multipassNormal.userEvents());
                        row.buildRequests = row.requests.filter((u) => new URL(u).pathname.startsWith('/build/'));
                        row.fallbackRequests = row.requests.filter((u) => !u.startsWith(origin));
                        row.runtimeRequested = row.requests.some((u) => new URL(u).pathname.startsWith('/sdk/'));
                        row.visibleScopePassed =
                            row.states.length === 4 && row.states.every((s) => s.visiblePixels >= 50);
                        row.visibleFailures = row.states.filter((s) => s.visiblePixels < 50).map((s) => s.phase);
                        row.result =
                            !row.pageErrors.length &&
                            !row.consoleErrors.length &&
                            !row.buildRequests.length &&
                            !row.fallbackRequests.length &&
                            row.runtimeRequested
                                ? 'RUNTIME_SMOKE_PASS'
                                : 'FAIL';
                    } catch (e) {
                        row.pageErrors.push(String(e.stack || e));
                        row.result = 'FAIL';
                    } finally {
                        await context.close();
                    }
                    console.log(engine, id, row.result);
                }
            } finally {
                await browser.close();
            }
        }
    } catch (e) {
        report.error = String(e.stack || e);
    } finally {
        await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
        const absolute = path.resolve(temp);
        if (
            !absolute.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
            !path.basename(absolute).startsWith('ier-installed-kit-') ||
            fs.lstatSync(absolute).isSymbolicLink()
        )
            throw Error('unsafe consumer cleanup');
        fs.rmSync(absolute, { recursive: true, force: true });
    }
    report.defaultsAfter = Object.fromEntries(defaults.map((p) => [p, identity(path.join(ROOT, p))]));
    report.defaultUnchanged = JSON.stringify(report.defaultsBefore) === JSON.stringify(report.defaultsAfter);
    report.endedAt = new Date().toISOString();
    report.visibleScopePassed =
        report.rows.length === engines.length * IDS.length && report.rows.every((r) => r.visibleScopePassed);
    report.scopePassed =
        !report.error &&
        report.rows.length === engines.length * IDS.length &&
        report.rows.every((r) => r.result === 'RUNTIME_SMOKE_PASS') &&
        report.defaultUnchanged;
    report.runtimeSmokePassed = report.scopePassed;
    report.scopePassed = report.runtimeSmokePassed && report.visibleScopePassed;
    report.validation = checkReport(report);
    report.scopePassed = report.validation.scopePassed;
    report.selectedValidation = checkReport(report, { selected: true });
    report.selectedScopePassed = report.selectedValidation.selectedScopePassed;
    report.exitCode = (selected ? report.selectedScopePassed : report.scopePassed) ? 0 : 1;
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(
        JSON.stringify({
            scopePassed: report.scopePassed,
            selectedScopePassed: report.selectedScopePassed,
            error: report.error,
            rows: report.rows.length,
            defaultUnchanged: report.defaultUnchanged,
        }),
    );
    process.exitCode = report.exitCode;
}
module.exports = { resolveNpmCli };
if (require.main === module)
    main().catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
