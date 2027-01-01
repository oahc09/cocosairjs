// Read an independently pinned local archive. Execute no package scripts or network requests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readProfile, verifyFile, verifyInstallation } from '../cli/release-profile.mjs';
import { fileSpdx } from './file-spdx.mjs';
const [kind, archive, archivePin, npmCli, out, ...profile] = process.argv.slice(2);
if (
    !['sdk', 'cli'].includes(kind) ||
    !out ||
    !npmCli ||
    !path.isAbsolute(npmCli) ||
    fs.existsSync(out) ||
    profile.length !== (kind === 'sdk' ? 2 : 0) ||
    !/^[0-9a-f]{64}$/.test(archivePin)
)
    throw Error(
        'Expected sdk|cli <archive> <reviewed-archive-sha256> <absolute npm-cli.js> <new.spdx.json> [sdk-release.json reviewed-manifest-sha256]',
    );
const bytes = fs.readFileSync(archive),
    digest = createHash('sha256').update(bytes).digest('hex');
if (digest !== archivePin) throw Error('npm archive identity mismatch');
const rel = kind === 'sdk' ? readProfile(...profile) : null;
if (rel) verifyFile(bytes, rel.archive, 'sdk archive');
const name = kind === 'sdk' ? 'cocosair.js' : 'cocosair-commercial-cli';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-npm-sbom-'));
try {
    fs.writeFileSync(path.join(temp, 'package.json'), '{"private":true,"name":"sbom-consumer"}');
    // Install the verified bytes, not a second read of a possibly replaced input path.
    const tar = path.join(temp, 'input.tgz');
    fs.writeFileSync(tar, bytes, { flag: 'wx' });
    execFileSync(
        process.execPath,
        [
            npmCli,
            'install',
            '--offline',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            '--cache',
            path.join(temp, '.cache'),
            tar,
        ],
        { cwd: temp, stdio: 'pipe' },
    );
    const pkg = path.join(temp, 'node_modules', name),
        metadata = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json')));
    if (metadata.name !== name || !metadata.version) throw Error('Unexpected package identity');
    if (rel) verifyInstallation(pkg, rel);
    const lock = JSON.parse(fs.readFileSync(path.join(temp, 'package-lock.json')));
    const paths = Object.keys(lock.packages).filter((k) => k !== '');
    if (paths.length !== 1 || paths[0] !== 'node_modules/' + name)
        throw Error('Additional installed dependency detected; explicit component inventory required');
    const files = new Map(),
        claims = new Map();
    function walk(dir, prefix = '') {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const id = prefix + e.name,
                file = path.join(dir, e.name);
            if (e.isDirectory()) walk(file, id + '/');
            else if (e.isFile()) {
                files.set(id, fs.readFileSync(file));
                claims.set(
                    id,
                    'Installed from reviewed local npm archive. Check shipped notices and upstream grants separately.',
                );
            } else throw Error('Non-regular package member ' + id);
        }
    }
    walk(pkg);
    const doc = fileSpdx({ name, versionInfo: metadata.version, reviewedPin: archivePin, bytes: files, claims });
    doc.packages[0].checksums = [{ algorithm: 'SHA256', checksumValue: archivePin }];
    doc.packages[0].comment =
        'Archive checksum refers to supplied npm tarball. Installed external npm dependencies: 0; bundled third-party code is not declared rights-cleared.';
    fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
    console.log(
        JSON.stringify({
            name,
            files: files.size,
            externalInstalledNpmDependencies: paths.length - 1,
            archiveSha256: digest,
        }),
    );
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
