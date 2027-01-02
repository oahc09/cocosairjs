/* Test-inventory gate (audit R7a): jest discovery must match a committed manifest.
 *
 * Why: a suite that is never discovered (deleted, renamed, excluded by a
 * testPathIgnorePatterns/testRegex change, or skipped) leaves `npm test` green,
 * so "29 files / 207 tests" was an unverified claim. This gate runs the real
 * project-locked jest with --json and FAILS unless:
 *   1. every suite file on disk under test/{unit,contract,evidence,smoke} appears in the jest report,
 *   2. the on-disk suite set matches docs/test-inventory.json exactly,
 *   3. every manifest suite/test title is present (no silent drop or rename),
 *   4. every reported test status is "passed" (no only/skip/todo/pending),
 *   5. the jest run itself succeeded.
 *
 * Execute:  node tools/verify/test-inventory.cjs [-- <extra jest args>]
 * Rebase:   node tools/verify/test-inventory.cjs --update        (deliberate)
 * Discover: node tools/verify/test-inventory.cjs --discover (paths only, no test result)
 * Produce:  docs/test-inventory.json (only --update after a full successful run)
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { createHash } = require('crypto');
const { constants } = require('os');

const root = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(root, 'docs', 'test-inventory.json');
const SUITE_GROUPS = ['unit', 'contract', 'evidence', 'smoke'];
const argv = process.argv.slice(2);
const options = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv;
const UPDATE = options.includes('--update');
const DISCOVER = options.includes('--discover');
const ACCEPT_REMOVALS = options.includes('--accept-removals');
const extraArgs = argv.includes('--') ? argv.slice(argv.indexOf('--') + 1) : [];
const retainOptions = options.filter((arg) => arg.startsWith('--retain-jest='));
const retained = retainOptions[0]?.slice('--retain-jest='.length);

function rel(p) {
    return path.relative(root, p).split(path.sep).join('/');
}

function suitesOnDisk() {
    const files = [];
    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(file);
            else if (entry.isFile() && /\.test\.(ts|tsx|js)$/.test(entry.name)) files.push(rel(file));
        }
    }
    for (const group of SUITE_GROUPS) {
        const dir = path.join(root, 'test', group);
        if (fs.existsSync(dir)) walk(dir);
    }
    return files.sort();
}

function jestBin() {
    // jest 28 ships an "exports" map, so deep require.resolve('jest/bin/jest.js')
    // is blocked; resolve by path instead (local install first, then NODE_PATH).
    const candidates = [];
    if (process.env.JEST_BIN) {
        candidates.push(process.env.JEST_BIN);
    }
    candidates.push(path.join(root, 'node_modules', 'jest', 'bin', 'jest.js'));
    for (const dir of (process.env.NODE_PATH || '').split(path.delimiter)) {
        if (dir) {
            candidates.push(path.join(dir, 'jest', 'bin', 'jest.js'));
        }
    }
    return candidates.find((c) => c && fs.existsSync(c)) || null;
}

// A frozen baseline only describes names from a previously successful run.
function readManifest() {
    if (!fs.existsSync(MANIFEST_PATH)) return null;
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (!manifest || !Array.isArray(manifest.suites)) throw Error('invalid frozen test inventory');
    const files = new Set();
    for (const entry of manifest.suites) {
        if (
            !entry ||
            typeof entry.file !== 'string' ||
            !/^test\/(?:unit|contract|evidence|smoke)\/(?:[^/\\]+\/)*[^/\\]+\.test\.(?:ts|tsx|js)$/.test(entry.file) ||
            entry.file.split('/').some((part) => part === '.' || part === '..') ||
            files.has(entry.file) ||
            !Array.isArray(entry.tests) ||
            !entry.tests.length ||
            entry.tests.some((title) => typeof title !== 'string' || !title.trim())
        )
            throw Error('invalid or duplicate frozen suite entry');
        files.add(entry.file);
    }
    return manifest;
}
const hashPaths = (paths) =>
    createHash('sha256')
        .update(paths.join('\n') + '\n')
        .digest('hex');
const difference = (a, b) => a.filter((value) => !b.includes(value));

// Pure discovery: no passed assertion claims, no import of historical results,
// and no write access to the frozen manifest. An unselected disk suite is an error.
function discover() {
    const disk = suitesOnDisk();
    const manifest = readManifest();
    const frozen = (manifest?.suites || []).map((entry) => entry.file).sort();
    const failures = [];
    const bin = jestBin();
    let discovered = [];
    if (!bin) failures.push('jest binary not resolvable');
    else {
        const result = spawnSync(process.execPath, [bin, '--rootDir', root, '--listTests', '--json', '--runInBand'], {
            cwd: root,
            encoding: 'utf8',
            maxBuffer: 8 * 1024 * 1024,
        });
        if (result.stderr) process.stderr.write(result.stderr);
        if (result.error || result.status !== 0 || result.signal)
            failures.push(
                'Jest discovery did not complete: ' + (result.error?.message || result.signal || result.status),
            );
        else {
            try {
                const list = JSON.parse(result.stdout);
                if (!Array.isArray(list) || list.some((file) => typeof file !== 'string' || !path.isAbsolute(file)))
                    throw Error('expected an array of absolute suite paths');
                discovered = list.map(rel).sort();
                if (new Set(discovered).size !== discovered.length) throw Error('duplicate normalized paths');
            } catch (error) {
                failures.push('invalid Jest discovery: ' + error.message);
            }
        }
    }
    if (JSON.stringify(disk) !== JSON.stringify(suitesOnDisk())) failures.push('suite files changed during discovery');
    const notDiscovered = difference(disk, discovered);
    const unexpected = difference(discovered, disk);
    const added = difference(disk, frozen);
    const removed = difference(frozen, disk);
    if (!disk.length) failures.push('no test suites on disk');
    if (!manifest) failures.push('frozen inventory missing');
    if (notDiscovered.length || unexpected.length) failures.push('Jest discovery does not match test suite files');
    if (removed.length) failures.push('frozen suites missing from disk; review intentional removal separately');
    console.log(
        JSON.stringify(
            {
                schema: 'cocosair-test-discovery-v1',
                mode: 'discover',
                discoveryOk: failures.length === 0,
                acceptance: 'NOT_RUN',
                baseline: {
                    file: rel(MANIFEST_PATH),
                    suites: frozen.length,
                    sha256: manifest ? createHash('sha256').update(fs.readFileSync(MANIFEST_PATH)).digest('hex') : null,
                },
                disk: { paths: disk, sha256: hashPaths(disk) },
                jest: { paths: discovered, sha256: hashPaths(discovered) },
                changes: { added, removed, notDiscovered, unexpected },
                frozenPathSetCurrent: !!manifest && !added.length && !removed.length,
                failures,
            },
            null,
            2,
        ),
    );
    return failures.length ? 1 : 0;
}

// Keep JSON separate from live stdout/stderr; neither a quiet suite nor a heartbeat
// proves progress. Never impose a new timeout on the project's full Jest run.
async function runJest({
    rootDir = root,
    bin = jestBin(),
    args = extraArgs,
    heartbeatMs = 30000,
    retain = retained,
} = {}) {
    if (!bin) {
        return { error: 'jest binary not resolvable (install deps or set NODE_PATH)', exitCode: 1 };
    }
    const outFile = path.join(rootDir, 'build', `.test-inventory-${process.pid}.json`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.rmSync(outFile, { force: true });
    const childArgs = [bin, '--rootDir', rootDir, '--json', `--outputFile=${outFile}`, ...args];
    const started = Date.now();
    const child = spawn(process.execPath, childArgs, { cwd: rootDir, stdio: 'inherit' });
    let spawnError = null;
    let receivedSignal = null;
    const forwardSignal = (signal) => {
        receivedSignal = signal;
        child.kill(signal);
    };
    const onInterrupt = () => forwardSignal('SIGINT');
    const onTerminate = () => forwardSignal('SIGTERM');
    process.on('SIGINT', onInterrupt);
    process.on('SIGTERM', onTerminate);
    console.error(`[test-inventory] Jest started (pid ${child.pid ?? 'unavailable'}); streaming stdout/stderr`);
    const heartbeat = setInterval(() => {
        console.error(
            `[test-inventory] Jest still running after ${Math.round((Date.now() - started) / 1000)}s ` +
                `(pid ${child.pid}); awaiting suite output, not a progress assertion`,
        );
    }, heartbeatMs);
    let status;
    let signal;
    try {
        ({ status, signal } = await new Promise((resolve) => {
            child.on('error', (error) => {
                spawnError = error;
            });
            child.on('close', (code, sig) => resolve({ status: code, signal: sig }));
        }));
    } finally {
        clearInterval(heartbeat);
        process.removeListener('SIGINT', onInterrupt);
        process.removeListener('SIGTERM', onTerminate);
    }
    signal = signal || receivedSignal;
    const exitCode = signal ? 128 + (constants.signals[signal] || 1) : (status ?? 1);
    console.error(
        `[test-inventory] Jest closed after ${Math.round((Date.now() - started) / 1000)}s (exit ${status}, signal ${signal || 'none'})`,
    );
    let report;
    let reportError;
    try {
        const bytes = fs.readFileSync(outFile);
        // Keep the exact bytes even for a RED or truncated run. These are observations, not acceptance.
        if (retain) fs.writeFileSync(retain, bytes, { flag: 'wx' });
        report = JSON.parse(bytes);
        reportError = validateReport(report);
    } catch (error) {
        reportError = `jest --json produced no parseable report or report could not be retained: ${error.message}`;
    } finally {
        fs.rmSync(outFile, { force: true });
    }
    const errors = [
        spawnError && `jest failed to start: ${spawnError.message}`,
        signal && `jest terminated by ${signal}`,
        status !== 0 && `jest exited with status ${status}`,
        reportError,
    ].filter(Boolean);
    return { report, error: errors.length ? errors.join('; ') : null, exitCode, signal };
}

function validateReport(report) {
    if (!report || typeof report.success !== 'boolean' || !Array.isArray(report.testResults)) {
        return 'jest report is incomplete: success/testResults missing';
    }
    const counts = [
        'numTotalTestSuites',
        'numTotalTests',
        'numPassedTests',
        'numFailedTests',
        'numPendingTests',
        'numTodoTests',
    ];
    for (const field of counts) {
        if (!Number.isInteger(report[field]) || report[field] < 0) {
            return `jest report is incomplete: invalid ${field}`;
        }
    }
    const statuses = { passed: 0, failed: 0, pending: 0, todo: 0 };
    const files = new Set();
    for (const suite of report.testResults) {
        if (
            !suite ||
            typeof suite.name !== 'string' ||
            !suite.name ||
            !['passed', 'failed', 'pending'].includes(suite.status) ||
            !Array.isArray(suite.assertionResults) ||
            files.has(suite.name)
        ) {
            return 'jest report is incomplete: invalid or duplicate suite';
        }
        files.add(suite.name);
        for (const assertion of suite.assertionResults) {
            if (
                !assertion ||
                typeof (assertion.fullName || assertion.title) !== 'string' ||
                !(assertion.fullName || assertion.title) ||
                !Object.hasOwn(statuses, assertion.status)
            ) {
                return 'jest report is incomplete: invalid assertion';
            }
            statuses[assertion.status]++;
        }
    }
    const total = Object.values(statuses).reduce((sum, count) => sum + count, 0);
    if (
        files.size !== report.numTotalTestSuites ||
        total !== report.numTotalTests ||
        statuses.passed !== report.numPassedTests ||
        statuses.failed !== report.numFailedTests ||
        statuses.pending !== report.numPendingTests ||
        statuses.todo !== report.numTodoTests
    ) {
        return 'jest report is incomplete: suite/assertion counts disagree with summary';
    }
    return null;
}

async function main() {
    if (
        options.some(
            (arg) => !['--discover', '--update', '--accept-removals'].includes(arg) && !retainOptions.includes(arg),
        ) ||
        retainOptions.length > 1 ||
        (retainOptions.length === 1 &&
            (!retained || DISCOVER || !path.isAbsolute(retained) || fs.existsSync(retained))) ||
        new Set(options).size !== options.length ||
        (DISCOVER && (UPDATE || ACCEPT_REMOVALS || extraArgs.length)) ||
        (ACCEPT_REMOVALS && !UPDATE)
    ) {
        console.error('Invalid options: --discover must be standalone; --accept-removals requires --update');
        return 1;
    }
    if (DISCOVER) return discover();
    const failures = [];
    const disk = suitesOnDisk();
    if (!disk.length) failures.push('no test suites on disk');
    const { report, error, exitCode, signal } = await runJest();
    if (error) {
        console.log(JSON.stringify({ ok: false, failures: [error], jestExitCode: exitCode, signal }, null, 2));
        return exitCode || 1;
    }

    if (JSON.stringify(disk) !== JSON.stringify(suitesOnDisk())) failures.push('suite files changed during run');
    const observed = new Map(); // rel suite path -> [{ title, status }]
    for (const tr of report.testResults || []) {
        const file = rel(tr.name || '');
        const tests = (tr.assertionResults || []).map((a) => ({ title: a.fullName || a.title, status: a.status }));
        if (tr.testExecError || tr.status !== 'passed') {
            failures.push(`suite failed to execute: ${file}`);
        }
        if (observed.has(file)) failures.push(`duplicate normalized suite: ${file}`);
        if (!tests.length) failures.push(`empty assertion evidence: ${file}`);
        observed.set(file, tests);
    }

    // 1 + 4: discovery and status of everything jest actually ran
    for (const file of disk) {
        if (!observed.has(file)) {
            failures.push(`required suite not executed (deleted / excluded / not matched): ${file}`);
        }
    }
    for (const [file, tests] of observed) {
        if (!disk.includes(file)) {
            failures.push(`suite executed but absent from test inventory: ${file}`);
        }
        for (const t of tests) {
            if (t.status !== 'passed') {
                failures.push(`test not passed (${t.status}): ${file} :: ${t.title}`);
            }
        }
    }
    if (report.numFailedTests || report.success === false) {
        failures.push(`jest reported ${report.numFailedTests} failed test(s) / success=${report.success}`);
    }

    // 2 + 3: match the committed manifest
    const manifest = readManifest();
    if (!manifest && !UPDATE) {
        failures.push(`required manifest missing: ${rel(MANIFEST_PATH)}`);
    }
    if (manifest) {
        if (!UPDATE && JSON.stringify(manifest.suites.map((s) => s.file)) !== JSON.stringify(disk)) {
            failures.push(
                `suite set drifted from ${rel(MANIFEST_PATH)} (manifest ${manifest.suites.length}, on disk ${disk.length}); regenerate with --update only when intentional`,
            );
        }
        for (const entry of manifest.suites) {
            const cur = observed.get(entry.file);
            if (!cur) {
                if (!UPDATE || !ACCEPT_REMOVALS) failures.push(`frozen suite missing from run: ${entry.file}`);
                continue;
            }
            // A parameterized suite may report the same full title for several
            // rows. One passing row cannot satisfy every manifest occurrence.
            const want = new Map();
            const got = new Map();
            for (const title of entry.tests) {
                want.set(title, (want.get(title) || 0) + 1);
            }
            for (const { title } of cur) {
                got.set(title, (got.get(title) || 0) + 1);
            }
            for (const title of [...new Set([...want.keys(), ...got.keys()])].sort()) {
                const expected = want.get(title) || 0;
                const observed = got.get(title) || 0;
                if (expected !== observed && (!UPDATE || (observed < expected && !ACCEPT_REMOVALS))) {
                    const reason = observed < expected ? 'manifest test missing from run' : 'new test not in manifest';
                    failures.push(`${reason}: ${entry.file} :: ${title} (expected ${expected}, observed ${observed})`);
                }
            }
        }
    }

    const current = {
        generatedAt: new Date().toISOString(),
        suites: disk.map((file) => ({ file, tests: (observed.get(file) || []).map((t) => t.title).sort() })),
        totals: {
            suites: disk.length,
            tests: report.numTotalTests,
            passed: report.numPassedTests,
            failed: report.numFailedTests,
        },
    };

    if (UPDATE && failures.length === 0) {
        const temporary = MANIFEST_PATH + '.' + process.pid + '.tmp';
        fs.writeFileSync(temporary, JSON.stringify(current, null, 2) + '\n', { flag: 'wx' });
        fs.renameSync(temporary, MANIFEST_PATH);
    }

    const ok = failures.length === 0;
    console.log(
        JSON.stringify(
            {
                ok,
                mode: UPDATE ? 'update' : 'check',
                extraJestArgs: extraArgs,
                manifest: manifest ? rel(MANIFEST_PATH) : null,
                totals: current.totals,
                observedTotals: {
                    suites: observed.size,
                    tests: report.numTotalTests,
                    passed: report.numPassedTests,
                    failed: report.numFailedTests,
                },
                failures,
                output: UPDATE && ok ? rel(MANIFEST_PATH) : null,
            },
            null,
            2,
        ),
    );
    return ok ? 0 : 1;
}

module.exports = {
    suitesOnDisk, runJest, validateReport };
if (require.main === module) {
    main()
        .then((code) => {
            process.exitCode = code;
        })
        .catch((error) => {
            console.error(error);
            process.exitCode = 1;
        });
}
