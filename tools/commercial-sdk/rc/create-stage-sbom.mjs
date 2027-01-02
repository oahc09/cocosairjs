import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readProfile } from '../cli/release-profile.mjs';
import { verifyStage, steamPreparation } from '../cli/desktop-stage.mjs';
import { fileSpdx } from './file-spdx.mjs';

// Two SBOMs: never confuse a set of SteamPipe templates with a Steam build.
const [stage, prep, expectedStage, manifest, pin, out] = process.argv.slice(2);
if (process.argv.length !== 8)
    throw Error(
        'Usage: create-stage-sbom.mjs <staged-win> <offline-steam-templates> <reviewed-stage-receipt-sha256> <sdk-release.json> <reviewed-manifest-sha256> <new-directory>',
    );
const release = readProfile(manifest, pin),
    r = verifyStage(stage, expectedStage, release, pin);
const check = steamPreparation(stage, expectedStage, prep, release, pin, false);
if (check.eligibleForUpload !== false || check.steamApiCalls !== 0) throw Error('Unexpected Steam scope');
const rows = [...r.files, { id: 'stage-receipt.json', sha256: expectedStage }];
function emit(dir, name, rows) {
    const bytes = new Map(),
        claims = new Map();
    for (const row of rows) {
        const f = path.join(dir, row.id);
        if (!fs.lstatSync(f).isFile()) throw Error('Not a regular staged file: ' + row.id);
        const buf = fs.readFileSync(f);
        if (row.sha256 && createHash('sha256').update(buf).digest('hex') !== row.sha256)
            throw Error('Bound file changed: ' + row.id);
        bytes.set(row.id, buf);
        claims.set(
            row.id,
            'Offline inventory only. Redistribution rights and platform acceptance are not granted by this record.',
        );
    }
    return fileSpdx({
        name: r.game + '-' + name,
        versionInfo: release.candidateCommit,
        reviewedPin: pin,
        bytes,
        claims,
    });
}
const win = emit(stage, 'windows', rows),
    temporary = emit(
        prep,
        'steam-offline',
        fs
            .readdirSync(prep)
            .sort()
            .map((id) => ({ id })),
    );
fs.mkdirSync(out);
for (const [name, data] of [
    ['windows', win],
    ['steam-offline', temporary],
])
    fs.writeFileSync(path.join(out, name + '.spdx.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
console.log(
    JSON.stringify({
        game: r.game,
        windows: win.files.length,
        steamTemplates: temporary.files.length,
        eligibleForUpload: false,
        windowsExecuted: false,
        rights: 'NOT_SIGNED',
    }),
);
