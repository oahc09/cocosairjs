import fs from 'node:fs';
import path from 'node:path';
import { digest, validateAssetId } from './host/local-resource-contract.mjs';

export const required = [
    'package.json',
    'build/npm/cocosair.module.js',
    'build/npm/cocosair.module.min.js',
    'build/cocosair.module.d.ts',
    'build/cocosair.legacy.d.ts',
    'LICENSE',
];
const hash = /^[a-f0-9]{64}$/;
const validRecord = (r) => r && Number.isSafeInteger(r.bytes) && r.bytes >= 0 && hash.test(r.sha256);

// A reviewed out-of-band digest pins the exact manifest, not just a field inside it.
export function readProfile(file, trustedDigest) {
    const bytes = fs.readFileSync(file);
    if (!hash.test(trustedDigest) || digest(bytes) !== trustedDigest) throw Error('Release manifest digest mismatch');
    const m = JSON.parse(bytes);
    if (
        m.schema !== 'air-commercial-sdk-release-v1' ||
        m.name !== 'cocosair.js' ||
        !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(m.version) ||
        !/^[a-f0-9]{40}$/.test(m.candidateCommit) ||
        !hash.test(m.lockSha256) ||
        !hash.test(m.sourceBinding?.dev) ||
        !hash.test(m.sourceBinding?.min) ||
        !validRecord(m.archive) ||
        !Array.isArray(m.files) ||
        m.hostABI !== 'air-local-resource-v1'
    )
        throw Error('Invalid SDK release manifest');
    const names = new Set();
    for (const f of m.files) {
        if (!validRecord(f) || !validateAssetId(f.path) || names.has(f.path.toLowerCase()))
            throw Error('Invalid or duplicate SDK release member');
        names.add(f.path.toLowerCase());
    }
    for (const p of required) if (!m.files.some((f) => f.path === p)) throw Error('Missing SDK release member: ' + p);
    return m;
}

export function verifyFile(bytes, expected, label) {
    if (bytes.length !== expected.bytes || digest(bytes) !== expected.sha256)
        throw Error('SDK release bytes mismatch: ' + label);
}
export function verifyInstallation(pkg, m) {
    const meta = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json')));
    if (meta.name !== m.name || meta.version !== m.version) throw Error('SDK package identity mismatch');
    for (const f of m.files) {
        const p = path.resolve(pkg, f.path);
        if (fs.realpathSync(p) !== path.join(fs.realpathSync(pkg), f.path) || !fs.lstatSync(p).isFile())
            throw Error('Non-regular SDK member: ' + f.path);
        verifyFile(fs.readFileSync(p), f, f.path);
    }
}
