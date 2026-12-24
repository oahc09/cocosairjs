// Verify the reviewed frozen Spark identity, then carry exact notices with optional distributions.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const NOTICE_DIR = 'spark-notices';
const LEDGER = 'docs/licenses/spark-actual-build/actual-build.json';
const MATERIALS = 'docs/licenses/spark-materials.json';
const DECISION = 'spark-rs WASM 与 wasm-bindgen glue';
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function verifiedBytes(base, row) {
    if (!row || typeof row.path !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256))
        throw new Error('Invalid Spark notice record');
    const root = path.resolve(base);
    const file = path.resolve(root, row.path);
    if (!file.startsWith(root + path.sep) || !fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file)
        throw new Error('Invalid Spark notice path: ' + row.path);
    const bytes = fs.readFileSync(file);
    if (digest(bytes) !== row.sha256 || (row.bytes != null && bytes.length !== row.bytes))
        throw new Error('Spark notice or evidence drift: ' + row.path);
    return bytes;
}

function prepareSparkNotices(root) {
    const decision = JSON.parse(fs.readFileSync(path.join(root, 'docs/license-decisions.json'), 'utf8')).decisions[DECISION];
    if (decision?.disposition !== 'accepted' || !Array.isArray(decision.authorizationEvidence))
        throw new Error('Spark distribution evidence has not been accepted');
    const notices = new Map();
    const add = (item) => {
        if (!item.path.startsWith('docs/licenses/') && !item.path.startsWith('licenses/'))
            throw new Error('Not an original license/evidence path: ' + item.path);
        const data = verifiedBytes(root, item);
        const prior = notices.get(item.path);
        if (prior && prior.sha256 !== item.sha256) throw new Error('Conflicting Spark notice: ' + item.path);
        notices.set(item.path, { path: item.path, bytes: data.length, sha256: item.sha256 });
        return data;
    };
    for (const item of decision.authorizationEvidence) add(item);
    if (!notices.has(LEDGER) || !notices.has(MATERIALS)) throw new Error('Missing reviewed Spark evidence register');
    const ledger = JSON.parse(verifiedBytes(root, notices.get(LEDGER)));
    const material = JSON.parse(verifiedBytes(root, notices.get(MATERIALS)));
    if (ledger.schema !== 'spark-actual-build-licenses/1') throw new Error('Unknown Spark evidence register');
    for (const item of ledger.bindings) verifiedBytes(root, item);
    for (const item of material.files) add(item);
    for (const item of ledger.sourceFiles) add(item);
    for (const item of ledger.rustStandardLibrary.files) add(item);
    for (const item of ledger.generatedGlueLicense.files) add(item);
    add(ledger.zopfliApacheOnly.originalCOPYING);
    for (const filename of ['licenses/LICENSE_spark.txt', 'licenses/LICENSE_fflate.txt']) {
        const item = ledger.bindings.find((x) => x.path === filename);
        if (!item) throw new Error('Missing Spark distribution license: ' + filename);
        add(item);
    }
    const binding = (name) => ledger.bindings.find((x) => x.path === name)?.sha256;
    if (
        binding('vendor/spark-rs/spark_rs_bg.wasm') !== material.wasmSha256 ||
        binding('vendor/spark/rust/Cargo.lock') !== material.cargoLockSha256
    )
        throw new Error('Spark build evidence and original license materials refer to different binaries or locks');
    const compile = verifiedBytes(root, notices.get('docs/licenses/spark-actual-build/compile.log'))
        .toString()
        .match(/Z +Compiling [^ ]+ v[^\s]+/g)
        .map((line) => line.replace(/^Z +Compiling /, '').replace(' v', '@'));
    const registry = JSON.parse(verifiedBytes(root, notices.get('docs/licenses/spark-actual-build/registry-notice-readback.json')));
    const archives = new Map(registry.results.map((x) => [x.key, x]));
    const declared = JSON.parse(verifiedBytes(root, notices.get('docs/licenses/wasm-crates.json')));
    const closure = new Map(declared.packages.map((x) => [x.name + '@' + x.version, x]));
    const seen = new Set();
    const ordinals = new Set();
    let observedNotices = 0;
    for (const item of ledger.packages) {
        const key = item.name + '@' + item.version;
        const original = closure.get(key);
        if (!original || seen.has(key) || item.declaredLicense !== original.license)
            throw new Error('Invalid Spark package identity: ' + key);
        seen.add(key);
        for (const record of item.noticeFiles) add(record);
        if (!item.workspace) {
            if (
                item.archiveSha256 !== original.crateSha256 ||
                JSON.stringify(item.noticeFiles) !== JSON.stringify(original.noticeFiles)
            )
                throw new Error('Incomplete Spark original notice set: ' + key);
        }
        if (item.compiledOrdinal !== null) {
            if (compile[item.compiledOrdinal - 1] !== key || ordinals.has(item.compiledOrdinal))
                throw new Error('Spark compile log mismatch: ' + key);
            ordinals.add(item.compiledOrdinal);
            if (!item.workspace) {
                const archive = archives.get(key);
                if (archive?.status !== 'ARCHIVE_MATCH' || archive.archiveSha256 !== item.archiveSha256)
                    throw new Error('Missing Spark exact crate archive receipt: ' + key);
                for (const notice of item.noticeFiles) {
                    if (!archive.notices.some((x) => x.local === notice.path && x.sha256 === notice.sha256 && x.upstream.length))
                        throw new Error('Missing Spark original notice receipt: ' + notice.path);
                    observedNotices++;
                }
            }
        }
    }
    if (
        seen.size !== closure.size ||
        seen.size !== ledger.counts.conservativeClosure ||
        ordinals.size !== compile.length ||
        compile.length !== ledger.counts.compiled ||
        archives.size !== ledger.counts.compiledRegistry ||
        observedNotices !== ledger.counts.actualRegistryNoticeFilesMatched
    )
        throw new Error('Spark observed or conservative dependency closure is incomplete');
    return [...notices.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function writeNoticeDirectory(source, destination, records) {
    for (const item of records) {
        const bytes = verifiedBytes(source, item);
        const out = path.join(destination, item.path);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, bytes);
        verifiedBytes(destination, item);
    }
}

function writeSparkNotices(root, outDir) {
    const records = prepareSparkNotices(root);
    writeNoticeDirectory(root, path.join(outDir, NOTICE_DIR), records);
    return records;
}

function copySparkNotices(root, buildDir, artifactDir) {
    const records = prepareSparkNotices(root);
    // Verify the existing complete build notice directory before copying any files.
    const source = path.join(buildDir, NOTICE_DIR);
    for (const item of records) verifiedBytes(source, item);
    writeNoticeDirectory(source, path.join(artifactDir, NOTICE_DIR), records);
}

function verifySparkBundle(root, bytes) {
    const text = Buffer.from(bytes).toString('utf8');
    const matches = text.match(/AGFzbQE[A-Za-z0-9+/=]{1000,}/g) || [];
    const original = fs.readFileSync(path.join(root, 'vendor/spark-rs/spark_rs_bg.wasm'));
    if (
        matches.length !== 1 ||
        !Buffer.from(matches[0], 'base64').equals(original) ||
        !text.includes('./spark-notices/docs/licenses/spark-actual-build/REVIEW.md')
    )
        throw new Error('Spark bundle must contain the reviewed WASM and the notice-directory reference');
}

module.exports = { prepareSparkNotices, writeSparkNotices, copySparkNotices, verifySparkBundle, NOTICE_DIR };
