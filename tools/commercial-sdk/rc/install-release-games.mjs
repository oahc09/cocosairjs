import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readProfile, verifyFile, verifyInstallation } from '../cli/release-profile.mjs';

export const games = ['rune-expedition', 'star-tide-defense', 'refraction-sanctum'];
// Stage exact tracked game sources in a new directory; never modify the historical consumers/lockfiles.
export function installReleaseGames(root, [manifest, pin, archive, dest]) {
    if (![manifest, pin, archive, dest].every(Boolean))
        throw Error('Expected --release <manifest> <trusted-sha256> <archive> <new-directory>');
    const npm = process.env.npm_execpath;
    if (!npm || !path.isAbsolute(npm)) throw Error('Invoke with npm run commercial:install');
    const release = readProfile(manifest, pin),
        bytes = fs.readFileSync(archive);
    verifyFile(bytes, release.archive, 'input tarball');
    const out = path.resolve(dest);
    if (fs.existsSync(out)) throw Error('Output already exists');
    const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    const head = git(['rev-parse', 'HEAD']).trim();
    if (!games.every((game) => !git(['status', '--porcelain', '--', 'examples/' + game]).trim()))
        throw Error('Uncommitted game sources');
    const stage = fs.mkdtempSync(path.join(path.dirname(out), '.rc-games-'));
    try {
        fs.writeFileSync(path.join(stage, 'sdk.tgz'), bytes, { flag: 'wx' });
        for (const game of games) {
            const base = 'examples/' + game,
                project = path.join(stage, base);
            for (const p of git(['ls-files', '-z', '--', base]).split('\0').filter(Boolean)) {
                if (!p.startsWith(base + '/') || p === base + '/package-lock.json') continue;
                const to = path.join(stage, p);
                fs.mkdirSync(path.dirname(to), { recursive: true });
                const source = path.join(root, p);
                if (!fs.lstatSync(source).isFile()) throw Error('Non-regular game input ' + p);
                fs.copyFileSync(source, to, fs.constants.COPYFILE_EXCL);
            }
            const pkg = path.join(project, 'package.json'),
                meta = JSON.parse(fs.readFileSync(pkg));
            if (Object.keys(meta.dependencies ?? {}).join() !== 'cocosair')
                throw Error('Unexpected game dependency contract ' + game);
            meta.dependencies.cocosair = 'file:../../sdk.tgz';
            fs.writeFileSync(pkg, JSON.stringify(meta, null, 2) + '\n');
            execFileSync(
                process.execPath,
                [
                    npm,
                    'install',
                    '--offline',
                    '--ignore-scripts',
                    '--no-audit',
                    '--no-fund',
                    '--cache',
                    path.join(stage, '.cache'),
                ],
                { cwd: project, stdio: 'pipe' },
            );
            verifyInstallation(path.join(project, 'node_modules/cocosair'), release);
        }
        fs.rmSync(path.join(stage, '.cache'), { recursive: true, force: true });
        const receipt = {
            scope: 'offline SDK installations only; not gameplay or Windows/Steam acceptance',
            source: head,
            sdkCommit: release.candidateCommit,
            manifestSha256: pin,
            archiveSha256: release.archive.sha256,
            games,
        };
        fs.writeFileSync(path.join(stage, 'game-install-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
        if (fs.existsSync(out)) throw Error('Output already exists');
        fs.renameSync(stage, out);
        return receipt;
    } finally {
        fs.rmSync(stage, { recursive: true, force: true });
    }
}
