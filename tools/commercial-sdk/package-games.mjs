// Offline, internal-only content preparation. A successful directory contains three
// complete packages, independently mounted installs, and a receipt. No network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareGameContent, installGameContent } from './game-content/portable-pack.mjs';
import { readProfile } from './cli/release-profile.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = process.argv[2];
if (!arg) throw Error('Usage: npm run commercial:pack -- <new output directory>');
const extra = process.argv.slice(3);
let release,
    sourceRoot = root;
if (extra.length) {
    if (extra.length !== 4 || extra[0] !== '--release')
        throw Error('Expected --release <manifest> <trusted-sha256> <installed-game-directory>');
    release = readProfile(extra[1], extra[2]);
    sourceRoot = path.resolve(extra[3]);
    const installation = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'game-install-receipt.json')));
    if (
        installation.manifestSha256 !== extra[2] ||
        installation.sdkCommit !== release.candidateCommit ||
        installation.archiveSha256 !== release.archive.sha256
    )
        throw Error('Game installation receipt does not match release');
}
const out = path.resolve(arg);
if (fs.existsSync(out)) throw Error('Output must not already exist');
const parent = fs.realpathSync(path.dirname(out)),
    stage = fs.mkdtempSync(path.join(parent, '.commercial-pack-'));
const records = [];
try {
    for (const name of ['rune-expedition', 'star-tide-defense', 'refraction-sanctum']) {
        const packageDir = path.join(stage, name);
        const m = prepareGameContent(name, path.join(sourceRoot, 'examples', name), packageDir, release);
        const installed = installGameContent(packageDir, path.join(stage, name + '-installed'), release);
        records.push({
            name,
            revision: m.contentRevision,
            assets: m.assets.length,
            installed,
            packs: m.packs.map(({ name, sha256, bytes }) => ({ name, sha256, bytes })),
        });
    }
    fs.writeFileSync(
        path.join(stage, 'receipt.json'),
        JSON.stringify(
            {
                scope: 'internal offline CocosAirJS content candidate only; not Windows/Steam or rights clearance',
                games: records,
            },
            null,
            2,
        ),
    );
    fs.renameSync(stage, out);
    console.log('COMMERCIAL CONTENT PREPARED', records.map((r) => r.name + ':' + r.assets).join(' '));
} catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
}
