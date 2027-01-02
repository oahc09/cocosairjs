// Cross-stage only: never execute this PE or contact a platform in this command.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mountAssets, validateAssetId } from './host/local-resource-contract.mjs';
export const runtimePin = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3';
export const names = {
    'rune-expedition': 'RuneExpedition',
    'star-tide-defense': 'StarTideDefense',
    'refraction-sanctum': 'RefractionSanctum',
    'crystal-trail': 'CrystalTrail',
};
const host = fileURLToPath(new URL('./host/', import.meta.url));
const read = (p) => JSON.parse(fs.readFileSync(p));
const put = (p, x) => fs.writeFileSync(p, JSON.stringify(x, null, 2) + '\n', { flag: 'wx' });
export function fileHash(p) {
    if (!fs.lstatSync(p).isFile()) throw Error('Non-regular file: ' + p);
    const h = createHash('sha256'),
        buf = Buffer.allocUnsafe(1024 * 1024),
        fd = fs.openSync(p, 'r');
    try {
        let n;
        while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
        return h.digest('hex');
    } finally {
        fs.closeSync(fd);
    }
}
function inventory(dir, skip = '') {
    const all = [];
    function walk(d, prefix) {
        for (const f of fs
            .readdirSync(d, { withFileTypes: true })
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            const id = prefix + f.name,
                p = path.join(d, f.name);
            if (id === skip) continue;
            if (f.isDirectory()) walk(p, id + '/');
            else if (f.isFile()) all.push({ id, bytes: fs.statSync(p).size, sha256: fileHash(p) });
            else throw Error('Non-regular stage member: ' + id);
        }
    }
    walk(dir, '');
    return all;
}
function game(dir, release) {
    if (!release) throw Error('Reviewed modern SDK release required');
    const g = read(path.join(dir, 'package-manifest.json')),
        manifest = read(path.join(dir, 'manifest.json')),
        mounted = mountAssets(path.join(dir, 'resources'), manifest);
    if (
        !Object.hasOwn(names, g.game) ||
        g.game === 'crystal-trail' ||
        g.sdkCommit !== release.candidateCommit ||
        g.sdkArchiveSha256 !== release.archive.sha256 ||
        g.sdkSha256 !== release.files.find((f) => f.path === 'build/npm/cocosair.module.js')?.sha256
    )
        throw Error('Wrong source-bound installed game');
    const lookup = new Map(manifest.map((r) => [r.id, r])),
        ids = new Set();
    for (const a of g.assets) {
        const v = lookup.get(a.path);
        if (!v || v.size !== a.bytes || v.sha256 !== a.sha256 || ids.has(a.path))
            throw Error('Game index mismatch: ' + a.path);
        ids.add(a.path);
    }
    if (
        ids.size !== manifest.length ||
        g.assets.filter((a) => a.id === 'sdk-engine' && a.sha256 === g.sdkSha256).length !== 1
    )
        throw Error('Incomplete game resources');
    const resourceInventory = inventory(path.join(dir, 'resources'));
    if (resourceInventory.length !== lookup.size || resourceInventory.some((f) => !lookup.has(f.id)))
        throw Error('Unlisted game resource');
    const checks = new Map();
    for (const n of g.notices) {
        const rel = n.path.slice('sdk-licenses/'.length),
            f = release.files.find((x) => x.path === rel);
        if (
            !n.path.startsWith('sdk-licenses/') ||
            !validateAssetId(rel) ||
            !f ||
            f.bytes !== n.bytes ||
            f.sha256 !== n.sha256 ||
            checks.has(rel)
        )
            throw Error('Unbound notice');
        checks.set(rel, n.sha256);
    }
    for (const f of release.files.filter(
        (f) =>
            f.path === 'LICENSE' ||
            f.path.startsWith('licenses/') ||
            f.path === 'docs/THIRD_PARTY_LICENSES.md' ||
            f.path === 'docs/license-decisions.json',
    ))
        if (checks.get(f.path) !== f.sha256) throw Error('Required notice missing: ' + f.path);
    for (const f of inventory(path.join(dir, 'sdk-licenses')))
        if (checks.get(f.id) !== f.sha256 || !checks.delete(f.id)) throw Error('Notice content mismatch: ' + f.id);
    if (checks.size) throw Error('Notice missing on disk');
    return { g, manifest, count: mounted.count };
}
function pe(file) {
    const fd = fs.openSync(file, 'r'),
        hdr = Buffer.alloc(64),
        nt = Buffer.alloc(26);
    try {
        if (
            fs.readSync(fd, hdr, 0, 64, 0) !== 64 ||
            hdr.toString('ascii', 0, 2) !== 'MZ' ||
            fs.readSync(fd, nt, 0, 26, hdr.readUInt32LE(0x3c)) !== 26 ||
            nt.toString('ascii', 0, 4) !== 'PE\0\0' ||
            nt.readUInt16LE(4) !== 0x8664 ||
            nt.readUInt16LE(24) !== 0x20b
        )
            throw Error('Expected PE32+ x64');
    } finally {
        fs.closeSync(fd);
    }
}
export function stageGame(input, zip, dir, release, pin) {
    const { g, manifest, count } = game(input, release);
    if (fileHash(zip) !== runtimePin) throw Error('Wrong official Windows runtime ZIP');
    const unzip = spawnSync('unzip', ['-q', path.resolve(zip), '-d', dir], { encoding: 'utf8' });
    if (unzip.status !== 0) throw Error('Cannot unpack verified runtime: ' + (unzip.error?.message || unzip.stderr));
    const launch = names[g.game] + '.exe';
    pe(path.join(dir, 'electron.exe'));
    fs.renameSync(path.join(dir, 'electron.exe'), path.join(dir, launch));
    fs.rmSync(path.join(dir, 'resources/default_app.asar'), { force: true });
    const a = path.join(dir, 'resources/app');
    fs.mkdirSync(a);
    for (const f of ['main.mjs', 'local-resource-contract.mjs'])
        fs.copyFileSync(path.join(host, f), path.join(a, f), fs.constants.COPYFILE_EXCL);
    for (const f of ['resources', 'sdk-licenses'])
        fs.cpSync(path.join(input, f), path.join(a, f), { recursive: true, errorOnExist: true, force: false });
    put(path.join(a, 'package.json'), { name: g.game, version: release.version, main: 'main.mjs', type: 'module' });
    put(path.join(a, 'manifest.json'), manifest);
    mountAssets(path.join(a, 'resources'), manifest);
    return writeStageReceipt(dir, g.game, release, pin, count);
}
export function writeStageReceipt(dir, game, release, pin, count) {
    if (!Object.hasOwn(names, game)) throw Error('Unknown game');
    const launch = names[game] + '.exe';
    const inv = inventory(dir);
    const rc = {
        schema: 'air-desktop-static-v1',
        scope: 'Static x64 PE, not Windows execution, rights or Steam acceptance.',
        eligibleForUpload: false,
        game,
        launch,
        runtimeSha256: runtimePin,
        sdkCommit: release.candidateCommit,
        sdkSha256: release.archive.sha256,
        manifestPin: pin,
        assets: count,
        files: inv,
    };
    put(path.join(dir, 'stage-receipt.json'), rc);
    return {
        game,
        launch,
        assets: count,
        files: inv.length,
        bytes: inv.reduce((n, r) => n + r.bytes, 0),
        receiptSha256: fileHash(path.join(dir, 'stage-receipt.json')),
        eligibleForUpload: false,
    };
}
export function verifyStage(dir, expected, release, pin) {
    const f = path.join(dir, 'stage-receipt.json');
    if (fileHash(f) !== expected) throw Error('Stage receipt hash mismatch');
    const r = read(f);
    if (
        r.schema !== 'air-desktop-static-v1' ||
        r.runtimeSha256 !== runtimePin ||
        !Object.hasOwn(names, r.game) ||
        r.launch !== names[r.game] + '.exe' ||
        !release ||
        r.sdkCommit !== release.candidateCommit ||
        r.sdkSha256 !== release.archive.sha256 ||
        r.manifestPin !== pin ||
        r.eligibleForUpload !== false
    )
        throw Error('Stage identity mismatch');
    const inv = inventory(dir, 'stage-receipt.json');
    if (
        inv.length !== r.files.length ||
        inv.some((v, i) => r.files[i]?.id !== v.id || r.files[i]?.bytes !== v.bytes || r.files[i]?.sha256 !== v.sha256)
    )
        throw Error('Staged Windows files differ');
    for (const f of [
        r.launch,
        'icudtl.dat',
        'resources.pak',
        'ffmpeg.dll',
        'LICENSE',
        'LICENSES.chromium.html',
        'resources/app/manifest.json',
        'resources/app/main.mjs',
        'resources/app/sdk-licenses/LICENSE',
    ])
        if (!inv.some((v) => v.id === f)) throw Error('Required Windows member missing: ' + f);
    pe(path.join(dir, r.launch));
    return r;
}
// No Steam API/client, credentials, real IDs, uploader or auto-publication configuration.
function steamFiles(dir, steamDir, receipt, trustedStage) {
    const base = path.basename(path.resolve(dir)),
        out = path.resolve(steamDir);
    if (!validateAssetId(base) || path.dirname(path.resolve(dir)) !== path.dirname(out) || path.resolve(dir) === out)
        throw Error('Place Steam preparation in a new sibling of the verified stage');
    const app =
        '"AppBuild"\n{\n  "AppID" "@OWNER_APP_ID@"\n  "Desc" "' +
        receipt.game +
        ' internal preparation"\n  "BuildOutput" "../steam-build-output"\n  "ContentRoot" "../' +
        base +
        '"\n  "Depots"\n  {\n    "@OWNER_DEPOT_ID@" "depot_build.template.vdf"\n  }\n}\n';
    const depot =
        '"DepotBuild"\n{\n  "DepotID" "@OWNER_DEPOT_ID@"\n  "FileMapping"\n  {\n    "LocalPath" "*"\n    "DepotPath" "."\n    "recursive" "1"\n  }\n  "FileExclusion" "stage-receipt.json"\n}\n';
    const config = {
        schema: 'air-steam-offline-preparation-v1',
        game: receipt.game,
        launch: receipt.launch,
        os: 'windows',
        architecture: '64',
        contentRoot: '../' + base,
        stageReceiptSha256: trustedStage,
        payloadFiles: receipt.files.length,
        payloadBytes: receipt.files.reduce((n, f) => n + f.bytes, 0),
        sdkManifestSha256: receipt.manifestPin,
        appId: null,
        depotId: null,
        buildId: null,
        eligibleForUpload: false,
        scope: 'Template only. Platform authorization, actual Windows execution, licenses, upload, private-branch install/update and rollback not verified.',
    };
    return {
        'app_build.template.vdf': app,
        'depot_build.template.vdf': depot,
        'launch-and-depot-plan.json': JSON.stringify(config, null, 2) + '\n',
    };
}
export function steamPreparation(dir, stagePin, steamDir, release, pin, write) {
    const r = verifyStage(dir, stagePin, release, pin),
        files = steamFiles(dir, steamDir, r, stagePin);
    if (write) {
        for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(steamDir, n), s, { flag: 'wx' });
    } else {
        const actual = fs.readdirSync(steamDir).sort();
        if (actual.join() !== Object.keys(files).sort().join()) throw Error('Unexpected preparation contents');
        for (const [n, s] of Object.entries(files)) {
            const f = path.join(steamDir, n);
            if (!fs.lstatSync(f).isFile() || fs.readFileSync(f, 'utf8') !== s)
                throw Error('Template or launch configuration differs: ' + n);
        }
    }
    return {
        game: r.game,
        launch: r.launch,
        payloadFiles: r.files.length,
        templates: 2,
        eligibleForUpload: false,
        steamApiCalls: 0,
    };
}
