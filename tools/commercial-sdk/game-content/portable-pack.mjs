import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { digest, mountAssets, validateAssetId } from '../game-host/local-resource-contract.mjs';
const modulePath = 'node_modules/cocosair/build/npm/cocosair.module.js',
    sdkHash = '753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18';
const audio = ['card', 'choose', 'defeat', 'journey', 'reward', 'turn', 'victory'];
const noticeLock = JSON.parse(fs.readFileSync(new URL('./sdk-r12-notice-lock.json', import.meta.url), 'utf8'));
if (noticeLock.sdkSha256 !== sdkHash) throw Error('notice lock SDK mismatch');
const originalDefinitions = {
    'star-tide-defense': {
        files: [
            'index.html',
            'game.mjs',
            'sound.mjs',
            'world-render.mjs',
            'descriptions.mjs',
            'rules/star-tide-content.js',
            'rules/star-tide-defense.js',
        ],
        deps: {
            'index.html': ['game.mjs'],
            'game.mjs': [
                modulePath,
                'rules/star-tide-defense.js',
                'rules/star-tide-content.js',
                'sound.mjs',
                'world-render.mjs',
                'descriptions.mjs',
            ],
            'world-render.mjs': [modulePath, 'rules/star-tide-content.js'],
            'rules/star-tide-defense.js': ['rules/star-tide-content.js'],
        },
    },
    'refraction-sanctum': {
        files: ['index.html', 'game.mjs', 'sound.mjs', 'rules/refraction-sanctum.js'],
        deps: { 'index.html': ['game.mjs'], 'game.mjs': [modulePath, 'rules/refraction-sanctum.js', 'sound.mjs'] },
    },
};
const definitions = Object.fromEntries(
    Object.entries(originalDefinitions).map(([name, def]) => {
        const extra = name === 'star-tide-defense' ? 'input-actions.mjs' : 'menu-actions.mjs';
        return [
            name,
            {
                files: [...def.files, extra],
                deps: { ...def.deps, 'game.mjs': [...def.deps['game.mjs'], extra], [extra]: [modulePath] },
            },
        ];
    }),
);
const levels = [
    'o1',
    'o2',
    'o3',
    'o4',
    'g1',
    'g2',
    'g3',
    'g4',
    'a1',
    'a2',
    'a3',
    'a4',
    'ox1',
    'ox2',
    'gx1',
    'gx2',
    'ax1',
    'ax2',
].map((x) => 'assets/levels/' + x + '.json');
const c = definitions['refraction-sanctum'];
const runeFiles = [
    'index.html',
    'game.mjs',
    'locale.mjs',
    'sound.mjs',
    'portraits.mjs',
    'progression.mjs',
    'campaign-store.mjs',
    'menu-actions.mjs',
    'rules/board-state.js',
    'rules/card-battle.js',
    'rules/rune-expedition-content.js',
    'rules/rune-expedition-run.js',
];
const currentDefinitions = {
    ...definitions,
    'refraction-sanctum': {
        files: [...c.files, 'level-loader.mjs', ...levels],
        deps: {
            ...c.deps,
            'game.mjs': [...c.deps['game.mjs'], 'level-loader.mjs'],
            'level-loader.mjs': [modulePath, ...levels],
        },
    },
    'rune-expedition': {
        files: runeFiles,
        deps: {
            'index.html': ['game.mjs'],
            'game.mjs': [
                modulePath,
                ...runeFiles.filter(
                    (x) =>
                        x !== 'index.html' &&
                        x !== 'game.mjs' &&
                        x !== 'rules/board-state.js' &&
                        x !== 'rules/card-battle.js',
                ),
            ],
            'locale.mjs': [modulePath],
            'portraits.mjs': [modulePath],
            'menu-actions.mjs': [modulePath],
            'rules/card-battle.js': ['rules/board-state.js'],
            'rules/rune-expedition-content.js': ['rules/board-state.js', 'rules/card-battle.js'],
            'rules/rune-expedition-run.js': ['rules/board-state.js', 'rules/rune-expedition-content.js'],
        },
    },
};
const r3C = currentDefinitions['refraction-sanctum'];
const qualityDefinitions = {
    'refraction-sanctum': {
        files: [...r3C.files, 'board-finish.mjs'],
        deps: { ...r3C.deps, 'game.mjs': [...r3C.deps['game.mjs'], 'board-finish.mjs'] },
    },
};
const revisionFor = (name) => (name === 'star-tide-defense' ? 2 : name === 'refraction-sanctum' ? 5 : 3);
const definitionFor = (name, rev) =>
    rev === 1
        ? originalDefinitions[name]
        : rev === 2
          ? definitions[name]
          : rev === 3
            ? currentDefinitions[name]
            : rev === 4 || rev === 5
              ? qualityDefinitions[name]
              : undefined;
