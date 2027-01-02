// RC02: produce a local offline package + separately pinnable identity, never publish.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { digest } from '../cli/host/local-resource-contract.mjs';
import { readProfile, verifyInstallation } from '../cli/release-profile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const { verifySourceBinding } = require('../../build/source-binding.cjs');
const { stripRuntimeSourceMap } = require('../../build/runtime-layout.cjs');
const [dest, npmCli] = process.argv.slice(2);
if (!dest || !npmCli || process.argv.length !== 4)
    throw Error('Usage: node pack-sdk-release.mjs <new-directory> <absolute-path-to-npm-cli.js>');
if (!path.isAbsolute(npmCli)) throw Error('Supply an absolute npm-cli.js path');
const out = path.resolve(dest);
if (fs.existsSync(out)) throw Error('Output already exists');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const source = git('rev-parse', 'HEAD');
if (
    git(
        'status',
        '--porcelain',
        '--untracked-files=all',
        '--',
        'src',
        'vendor',
        'package.json',
        'package-lock.json',
        'tools/build',
        ':(exclude)tools/build/build-number.json',
    )
)
    throw Error('Uncommitted SDK build inputs');
const record = (bytes) => ({ bytes: bytes.length, sha256: digest(bytes) });
const sourceBinding = {};
for (const [role, filename] of [
    ['dev', 'cocosair.module.js'],
    ['min', 'cocosair.module.min.js'],
]) {
    const bundle = path.join(root, 'build', filename);
    const r = verifySourceBinding(root, bundle);
    if (!r.matches || !r.compared) throw Error('Unbound SDK ' + role + '; run npm run build:all first');
    const expected = Buffer.from(stripRuntimeSourceMap(fs.readFileSync(bundle, 'utf8')));
    if (!expected.equals(fs.readFileSync(path.join(root, 'build/npm', filename))))
        throw Error('Packed JS not derived from current bound bundle: ' + role);
    sourceBinding[role] = r.receiptSha256;
}
const stage = fs.mkdtempSync(path.join(path.dirname(out), '.rc-sdk-stage-'));
const consumer = fs.mkdtempSync(path.join(path.dirname(out), '.rc-sdk-consumer-'));
const npm = (args, cwd) =>
    execFileSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 ** 2 });
try {
    const [packed] = JSON.parse(
        npm(['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', stage], root),
    );
    const tgz = path.join(stage, packed.filename);
    const files = packed.files
        .map(({ path: p, size }) => {
            const bytes = fs.readFileSync(path.join(root, p));
            if (bytes.length !== size) throw Error('Packed file size differs: ' + p);
            return { path: p, ...record(bytes) };
        })
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const manifest = {
        schema: 'air-commercial-sdk-release-v1',
        name: packed.name,
        version: packed.version,
        candidateCommit: source,
        hostABI: 'air-local-resource-v1',
        lockSha256: digest(fs.readFileSync(path.join(root, 'package-lock.json'))),
        sourceBinding,
        archive: record(fs.readFileSync(tgz)),
        files,
        toolchain: { node: process.version, npm: npm(['--version'], root).trim() },
        generatedAt: new Date().toISOString(),
    };
    const manifestFile = path.join(stage, 'sdk-release.json');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    const pin = digest(fs.readFileSync(manifestFile));
    fs.writeFileSync(path.join(consumer, 'package.json'), '{"name":"rc02-isolated-test","private":true}');
    npm(
        [
            'install',
            '--offline',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            '--no-package-lock',
            '--cache',
            path.join(consumer, '.cache'),
            tgz,
        ],
        consumer,
    );
    verifyInstallation(path.join(consumer, 'node_modules', 'cocosair.js'), readProfile(manifestFile, pin));
    if (git('rev-parse', 'HEAD') !== source || fs.existsSync(out)) throw Error('Candidate or destination changed');
    fs.renameSync(stage, out);
    console.log(
        JSON.stringify({
            source,
            archive: packed.filename,
            manifest: 'sdk-release.json',
            manifestSha256: pin,
            verifiedInstalledFiles: files.length,
            scope: 'offline SDK package only; not a release signature',
        }),
    );
} finally {
    fs.rmSync(consumer, { recursive: true, force: true });
    fs.rmSync(stage, { recursive: true, force: true });
}
