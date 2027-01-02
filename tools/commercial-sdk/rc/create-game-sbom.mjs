// Actual installed offline game bytes only. No Steam service, rights decision or network access.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readProfile } from '../cli/release-profile.mjs';
const sha = (kind, data) => createHash(kind).update(data).digest('hex');
import { fileSpdx } from './file-spdx.mjs';
export function gameSbom(root, release, reviewedPin) {
    const bytes = new Map(),
        claims = new Map();
    function visit(dir, prefix = '') {
        for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
            const id = prefix + d.name,
                p = path.join(dir, d.name);
            if (d.isDirectory()) visit(p, id + '/');
            else if (d.isFile()) bytes.set(id, fs.readFileSync(p));
            else throw Error('Non-regular package member ' + id);
        }
    }
    visit(root);
    const data = (id) => JSON.parse(bytes.get(id).toString());
    const installed = data('manifest.json'),
        game = data('package-manifest.json');
    if (
        !['rune-expedition', 'star-tide-defense', 'refraction-sanctum'].includes(game.game) ||
        game.sdkCommit !== release.candidateCommit ||
        game.sdkArchiveSha256 !== release.archive.sha256 ||
        game.sdkSha256 !== release.files.find((x) => x.path === 'build/npm/cocosair.module.js')?.sha256
    )
        throw Error('Game/SDK provenance mismatch');
    const engine = game.assets.filter((a) => a.id === 'sdk-engine');
    if (engine.length !== 1 || engine[0].sha256 !== game.sdkSha256)
        throw Error('Game engine asset does not match reviewed SDK');
    const add = (p, n, h, statement) => {
        const b = bytes.get(p);
        if (!b || b.length !== n || sha('sha256', b) !== h || claims.has(p)) throw Error('Inventory mismatch: ' + p);
        claims.set(p, statement);
    };
    for (const rec of installed) {
        const asset = game.assets.find((a) => a.path === rec.id);
        if (!asset || asset.sha256 !== rec.sha256 || asset.bytes !== rec.size)
            throw Error('Game asset mismatch: ' + rec.id);
        add('resources/' + rec.id, rec.size, rec.sha256, asset.license);
    }
    if (installed.length !== game.assets.length) throw Error('Game asset inventory incomplete');
    for (const n of game.notices) {
        const original =
            n.path.startsWith('sdk-licenses/') &&
            release.files.find((f) => f.path === n.path.slice('sdk-licenses/'.length));
        if (!original || original.bytes !== n.bytes || original.sha256 !== n.sha256)
            throw Error('Shipped notice not bound to reviewed SDK: ' + n.path);
        add(n.path, n.bytes, n.sha256, 'Shipped notice; presence does not grant redistribution.');
    }
    claims.set('manifest.json', 'Generated install index.');
    claims.set('package-manifest.json', 'Generated package index.');
    if (claims.size !== bytes.size) throw Error('Unlisted files present in installed game');
    return fileSpdx({
        name: game.game,
        versionInfo: 'content-' + game.contentRevision + '-' + release.candidateCommit,
        reviewedPin,
        bytes,
        claims,
    });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [dir, manifest, pin, out] = process.argv.slice(2);
    if (process.argv.length !== 6)
        throw Error(
            'Usage: create-game-sbom.mjs <installed-game> <sdk-release.json> <reviewed-sha256> <new.spdx.json>',
        );
    const data = gameSbom(dir, readProfile(manifest, pin), pin);
    fs.writeFileSync(out, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ game: data.packages[0].name, files: data.files.length, rights: 'NOT_SIGNED' }));
}