const groupFor = (p) =>
    p === modulePath
        ? 'engine'
        : p.startsWith('assets/audio/')
          ? 'audio'
          : p.startsWith('assets/levels/')
            ? 'levels'
            : 'code';
const MAX = 128 * 1024 * 1024,
    write = (p, b) => {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, b, { flag: 'wx' });
    };
const readRegular = (root, id) => {
    if (!validateAssetId(id)) throw Error('unsafe path ' + id);
    const base = fs.realpathSync(root);
    let cur = base;
    const parts = id.split('/');
    for (let i = 0; i < parts.length; i++) {
        cur = path.join(cur, parts[i]);
        const st = fs.lstatSync(cur);
        if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() : !st.isDirectory()))
            throw Error('not regular ' + id);
    }
    return fs.readFileSync(cur);
};
const sorted = (a) => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
const logicalId = (p) =>
    p === modulePath
        ? 'sdk-engine'
        : p.startsWith('assets/audio/')
          ? 'audio-' + path.basename(p, '.wav')
          : p.startsWith('assets/levels/')
            ? 'level-' + path.basename(p, '.json')
            : p.replace(/[/.]/g, '-');
function restrictions(root, out) {
    if (!root || !out || fs.existsSync(out)) throw Error('output must be new');
    fs.mkdirSync(out);
}
function releaseIdentity(profile) {
    if (!profile) return { sdkHash, noticeLock };
    const bundle = profile.files.find((f) => f.path === 'build/npm/cocosair.module.js');
    const paths = [
        'LICENSE',
        'docs/THIRD_PARTY_LICENSES.md',
        'docs/license-decisions.json',
        ...sorted(profile.files.map((f) => f.path).filter((p) => p.startsWith('licenses/'))),
    ];
    const notices = paths.map((p) => {
        const f = profile.files.find((x) => x.path === p);
        if (!f) throw Error('Missing release notice ' + p);
        return { path: 'sdk-licenses/' + p, bytes: f.bytes, sha256: f.sha256 };
    });
    return { sdkHash: bundle.sha256, noticeLock: { notices } };
}
export function prepareGameContent(name, source, out, profile) {
    const { sdkHash, noticeLock } = releaseIdentity(profile);
    const rev = revisionFor(name),
        def = definitionFor(name, rev);
    if (!def) throw Error('unsupported game');
    source = fs.realpathSync(source);
    out = path.resolve(out);
    restrictions(source, out);
    try {
        const paths = sorted([...def.files, modulePath, ...audio.map((x) => 'assets/audio/' + x + '.wav')]),
            assets = [],
            transforms = [],
            packs = [],
            packBytes = new Map();
        const deps = { ...def.deps, 'sound.mjs': [modulePath, ...audio.map((x) => 'assets/audio/' + x + '.wav')] };
        for (const p of paths) {
            let bytes = readRegular(source, p);
            if (p === modulePath && digest(bytes) !== sdkHash) throw Error('SDK not pinned');
            if (p.startsWith('rules/')) {
                const text = bytes.toString('utf8'),
                    after = Buffer.from(
                        text.replace(/(from ['"]\.\/[A-Za-z0-9_-]+)(['"])/g, (_, $1, $2) => $1 + '.js' + $2),
                    );
                if (!bytes.equals(after)) {
                    transforms.push({
                        path: p,
                        before: digest(bytes),
                        after: digest(after),
                        reason: 'explicit ESM extension; manifest-only server',
                    });
                    bytes = after;
                }
            }
            const pack = groupFor(p);
            const old = packBytes.get(pack) || { parts: [], length: 0 };
            const offset = old.length;
            old.parts.push(bytes);
            old.length += bytes.length;
            if (old.length > MAX) throw Error('pack too large');
            packBytes.set(pack, old);
            const license =
                p === modulePath
                    ? 'SDK notice bundle; redistribution review pending'
                    : 'Internal Dot-assisted original candidate; owner rights confirmation pending';
            assets.push({
                id: logicalId(p),
                path: p,
                pack,
                bytes: bytes.length,
                sha256: digest(bytes),
                dependencies: sorted((deps[p] || []).map(logicalId)),
                license,
                offset,
            });
        }
        for (const pack of sorted(packBytes.keys())) {
            const v = packBytes.get(pack),
                raw = Buffer.concat(v.parts),
                compressed = gzipSync(raw, { level: 9 });
            const file = 'packs/' + pack + '.airpack.gz';
            write(path.join(out, file), compressed);
            packs.push({
                name: pack,
                file,
                bytes: compressed.length,
                sha256: digest(compressed),
                uncompressedBytes: raw.length,
            });
        }
        // The SDK's notices are shipped as evidence only, not a legal clearance.
        const sdk = path.join(source, 'node_modules/cocosair'),
            noticePaths = [
                'LICENSE',
                'docs/THIRD_PARTY_LICENSES.md',
                'docs/license-decisions.json',
                ...sorted(fs.readdirSync(path.join(sdk, 'licenses'))).map((x) => 'licenses/' + x),
            ];
        const notices = noticePaths.map((id) => {
            const bytes = readRegular(sdk, id);
            const dest = 'sdk-licenses/' + id;
            write(path.join(out, dest), bytes);
            return { path: dest, bytes: bytes.length, sha256: digest(bytes) };
        });
        if (JSON.stringify(notices) !== JSON.stringify(noticeLock.notices)) throw Error('SDK notice lock mismatch');
        const packageManifest = {
            version: 1,
            contentRevision: rev,
            game: name,
            ...(profile && { sdkCommit: profile.candidateCommit, sdkArchiveSha256: profile.archive.sha256 }),
            sdkSha256: sdkHash,
            scope: 'internal offline Web payload, not rights clearance or Windows/Steam proof',
            assets,
            packs,
            transforms,
            notices,
        };
        write(path.join(out, 'package-manifest.json'), JSON.stringify(packageManifest, null, 2) + '\n');
        return packageManifest;
    } catch (e) {
        fs.rmSync(out, { recursive: true, force: true });
        throw e;
    }
}
function validate(manifest, profile) {
    const { sdkHash, noticeLock } = releaseIdentity(profile);
    if (
        profile &&
        (manifest?.sdkCommit !== profile.candidateCommit || manifest?.sdkArchiveSha256 !== profile.archive.sha256)
    )
        throw Error('Game package release identity mismatch');
    if (!profile && (manifest?.sdkCommit !== undefined || manifest?.sdkArchiveSha256 !== undefined))
        throw Error('Explicit approved release profile required');
    if (
        !manifest ||
        manifest.version !== 1 ||
        !currentDefinitions[manifest.game] ||
        manifest.sdkSha256 !== sdkHash ||
        !Array.isArray(manifest.assets) ||
        !Array.isArray(manifest.packs) ||
        !Array.isArray(manifest.notices)
    )
        throw Error('invalid package');
    const revision = manifest.contentRevision ?? 1;
    const def = definitionFor(manifest.game, revision);
    if (!def) throw Error('unsupported content revision');
    const expected = sorted([...def.files, modulePath, ...audio.map((x) => 'assets/audio/' + x + '.wav')]);
    const paths = sorted(manifest.assets.map((x) => x.path));
    if (JSON.stringify(paths) !== JSON.stringify(expected)) throw Error('unexpected/missing content path');
    const ids = new Set(),
        names = new Set(),
        packFile = new Set();
    for (const a of manifest.assets) {
        if (
            a.id !== logicalId(a.path) ||
            ids.has(a.id) ||
            !validateAssetId(a.path) ||
            !Number.isSafeInteger(a.bytes) ||
            a.bytes < 0 ||
            a.bytes > MAX ||
            !Number.isSafeInteger(a.offset) ||
            a.offset < 0 ||
            !/^[0-9a-f]{64}$/.test(a.sha256) ||
            !Array.isArray(a.dependencies) ||
            !a.license
        )
            throw Error('bad asset record');
        ids.add(a.id);
        const expectedPack = groupFor(a.path);
        if (a.pack !== expectedPack) throw Error('wrong pack');
    }
    const expectedDeps = { ...def.deps, 'sound.mjs': [modulePath, ...audio.map((x) => 'assets/audio/' + x + '.wav')] };
    for (const a of manifest.assets) {
        const expected = sorted((expectedDeps[a.path] || []).map(logicalId));
        if (JSON.stringify(a.dependencies) !== JSON.stringify(expected))
            throw Error('dependency contract mismatch ' + a.id);
    }
    if (JSON.stringify(manifest.notices) !== JSON.stringify(noticeLock.notices))
        throw Error('SDK notice lock mismatch');
    const by = new Map(manifest.assets.map((a) => [a.id, a]));
    const visiting = new Set(),
        done = new Set();
    function visit(id) {
        if (done.has(id)) return;
        if (visiting.has(id) || !by.has(id)) throw Error('invalid dependency graph');
        visiting.add(id);
        for (const d of by.get(id).dependencies) visit(d);
        visiting.delete(id);
        done.add(id);
    }
    for (const a of manifest.assets) visit(a.id);
    for (const p of manifest.packs) {
        if (
            !['engine', 'audio', 'code', 'levels'].includes(p.name) ||
            names.has(p.name) ||
            p.file !== 'packs/' + p.name + '.airpack.gz' ||
            packFile.has(p.file) ||
            !Number.isSafeInteger(p.bytes) ||
            p.bytes < 1 ||
            p.bytes > MAX ||
            !Number.isSafeInteger(p.uncompressedBytes) ||
            p.uncompressedBytes < 1 ||
            p.uncompressedBytes > MAX ||
            !/^[0-9a-f]{64}$/.test(p.sha256)
        )
            throw Error('invalid pack');
        names.add(p.name);
        packFile.add(p.file);
    }
    const expectedNames = new Set(manifest.assets.map((a) => a.pack));
    if (names.size !== expectedNames.size || [...expectedNames].some((n) => !names.has(n))) throw Error('missing pack');
    return manifest;
}
export function installGameContent(packageRoot, out, profile) {
    const { sdkHash } = releaseIdentity(profile);
    packageRoot = fs.realpathSync(packageRoot);
    out = path.resolve(out);
    const manifest = validate(JSON.parse(readRegular(packageRoot, 'package-manifest.json').toString('utf8')), profile);
    if (fs.existsSync(out)) throw Error('output must be new');
    const stage = fs.mkdtempSync(path.join(path.dirname(out), '.install-'));
    try {
        for (const p of manifest.packs) {
            const b = readRegular(packageRoot, p.file);
            if (b.length !== p.bytes || digest(b) !== p.sha256) throw Error('pack digest mismatch ' + p.name);
            const raw = gunzipSync(b, { maxOutputLength: p.uncompressedBytes });
            if (raw.length !== p.uncompressedBytes) throw Error('pack size mismatch');
            const records = manifest.assets.filter((a) => a.pack === p.name).sort((a, b) => a.offset - b.offset);
            let end = 0;
            for (const a of records) {
                if (a.offset !== end || a.offset + a.bytes > raw.length) throw Error('pack offset invalid ' + a.id);
                const bytes = raw.subarray(a.offset, a.offset + a.bytes);
                if (digest(bytes) !== a.sha256) throw Error('asset digest mismatch ' + a.id);
                write(path.join(stage, 'resources', a.path), bytes);
                end += a.bytes;
            }
            if (end !== raw.length) throw Error('unclaimed bytes');
        }
        const seen = new Set();
        for (const n of manifest.notices) {
            if (
                !validateAssetId(n.path) ||
                !n.path.startsWith('sdk-licenses/') ||
                seen.has(n.path.toLowerCase()) ||
                !Number.isSafeInteger(n.bytes) ||
                n.bytes < 0 ||
                n.bytes > MAX ||
                !/^[0-9a-f]{64}$/.test(n.sha256)
            )
                throw Error('invalid notice');
            seen.add(n.path.toLowerCase());
            const b = readRegular(packageRoot, n.path);
            if (b.length !== n.bytes || digest(b) !== n.sha256) throw Error('notice digest invalid');
            write(path.join(stage, n.path), b);
        }
        const records = manifest.assets.map((a) => ({ id: a.path, size: a.bytes, sha256: a.sha256 }));
        const mount = mountAssets(path.join(stage, 'resources'), records);
        const sdkRecord = manifest.assets.find((a) => a.path === modulePath);
        if (sdkRecord.sha256 !== sdkHash) throw Error('SDK digest mismatch');
        write(path.join(stage, 'manifest.json'), JSON.stringify(records, null, 2) + '\n');
        write(path.join(stage, 'package-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
        fs.renameSync(stage, out);
        return { game: manifest.game, assets: mount.count, bytes: mount.bytes };
    } catch (e) {
        fs.rmSync(stage, { recursive: true, force: true });
        throw e;
    }
}
export function delta(from, to, fromProfile, toProfile = fromProfile) {
    const a = validate(from, fromProfile),
        b = validate(to, toProfile);
    if (a.game !== b.game) throw Error('different titles');
    const old = new Map(a.packs.map((p) => [p.name, p.sha256]));
    const changed = b.packs.filter((p) => old.get(p.name) !== p.sha256);
    return {
        changedPacks: changed.map((x) => x.name),
        downloadBytes: changed.reduce((n, p) => n + p.bytes, 0),
        unchangedPacks: b.packs.filter((p) => old.get(p.name) === p.sha256).map((p) => p.name),
    };
}
