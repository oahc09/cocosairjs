const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareSparkNotices, writeSparkNotices, copySparkNotices, verifySparkBundle, NOTICE_DIR } = require('./spark-notices.cjs');
const { distributionFailures } = require('../verify/verify-licenses.cjs');

const root = path.resolve(__dirname, '../..');
const decisionName = 'spark-rs WASM 与 wasm-bindgen glue';

test('reviewed Spark originals travel with standalone and Gallery outputs, and stale inputs fail closed', (t) => {
    const records = prepareSparkNotices(root);
    const decisions = JSON.parse(fs.readFileSync(path.join(root, 'docs/license-decisions.json'), 'utf8')).decisions;
    assert.deepEqual(distributionFailures(decisions, 'spark'), []);
    assert.equal(distributionFailures({ ...decisions, [decisionName]: { disposition: 'pending' } }, 'spark').length, 1);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'air-spark-notice-proof-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const original = path.join(temp, 'repo');
    fs.mkdirSync(original);
    // Clone only the exact reviewed files into the negative-case fixture.
    const binding = JSON.parse(fs.readFileSync(path.join(root, 'docs/licenses/spark-actual-build/actual-build.json')));
    for (const rel of new Set([...records.map((r) => r.path), ...binding.bindings.map((r) => r.path), 'docs/license-decisions.json'])) {
        const dest = path.join(original, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(root, rel), dest);
    }
    assert.deepEqual(prepareSparkNotices(original), records);
    for (const [rel, expected] of [
        ['docs/licenses/wasm-crates/zopfli-0.8.3/COPYING', /drift/],
        ['vendor/spark-rs/spark_rs_bg.wasm', /drift/],
        ['docs/licenses/spark-actual-build/compile.log', /drift/],
    ]) {
        const file = path.join(original, rel);
        const bytes = fs.readFileSync(file);
        fs.appendFileSync(file, '\nchanged');
        assert.throws(() => prepareSparkNotices(original), expected);
        fs.writeFileSync(file, bytes);
    }
    const wasm = fs.readFileSync(path.join(original, 'vendor/spark-rs/spark_rs_bg.wasm')).toString('base64');
    const banner = '/*! ./spark-notices/docs/licenses/spark-actual-build/REVIEW.md */';
    verifySparkBundle(original, Buffer.from(banner + ' "' + wasm + '"'));
    assert.throws(() => verifySparkBundle(original, Buffer.from('"' + wasm + '"')), /reviewed WASM/);
    assert.throws(() => verifySparkBundle(original, Buffer.from(banner + ' "' + wasm + '" "' + wasm + '"')), /reviewed WASM/);
    assert.throws(() => verifySparkBundle(original, Buffer.from(banner + ' "' + wasm.slice(0, -9) + '"')), /reviewed WASM/);
    const build = path.join(temp, 'build');
    const artifact = path.join(temp, 'artifact');
    assert.deepEqual(writeSparkNotices(original, build), records);
    copySparkNotices(original, build, artifact);
    for (const item of records)
        assert.deepEqual(fs.readFileSync(path.join(artifact, NOTICE_DIR, item.path)), fs.readFileSync(path.join(original, item.path)));
    const missing = path.join(build, NOTICE_DIR, 'licenses/LICENSE_spark.txt');
    fs.unlinkSync(missing);
    assert.throws(() => copySparkNotices(original, build, path.join(temp, 'rejected')));
    assert.equal(fs.existsSync(path.join(temp, 'rejected')), false);
});
