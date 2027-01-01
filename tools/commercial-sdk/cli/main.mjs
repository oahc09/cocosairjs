#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { digest, mountAssets, resourceResponse } from './host/local-resource-contract.mjs';

import { projectFiles, descriptor } from './project-assets.mjs';
import { stageGame, steamPreparation, writeStageReceipt } from './desktop-stage.mjs';
import { readProfile, verifyInstallation, verifyFile } from './release-profile.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
let sdkHash = 'd49d3ac22a927cdf92ce6b92913b188a372fb9be5e60a37c058bd705273cc072';
let bundleHash = '753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18';
let release = null;
let releasePin = null;
const winHash = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3';
const csp =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
function requireFile(f, label) {
    if (!f || !fs.existsSync(f) || !fs.lstatSync(f).isFile())
        throw Error('Missing ' + label + ': ' + (f || '(not supplied)'));
    return fs.readFileSync(f);
}
function check(bytes, hash, label) {
    if (digest(bytes) !== hash) throw Error(label + ' SHA-256 mismatch');
    return bytes;
}
function write(file, bytes) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes, { flag: 'wx' });
}
function json(file, data) {
    write(file, JSON.stringify(data, null, 2) + '\n');
}
function atomic(target, fn) {
    const out = path.resolve(target);
    if (fs.existsSync(out)) throw Error('Output already exists: ' + out);
    const stage = fs.mkdtempSync(path.join(path.dirname(out), '.air-stage-'));
    try {
        fn(stage);
        if (fs.existsSync(out)) throw Error('Output already exists: ' + out);
        fs.renameSync(stage, out);
    } finally {
        fs.rmSync(stage, { recursive: true, force: true });
    }
}
function sdk(project) {
    check(requireFile(path.join(project, 'vendor/sdk.tgz'), 'local SDK archive'), sdkHash, 'SDK archive');
    const pkg = path.join(project, 'node_modules/cocosair.js');
    const meta = JSON.parse(
        requireFile(
            path.join(pkg, 'package.json'),
            'installed SDK; run npm install --offline --ignore-scripts --no-audit --no-fund',
        ),
    );
    if (release) verifyInstallation(pkg, release);
    if (meta.name !== 'cocosair.js' || meta.version !== (release?.version ?? '1.0.0'))
        throw Error('Unexpected installed SDK identity');
    const bundle = check(
        requireFile(path.join(pkg, 'build/npm/cocosair.module.js'), 'installed SDK bundle'),
        bundleHash,
        'SDK bundle',
    );
    return { pkg, bundle };
}
function init(project, archive) {
    const sdkBytes = check(requireFile(archive, 'local SDK tarball'), sdkHash, 'SDK archive');
    if (release) verifyFile(sdkBytes, release.archive, 'archive');
    atomic(project, (stage) => {
        for (const name of ['index.html', 'game.mjs', 'rules.mjs', 'rules.test.mjs'])
            write(path.join(stage, name), requireFile(path.join(here, 'template', name), name));
        json(path.join(stage, descriptor), { schema: 'air-project-assets-v1', assets: [] });
        write(path.join(stage, 'vendor/sdk.tgz'), sdkBytes);
        json(path.join(stage, 'package.json'), {
            name: 'crystal-trail',
            version: '1.0.0',
            private: true,
            type: 'module',
            dependencies: { 'cocosair.js': 'file:vendor/sdk.tgz' },
            scripts: { test: 'node --test rules.test.mjs' },
        });
        write(path.join(stage, '.gitignore'), 'node_modules/\ndist/\n');
    });
}
function loaded(dir) {
    const manifest = JSON.parse(requireFile(path.join(dir, 'manifest.json'), 'built manifest'));
    const mounted = mountAssets(path.join(dir, 'resources'), manifest);
    const engine = manifest.find((x) => x.id === 'engine/cocosair.module.js');
    if (engine?.sha256 !== bundleHash) throw Error('Built SDK identity mismatch');
    return { manifest, mounted };
}
function verifiedBuild(dir) {
    const { manifest, mounted } = loaded(dir);
    const r = JSON.parse(requireFile(path.join(dir, 'receipt.json'), 'build identity receipt'));
    if (
        r.bundleHash !== bundleHash ||
        r.sdkHash !== sdkHash ||
        r.assets !== mounted.count ||
        r.bytes !== mounted.bytes ||
        (release && (r.candidateCommit !== release.candidateCommit || r.releaseManifestSha256 !== releasePin)) ||
        (!release && (r.candidateCommit !== undefined || r.releaseManifestSha256 !== undefined))
    )
        throw Error('Built release receipt mismatch; rebuild this output with the reviewed release');
    return { manifest, mounted };
}
function reportBuild(dir, profile) {
    const start = process.hrtime.bigint();
    const { manifest, mounted } = verifiedBuild(dir);
    const result = {
        scope: 'verified local web package, not Windows or Steam acceptance',
        sdkHash,
        bundleHash,
        releaseManifestSha256: releasePin,
        candidateCommit: release?.candidateCommit ?? null,
        assets: mounted.count,
        resourceBytes: mounted.bytes,
    };
    if (profile) {
        result.scope = 'local package read and digest profile only, not game FPS or target hardware performance';
        result.readAndVerifyMs = Number(process.hrtime.bigint() - start) / 1e6;
        result.largestAsset = manifest.reduce((a, b) => (a.size > b.size ? a : b)).id;
    }
    console.log(JSON.stringify(result));
}
function build(project, out) {
    const { pkg, bundle } = sdk(project);
    const files = projectFiles(project);
    atomic(out, (stage) => {
        const manifest = [];
        const emit = (id, bytes) => {
            write(path.join(stage, 'resources', id), bytes);
            manifest.push({ id, size: bytes.length, sha256: digest(bytes) });
        };
        for (const [id, bytes] of files) emit(id, bytes);
        emit('engine/cocosair.module.js', bundle);
        json(path.join(stage, 'manifest.json'), manifest);
        // Preserve SDK licensing files without claiming redistribution clearance.
        for (const id of ['LICENSE', 'licenses', 'docs/THIRD_PARTY_LICENSES.md', 'docs/license-decisions.json']) {
            const source = path.join(pkg, id);
            if (fs.existsSync(source))
                fs.cpSync(source, path.join(stage, 'sdk-licenses', id), { recursive: true, errorOnExist: true });
        }
        const m = loaded(stage).mounted;
        json(path.join(stage, 'receipt.json'), {
            sdkHash,
            bundleHash,
            ...(release && { candidateCommit: release.candidateCommit, releaseManifestSha256: releasePin }),
            assets: m.count,
            bytes: m.bytes,
        });
    });
}
function serve(dir, port) {
    const { mounted } = verifiedBuild(dir);
    const server = http.createServer((req, res) => {
        const host = '127.0.0.1:' + server.address().port;
        const r = resourceResponse(mounted, {
            method: req.method,
            target: req.url === '/' ? '/index.html' : req.url,
            host: req.headers.host,
            allowedHost: host,
            origin: req.headers.origin,
            fetchSite: req.headers['sec-fetch-site'],
        });
        res.writeHead(r.status, { ...r.headers, 'Content-Security-Policy': csp });
        res.end(r.body);
    });
    server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port + '/'));
}
function windows(dir, archive, out) {
    const { manifest } = verifiedBuild(dir);
    check(requireFile(archive, 'official Electron 45.8.2 Windows x64 ZIP'), winHash, 'Electron archive');
    atomic(out, (stage) => {
        const r = spawnSync('unzip', ['-q', path.resolve(archive), '-d', stage], { encoding: 'utf8' });
        if (r.status !== 0) throw Error('Electron unpack failed; install unzip: ' + (r.error?.message || r.stderr));
        const exe = path.join(stage, 'electron.exe'),
            b = requireFile(exe, 'electron.exe'),
            offset = b.readUInt32LE(0x3c);
        if (
            b.toString('ascii', 0, 2) !== 'MZ' ||
            b.toString('ascii', offset, offset + 4) !== 'PE\0\0' ||
            b.readUInt16LE(offset + 4) !== 0x8664 ||
            b.readUInt16LE(offset + 24) !== 0x20b
        )
            throw Error('Not Windows PE32+ x64');
        fs.renameSync(exe, path.join(stage, 'CrystalTrail.exe'));
        const app = path.join(stage, 'resources/app');
        fs.mkdirSync(app);
        fs.cpSync(path.join(dir, 'resources'), path.join(app, 'resources'), { recursive: true, errorOnExist: true });
        json(path.join(app, 'manifest.json'), manifest);
        for (const id of ['main.mjs', 'local-resource-contract.mjs'])
            write(path.join(app, id), requireFile(path.join(here, 'host', id), id));
        json(path.join(app, 'package.json'), {
            name: 'crystal-trail',
            version: '1.0.0',
            main: 'main.mjs',
            type: 'module',
        });
        fs.cpSync(path.join(dir, 'sdk-licenses'), path.join(app, 'sdk-licenses'), {
            recursive: true,
            errorOnExist: true,
        });
        fs.rmSync(path.join(stage, 'resources/default_app.asar'), { force: true });
        loaded(app);
        if (release) writeStageReceipt(stage, 'crystal-trail', release, releasePin, manifest.length);
        else
            json(path.join(stage, 'stage-receipt.json'), {
                scope: 'STATIC Windows PE32+ x64 staging; not executed, not approved for distribution',
                launch: 'CrystalTrail.exe',
                winHash,
                sdkHash,
                bundleHash,
                assets: manifest.length,
            });
    });
}
try {
    const [cmd, ...a] = process.argv.slice(2);
    // Keep historical R12 invocation byte-pinned. Never download or discover a replacement.
    if (a.includes('--release')) {
        const index = a.indexOf('--release');
        if (index !== a.length - 3 || a.lastIndexOf('--release') !== index)
            throw Error('Expected --release <manifest> <reviewed-sha256> as the final arguments');
        const [, manifest, pin] = a.splice(index, 3);
        release = readProfile(manifest, pin);
        releasePin = pin;
        sdkHash = release.archive.sha256;
        bundleHash = release.files.find((f) => f.path === 'build/npm/cocosair.module.js').sha256;
    }
    if (cmd === 'init' && a.length === 2) {
        init(...a);
        console.log('Initialized. Run npm install --offline --ignore-scripts --no-audit --no-fund in project.');
    } else if (cmd === 'doctor' && a.length === 1) {
        sdk(a[0]);
        const projectAssetCount = projectFiles(a[0]).size;
        console.log(
            JSON.stringify({
                sdkHash,
                bundleHash,
                ...(release && { candidateCommit: release.candidateCommit, releaseManifestSha256: releasePin }),
                node: process.version,
                projectAssetCount,
                ready: true,
            }),
        );
    } else if (cmd === 'test' && a.length === 1) {
        sdk(a[0]);
        const result = spawnSync(process.execPath, ['--test', 'rules.test.mjs'], {
            cwd: path.resolve(a[0]),
            stdio: 'inherit',
        });
        if (result.status !== 0)
            throw Error('Project tests did not pass: ' + (result.error?.message || result.signal || result.status));
    } else if (['verify', 'profile'].includes(cmd) && a.length === 1) {
        reportBuild(a[0], cmd === 'profile');
    } else if (cmd === 'build' && a.length === 2) {
        build(...a);
        console.log('Build complete');
    } else if (cmd === 'serve' && a.length === 2 && /^\d+$/.test(a[1]) && Number(a[1]) <= 65535)
        serve(a[0], Number(a[1]));
    else if (cmd === 'windows-game' && a.length === 3) {
        let result;
        atomic(a[2], (temporary) => {
            result = stageGame(a[0], a[1], temporary, release, releasePin);
        });
        console.log(JSON.stringify(result));
    } else if (cmd === 'steam-prepare' && a.length === 3) {
        let result;
        atomic(a[2], (temporary) => {
            result = steamPreparation(a[0], a[1], temporary, release, releasePin, true);
        });
        console.log(JSON.stringify(result));
    } else if (cmd === 'steam-verify' && a.length === 3) {
        console.log(JSON.stringify(steamPreparation(a[0], a[1], a[2], release, releasePin, false)));
    } else if (cmd === 'windows' && a.length === 3) {
        windows(...a);
        console.log('Static Windows package staged; not executed');
    } else
        throw Error(
            'Usage: air-commercial init <new-project> <SDK.tgz> | doctor <project> | build <project> <new-output> | test <project> | verify <output> | profile <output> | serve <output> <port> | windows <output> <Electron.zip> <new-output> | windows-game <installed-game> <Electron.zip> <new-stage> | steam-prepare|steam-verify <stage> <reviewed-stage-receipt-sha256> <sibling-preparation-directory>',
        );
} catch (e) {
    console.error('air-commercial:', e.message);
    process.exitCode = 1;
}
