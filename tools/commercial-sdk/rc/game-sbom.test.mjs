import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { gameSbom } from './create-game-sbom.mjs';
test('inventory covers exact installed resources/notices and flags mismatched sources without rights signoff', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'commercial-sbom-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const write = (id, data) => {
        const p = path.join(root, id);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, data);
    };
    const hash = (b) => createHash('sha256').update(b).digest('hex');
    const bundle = 'fixture engine',
        notice = 'fixture notice',
        bundleSha = hash(bundle),
        noticeSha = hash(notice);
    const release = {
        candidateCommit: 'a'.repeat(40),
        archive: { sha256: hash('fixture SDK') },
        files: [
            { path: 'build/npm/cocosair.module.js', sha256: bundleSha },
            { path: 'LICENSE', bytes: notice.length, sha256: noticeSha },
        ],
    };
    const asset = {
        id: 'sdk-engine',
        path: 'engine.js',
        pack: 'engine',
        bytes: bundle.length,
        sha256: bundleSha,
        license: 'not reviewed',
    };
    const m = {
        game: 'rune-expedition',
        contentRevision: 3,
        sdkCommit: release.candidateCommit,
        sdkArchiveSha256: release.archive.sha256,
        sdkSha256: bundleSha,
        assets: [asset],
        notices: [{ path: 'sdk-licenses/LICENSE', bytes: notice.length, sha256: noticeSha }],
    };
    const manifest = () => write('package-manifest.json', JSON.stringify(m));
    write('resources/engine.js', bundle);
    write('sdk-licenses/LICENSE', notice);
    write('manifest.json', JSON.stringify([{ id: 'engine.js', size: bundle.length, sha256: bundleSha }]));
    manifest();
    const call = () => gameSbom(root, release, hash('reviewed manifest'));
    const r = call();
    assert.equal(r.files.length, 4);
    assert.equal(r.relationships.length, 4);
    assert.equal(r.packages[0].licenseConcluded, 'NOASSERTION');
    assert.notEqual(call().documentNamespace, r.documentNamespace);
    write('resources/engine.js', 'different');
    assert.throws(call, /Inventory mismatch/);
    write('resources/engine.js', bundle);
    write('extra.txt', 'old data');
    assert.throws(call, /Unlisted files/);
    fs.unlinkSync(path.join(root, 'extra.txt'));
    m.assets[0].sha256 = hash('different SDK');
    manifest();
    assert.throws(call, /engine asset/);
    m.assets[0].sha256 = bundleSha;
    m.notices[0].sha256 = hash('unreviewed');
    manifest();
    assert.throws(call, /notice not bound/);
});
