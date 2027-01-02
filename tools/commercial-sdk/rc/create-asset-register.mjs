// Actual package/source attribution inventory. Existing claims are preserved verbatim, not approved.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readProfile } from '../cli/release-profile.mjs';
import { gameSbom } from './create-game-sbom.mjs';
import { execFileSync } from 'node:child_process';
const [repo, pack, manifest, pin, output] = process.argv.slice(2);
const release = readProfile(manifest, pin),
    root = path.resolve(repo);
const ref = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const sha = (b) => createHash('sha256').update(b).digest('hex');
const url = (p) => 'https://github.com/oahc09/cocosairjs/blob/' + ref + '/' + p;
const rows = [],
    generated = [];
for (const game of ['rune-expedition', 'star-tide-defense', 'refraction-sanctum']) {
    const base = path.join(pack, game + '-installed');
    gameSbom(base, release, pin);
    const info = JSON.parse(fs.readFileSync(path.join(base, 'package-manifest.json')));
    const generator = 'examples/' + game + '/generate-audio.py';
    generated.push({
        game,
        source: url(generator),
        sha256: sha(fs.readFileSync(path.join(root, generator))),
        scope: 'Repository generator declares original synthesis; not run here or independent creator/right confirmation.',
    });
    for (const asset of info.assets) {
        if (asset.pack === 'engine') {
            rows.push({
                game,
                id: asset.id,
                path: asset.path,
                bytes: asset.bytes,
                sha256: asset.sha256,
                origin: 'Reviewed SDK manifest ' + pin,
                declaredLicense: asset.license,
                rights: 'PENDING',
            });
            continue;
        }
        const source = 'examples/' + game + '/' + asset.path;
        const file = path.join(root, source);
        const bytes = fs.readFileSync(file);
        const sourceSha256 = sha(bytes),
            isIdentical = sourceSha256 === asset.sha256;
        if ((asset.pack === 'audio' || asset.pack === 'levels') && !isIdentical)
            throw Error('Authored asset source byte drift ' + source);
        rows.push({
            game,
            id: asset.id,
            path: asset.path,
            bytes: asset.bytes,
            sha256: asset.sha256,
            source: url(source),
            sourceSha256,
            identicalSourceBytes: isIdentical,
            declaredLicense: asset.license,
            category: asset.pack,
            creator: 'UNVERIFIED',
            rights: 'PENDING',
            ...(asset.pack === 'audio' ? { generatorSource: url(generator), generationReproduced: false } : {}),
        });
    }
}
const same = {};
for (const row of rows.filter((r) => r.category === 'audio')) (same[row.sha256] ??= []).push(row.game + '/' + row.id);
const report = {
    sourceCommit: ref,
    sdkManifestPin: pin,
    scope: 'Actual installed manifests/readbacks, source hash and existing unapproved claims only. No author, generated-content, music or redistribution right attestation.',
    rows,
    generators: generated,
    sharedAudioHashes: same,
    ownerApproval: false,
};
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(
    JSON.stringify({
        entries: rows.length,
        audio: rows.filter((r) => r.category === 'audio').length,
        uniqueAudioHashes: Object.keys(same).length,
        rights: report.ownerApproval,
    }),
);
