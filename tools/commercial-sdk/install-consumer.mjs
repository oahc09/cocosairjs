import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const expected = 'd49d3ac22a927cdf92ce6b92913b188a372fb9be5e60a37c058bd705273cc072';
const runtime = '753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18';
const digest = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
if (process.argv[2] === '--release') {
    if (process.argv.length !== 7)
        throw Error('Expected --release <manifest> <trusted-sha256> <archive> <new-directory>');
    const { installReleaseGames } = await import('./rc/install-release-games.mjs');
    console.log(JSON.stringify(installReleaseGames(root, process.argv.slice(3))));
    process.exit(0);
}
const source = process.argv[2];
if (!source) throw Error('Usage: npm run commercial:install -- <R12 verified consumer tarball>');
if (digest(source) !== expected) throw Error('R12 archive digest mismatch; no installation attempted');
const depot = path.join(root, '.commercial-sdk'),
    target = path.join(depot, 'CocosAirJS-SDK-R12-1.0.0-Consumer.tgz');
fs.mkdirSync(depot, { recursive: true });
if (fs.existsSync(target)) {
    if (digest(target) !== expected)
        throw Error('Existing internal SDK archive differs; move it aside intentionally before installing');
} else fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
const npmCli = process.env.npm_execpath; // set by npm run on macOS/Linux/Windows
if (!npmCli || !fs.existsSync(npmCli)) throw Error('Invoke through npm run commercial:install; npm CLI path required');
for (const name of ['rune-expedition', 'star-tide-defense', 'refraction-sanctum']) {
    const cwd = path.join(root, 'examples', name);
    const run = spawnSync(
        process.execPath,
        [
            npmCli,
            'ci',
            '--offline',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            '--cache',
            '../../.commercial-sdk/npm-cache',
        ],
        { cwd, stdio: 'inherit' },
    );
    if (run.error || run.status !== 0)
        throw Error(name + ' clean offline install failed: ' + (run.error || run.status));
    const bundle = path.join(cwd, 'node_modules/cocosair/build/npm/cocosair.module.js');
    if (digest(bundle) !== runtime) throw Error(name + ' installed bundle digest mismatch');
    console.log('VERIFIED', name, runtime);
}
