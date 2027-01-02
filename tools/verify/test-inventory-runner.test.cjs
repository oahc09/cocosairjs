/* Process/JSON negative controls for the inventory gate. Fake Jest fixtures
 * exercise the wrapper only; they are never evidence that project tests passed.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { validateReport } = require('./test-inventory.cjs');

function report(root) {
    return {
        success: true,
        numTotalTestSuites: 1,
        numTotalTests: 1,
        numPassedTests: 1,
        numFailedTests: 0,
        numPendingTests: 0,
        numTodoTests: 0,
        testResults: [
            {
                name: path.join(root, 'test/smoke/fixture.test.js'),
                status: 'passed',
                assertionResults: [{ fullName: 'fixture passes', status: 'passed' }],
            },
        ],
    };
}

async function fixture(
    body,
    { args = [], onOutput, setup, extraManifest = [], manifestTests = ['fixture passes'] } = {},
) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-inventory-runner-'));
    const runner = path.join(root, 'tools/verify/test-inventory.cjs');
    fs.mkdirSync(path.dirname(runner), { recursive: true });
    fs.mkdirSync(path.join(root, 'test/smoke'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'test-inventory.cjs'), runner);
    fs.writeFileSync(path.join(root, 'test/smoke/fixture.test.js'), '// fixture\n');
    const manifestPath = path.join(root, 'docs/test-inventory.json');
    const manifest = JSON.stringify({
        suites: [{ file: 'test/smoke/fixture.test.js', tests: manifestTests }, ...extraManifest],
    });
    fs.writeFileSync(manifestPath, manifest);
    const fake = path.join(root, 'fake-jest.cjs');
    fs.writeFileSync(
        fake,
        `
        const fs = require('node:fs');
        const root = ${JSON.stringify(root)};
        const outFile = process.argv.find(a => a.startsWith('--outputFile='))?.slice('--outputFile='.length);
        const report = ${JSON.stringify(report(root))};
        const writeReport = () => fs.writeFileSync(outFile, JSON.stringify(report));
        ${body}
    `,
    );
    if (setup) setup(root);
    const retainedPath = path.join(root, 'actual-jest.json');
    const child = spawn(process.execPath, [runner, ...args.map((arg) => arg.replace('<RETAINED>', retainedPath))], {
        env: { ...process.env, JEST_BIN: fake },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 10000);
    for (const [stream, kind] of [
        [child.stdout, 'stdout'],
        [child.stderr, 'stderr'],
    ]) {
        stream.on('data', (chunk) => {
            if (kind === 'stdout') stdout += chunk;
            else stderr += chunk;
            if (onOutput) onOutput({ child, root, stdout, stderr });
        });
    }
    try {
        const result = await new Promise((resolve, reject) => {
            child.on('error', reject);
            child.on('close', (status, signal) => resolve({ status, signal }));
        });
        return {
            ...result,
            stdout,
            stderr,
            manifestUnchanged: fs.existsSync(manifestPath) && fs.readFileSync(manifestPath, 'utf8') === manifest,
            tempReports: fs.existsSync(path.join(root, 'build'))
                ? fs.readdirSync(path.join(root, 'build')).filter((f) => f.startsWith('.test-inventory-'))
                : [],
            retained: fs.existsSync(retainedPath) ? fs.readFileSync(retainedPath, 'utf8') : null,
            forwarded: fs.existsSync(path.join(root, 'signal-received')),
        };
    } finally {
        clearTimeout(watchdog);
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test('streams both channels before Jest exits, keeps argv and drains large output', async () => {
    let released = false;
    const result = await fixture(
        `
        if (!process.argv.includes('--runInBand')) process.exit(9);
        process.stdout.write('stdout-before-exit\\n');
        process.stderr.write('stderr-before-exit\\n');
        const timer = setInterval(() => {
            if (!fs.existsSync(root + '/release')) return;
            clearInterval(timer);
            process.stdout.write('x'.repeat(1100000) + '\\nlast-byte\\n');
            writeReport();
        }, 10);
    `,
        {
            args: ['--', '--runInBand'],
            onOutput: ({ root, stdout, stderr }) => {
                if (!released && stdout.includes('stdout-before-exit') && stderr.includes('stderr-before-exit')) {
                    released = true;
                    fs.writeFileSync(path.join(root, 'release'), 'ok');
                }
            },
        },
    );
    assert.equal(released, true);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.signal, null);
    assert.match(result.stdout, /last-byte\n/);
    assert.match(result.stdout, /"ok": true/);
    assert.deepEqual(result.tempReports, []);
});

test('nonzero exit is preserved even with an otherwise passing report; update does not write', async () => {
    const result = await fixture('writeReport(); process.exitCode = 7;', { args: ['--update'] });
    assert.equal(result.status, 7);
    assert.match(result.stdout, /jest exited with status 7/);
    assert.equal(result.manifestUnchanged, true);
    assert.deepEqual(result.tempReports, []);
});

test('child signal is a failure even with a passing report', async () => {
    const result = await fixture("writeReport(); process.kill(process.pid, 'SIGTERM');");
    // Windows implements process.kill(SIGTERM) through forced termination,
    // so Node reports exit 1 rather than the POSIX signal number.
    assert.equal(result.status, process.platform === 'win32' ? 1 : 143);
    assert.match(
        result.stdout,
        process.platform === 'win32' ? /jest exited with status 1/ : /jest terminated by SIGTERM/,
    );
});

test('parent cancellation cannot publish an inventory; POSIX signals are forwarded', async () => {
    let sent = false;
    const result = await fixture(
        `
        process.on('SIGTERM', () => {
            fs.writeFileSync(root + '/signal-received', 'yes');
            writeReport();
            process.exit(0);
        });
        process.stdout.write('ready-for-signal\\n');
        setInterval(() => {}, 1000);
    `,
        {
            args: ['--update'],
            onOutput: ({ child, stdout }) => {
                if (!sent && stdout.includes('ready-for-signal')) {
                    sent = true;
                    if (process.platform === 'win32') {
                        // Force-cancel the owned tree, as Windows supervisors do.
                        // A POSIX signal handler is not invoked by TerminateProcess.
                        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
                            windowsHide: true,
                            stdio: 'ignore',
                        });
                    } else child.kill('SIGTERM');
                }
            },
        },
    );
    assert.equal(result.manifestUnchanged, true);
    assert.doesNotMatch(result.stdout, /"ok": true/);
    if (process.platform === 'win32') {
        assert.ok(result.status !== 0 || result.signal !== null);
        assert.equal(result.forwarded, false);
    } else {
        assert.equal(result.status, 143);
        assert.equal(result.forwarded, true);
        assert.match(result.stdout, /jest terminated by SIGTERM/);
    }
});

test('missing, malformed and incomplete reports fail despite exit zero', async () => {
    for (const body of ['', "fs.writeFileSync(outFile, '{bad');", 'report.testResults = []; writeReport();']) {
        const result = await fixture(body);
        assert.equal(result.status, 1);
        assert.match(result.stdout, /no parseable report|report is incomplete/);
        assert.deepEqual(result.tempReports, []);
    }
});

test('failed, skipped and undiscovered tests cannot update; normal checks reject renames', async () => {
    const cases = [
        "report.success = false; report.testResults[0].assertionResults[0].status = 'failed'; report.numPassedTests = 0; report.numFailedTests = 1;",
        "report.testResults[0].assertionResults[0].status = 'pending'; report.numPassedTests = 0; report.numPendingTests = 1;",
        "report.testResults[0].name = root + '/test/smoke/unexpected.test.js';",
    ];
    for (const body of cases) {
        const result = await fixture(body + 'writeReport();', { args: ['--update'] });
        assert.equal(result.status, 1);
        assert.match(result.stdout, /"ok": false/);
        assert.equal(result.manifestUnchanged, true);
    }
    const renamed = await fixture("report.testResults[0].assertionResults[0].fullName = 'renamed'; writeReport();");
    assert.equal(renamed.status, 1);
    assert.match(renamed.stdout, /manifest test missing|new test not in manifest/);
});

test('report validation rejects absent fields, invalid statuses, duplicates and inconsistent counters', () => {
    assert.equal(validateReport(report('/fixture')), null);
    const mutations = [
        (r) => {
            delete r.success;
        },
        (r) => {
            delete r.numTodoTests;
        },
        (r) => {
            r.numPassedTests = -1;
        },
        (r) => {
            r.numTotalTestSuites = 2;
        },
        (r) => {
            r.numFailedTests = 1;
        },
        (r) => {
            r.testResults.push(r.testResults[0]);
        },
        (r) => {
            delete r.testResults[0].status;
        },
        (r) => {
            r.testResults[0].assertionResults[0].status = 'toString';
        },
        (r) => {
            r.testResults[0].assertionResults[0].fullName = '';
        },
    ];
    for (const mutate of mutations) {
        const input = report('/fixture');
        mutate(input);
        assert.match(validateReport(input), /incomplete/);
    }
});

test('only a complete successful run may create a fresh inventory', async () => {
    const missing = "fs.rmSync(root + '/docs/test-inventory.json'); writeReport();";
    const rejected = await fixture(missing);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, /required manifest missing/);
    const updated = await fixture('writeReport();', { args: ['--update'] });
    assert.equal(updated.status, 0);
    assert.equal(updated.manifestUnchanged, false);
    assert.match(updated.stdout, /"mode": "update"/);
});

test('rejects a missing occurrence even when a same-title test passed', async () => {
    const result = await fixture('writeReport();', { manifestTests: ['fixture passes', 'fixture passes'] });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /manifest test missing from run:.*fixture passes.*expected 2, observed 1/);
    assert.equal(result.manifestUnchanged, true);
});

test('rejects surplus occurrences and accepts matching duplicate counts', async () => {
    const body = `
        report.testResults[0].assertionResults.push({fullName:'fixture passes',status:'passed'});
        report.numTotalTests = report.numPassedTests = 2;
        writeReport();
    `;
    const extra = await fixture(body);
    assert.equal(extra.status, 1);
    assert.match(extra.stdout, /new test not in manifest:.*fixture passes.*expected 1, observed 2/);
    const matched = await fixture(body, { manifestTests: ['fixture passes', 'fixture passes'] });
    assert.equal(matched.status, 0);
    assert.equal(matched.manifestUnchanged, true);
});

async function discovery(body, options = {}) {
    return fixture(
        `
        if (!process.argv.includes('--listTests') || outFile) process.exit(99);
        const existing = root + '/test/smoke/fixture.test.js';
        ${body}
    `,
        { ...options, args: ['--discover', ...(options.args || [])] },
    );
}

test('new discovered suite does not create acceptance claims', async () => {
    const r = await discovery("console.log(JSON.stringify([existing, root+'/test/smoke/added.test.ts']));", {
        setup: (root) => fs.writeFileSync(path.join(root, 'test/smoke/added.test.ts'), '// unexecuted'),
    });
    assert.equal(r.status, 0);
    const a = JSON.parse(r.stdout);
    assert.equal(a.discoveryOk, true);
    assert.equal(a.acceptance, 'NOT_RUN');
    assert.equal(a.frozenPathSetCurrent, false);
    assert.deepEqual(a.changes.added, ['test/smoke/added.test.ts']);
    assert.equal(a.disk.sha256, a.jest.sha256);
    assert.equal('ok' in a, false);
    assert.equal('totals' in a, false);
    assert.equal(r.manifestUnchanged, true);
    assert.deepEqual(r.tempReports, []);
});
test('discovery exposes deleted, unselected, extra and duplicate paths', async () => {
    for (const [body, field, setup] of [
        ['console.log("[]");', 'removed', (root) => fs.unlinkSync(path.join(root, 'test/smoke/fixture.test.js'))],
        ['console.log("[]");', 'notDiscovered'],
        ['console.log(JSON.stringify([existing,root+"/extra.test.ts"]));', 'unexpected'],
        ['console.log(JSON.stringify([existing,root+"/test/smoke/../smoke/fixture.test.js"]));', null],
    ]) {
        const r = await discovery(body, { setup });
        assert.equal(r.status, 1);
        const a = JSON.parse(r.stdout);
        assert.equal(a.acceptance, 'NOT_RUN');
        assert.equal(a.discoveryOk, false);
        if (field) assert.equal(a.changes[field].length, 1);
        else assert.match(a.failures.join(' '), /duplicate normalized/);
        assert.equal(r.manifestUnchanged, true);
    }
});
test('malformed and missing list evidence never passes discovery', async () => {
    for (const body of [
        '',
        'console.log("null");',
        'console.log("bad");',
        'console.log(JSON.stringify([existing]));process.exit(7);',
    ]) {
        const r = await discovery(body);
        assert.equal(r.status, 1);
        assert.equal(JSON.parse(r.stdout).acceptance, 'NOT_RUN');
        assert.equal(r.manifestUnchanged, true);
    }
});
test('discovery and update or filtered run arguments are mutually exclusive', async () => {
    for (const args of [['--update'], ['--', '--testPathPattern=partial'], ['--accept-removals']]) {
        const r = await discovery('console.log(JSON.stringify([existing]));', { args });
        assert.equal(r.status, 1);
        assert.match(r.stderr, /--discover must be standalone/);
        assert.equal(r.manifestUnchanged, true);
    }
});
test('a deleted test title cannot silently rebaseline', async () => {
    const body = "report.testResults[0].assertionResults[0].fullName='renamed';writeReport();";
    const r = await fixture(body, { args: ['--update'] });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /manifest test missing/);
    assert.equal(r.manifestUnchanged, true);
    const approved = await fixture(body, { args: ['--update', '--accept-removals'] });
    assert.equal(approved.status, 0);
    assert.equal(approved.manifestUnchanged, false);
});
test('empty or skipped evidence never updates even with reviewed removals', async () => {
    for (const body of [
        'report.testResults[0].assertionResults=[];report.numTotalTests=report.numPassedTests=0;',
        "report.testResults[0].assertionResults[0].status='pending';report.numPassedTests=0;report.numPendingTests=1;",
    ]) {
        const r = await fixture(body + 'writeReport();', { args: ['--update', '--accept-removals'] });
        assert.equal(r.status, 1);
        assert.equal(r.manifestUnchanged, true);
    }
});
test('deleted frozen suites require review; additional passing tests may rebaseline', async () => {
    const extraManifest = [{ file: 'test/smoke/old.test.ts', tests: ['old expectation'] }];
    const r = await fixture('writeReport();', { args: ['--update'], extraManifest });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /frozen suite missing/);
    assert.equal(r.manifestUnchanged, true);
    const approved = await fixture('writeReport();', { args: ['--update', '--accept-removals'], extraManifest });
    assert.equal(approved.status, 0);
    const added = await fixture(
        "report.testResults[0].assertionResults.push({fullName:'new test',status:'passed'});report.numPassedTests=report.numTotalTests=2;writeReport();",
        { args: ['--update'] },
    );
    assert.equal(added.status, 0);
    assert.equal(added.manifestUnchanged, false);
});
test('changing source-path snapshot during discovery must fail', async () => {
    const r = await discovery(
        "fs.writeFileSync(root+'/test/smoke/concurrent.test.ts','//added');console.log(JSON.stringify([existing]));",
    );
    assert.equal(r.status, 1);
    assert.match(r.stdout, /suite files changed during discovery/);
});
test('physically present nested suites cannot be hidden by a flat testMatch', async () => {
    const r = await discovery('console.log(JSON.stringify([existing]));', {
        setup: (root) => {
            fs.mkdirSync(path.join(root, 'test/smoke/nested'));
            fs.writeFileSync(path.join(root, 'test/smoke/nested/new.test.ts'), '// excluded');
        },
    });
    const a = JSON.parse(r.stdout);
    assert.equal(r.status, 1);
    assert.equal(a.acceptance, 'NOT_RUN');
    assert.deepEqual(a.changes.notDiscovered, ['test/smoke/nested/new.test.ts']);
});

test('explicit raw result preserves RED and malformed bytes without changing the gate', async () => {
    const args = ['--retain-jest=<RETAINED>'];
    const success = await fixture('writeReport();', { args });
    assert.equal(success.status, 0);
    assert.equal(JSON.parse(success.retained).numPassedTests, 1);
    const failed = await fixture(
        "report.success=false; report.numPassedTests=0; report.numFailedTests=1; report.testResults[0].status='failed'; report.testResults[0].assertionResults[0].status='failed'; writeReport(); process.exit(7);",
        { args },
    );
    assert.equal(failed.status, 7);
    assert.equal(JSON.parse(failed.retained).testResults[0].assertionResults[0].status, 'failed');
    const corrupt = await fixture("fs.writeFileSync(outFile,'{truncated');", { args });
    assert.equal(corrupt.status, 1);
    assert.equal(corrupt.retained, '{truncated');
    const prior = await fixture('writeReport();', {
        args,
        setup: (root) => fs.writeFileSync(path.join(root, 'actual-jest.json'), 'prior-run'),
    });
    assert.equal(prior.status, 1);
    assert.equal(prior.retained, 'prior-run');
});
