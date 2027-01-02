import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { digest } from '../cli/host/local-resource-contract.mjs';
import { required, readProfile, verifyFile, verifyInstallation } from '../cli/release-profile.mjs';

test('candidate manifest pins normal contents, version and SDK identity independently of archive location', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-profile-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const pkg = path.join(tmp, 'sdk');
    const raw = (p) => Buffer.from(p === 'package.json' ? '{"name":"cocosair.js","version":"1.0.1"}' : p);
    const row = (p) => ({ path: p, bytes: raw(p).length, sha256: digest(raw(p)) });
    const a = Buffer.from('local test fixture');
    const m = {
        schema: 'air-commercial-sdk-release-v1',
        name: 'cocosair.js',
        version: '1.0.1',
        hostABI: 'air-local-resource-v1',
        candidateCommit: 'c'.repeat(40),
        lockSha256: 'a'.repeat(64),
        sourceBinding: { dev: '1'.repeat(64), min: '2'.repeat(64) },
        archive: { bytes: a.length, sha256: digest(a) },
        files: required.map(row),
    };
    for (const f of m.files) {
        const p = path.join(pkg, f.path);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, raw(f.path));
    }
    const file = path.join(tmp, 'release.json');
    const put = (profile) => {
        const bytes = Buffer.from(JSON.stringify(profile));
        fs.writeFileSync(file, bytes);
        return digest(bytes);
    };
    const reviewed = put(m);
    verifyInstallation(pkg, readProfile(file, reviewed));
    verifyFile(a, m.archive, 'archive');
    assert.throws(() => verifyFile(Buffer.concat([a, a]), m.archive, 'archive'), /bytes mismatch/);
    const stale = path.join(pkg, 'old-release.txt');
    fs.writeFileSync(stale, 'stale');
    assert.throws(() => verifyInstallation(pkg, m), /Unexpected installed SDK member: old-release.txt/);
    fs.unlinkSync(stale);
    fs.writeFileSync(path.join(pkg, 'LICENSE'), 'different');
    assert.throws(() => verifyInstallation(pkg, m), /LICENSE/);
    let bad = { ...m, version: '2.0.0' };
    put(bad);
    assert.throws(() => readProfile(file, reviewed), /manifest digest/);
    assert.throws(() => verifyInstallation(pkg, bad), /identity/);
    for (bad of [
        { ...m, schema: 'wrong' },
        { ...m, hostABI: 'unknown' },
        { ...m, files: m.files.slice(1) },
        { ...m, files: m.files.filter((f) => f.path !== 'build/npm/webgpu/twgsl.wasm') },
        { ...m, files: [...m.files, m.files[0]] },
    ]) {
        const pin = put(bad);
        assert.throws(() => readProfile(file, pin));
    }
});
