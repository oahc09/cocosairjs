// Synthetic timestamps exercise the real production timing functions and shipped rules. Not a real-time campaign.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readProfile } from '../cli/release-profile.mjs';
import { gameSbom } from './create-game-sbom.mjs';
const [baseline, candidate, manifest, pin, output] = process.argv.slice(2);
const release = readProfile(manifest, pin);
for (const p of [baseline, candidate]) gameSbom(p, release, pin);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'air-tide-timing-'));
try {
    fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}');
    for (const [name, root] of [
        ['old', baseline],
        ['new', candidate],
    ])
        fs.cpSync(path.join(root, 'resources/rules'), path.join(temp, name), { recursive: true });
    const old = await import(pathToFileURL(path.join(temp, 'old/star-tide-defense.js')).href),
        next = await import(pathToFileURL(path.join(temp, 'new/star-tide-defense.js')).href);
    const source = fs.readFileSync(path.join(baseline, 'resources/game.mjs'), 'utf8');
    assert(
        source.includes('elapsed=Math.min(raw,250)') &&
            source.includes('while(accum>=DT') &&
            source.includes('accum-=DT'),
    );
    const current = fs.readFileSync(path.join(candidate, 'resources/game.mjs'), 'utf8');
    assert(
        current.includes('fixedTickElapsed(now,lastTime,activeSince,foreground)') &&
            current.includes('fixedTickReady(accum,DT)'),
    );
    const step = 1000 / 30;
    function check(hz, mode) {
        let clock = 0,
            debt = 0,
            steps = 0;
        const model = new mode.StarTideDefense(123, 'navigator', 'lunar-basin');
        const count = hz * 6;
        for (let i = 1; i <= count; i++) {
            const now = (i * 6000) / count;
            debt += mode === old ? Math.min(now - clock, 250) : mode.fixedTickElapsed(now, clock, 0, true);
            clock = now;
            let loops = 0;
            while ((mode === old ? debt >= step : mode.fixedTickReady(debt, step)) && loops++ < 8) {
                model.step({ x: Math.sin(steps / 20), y: 0, dash: false });
                debt = mode === old ? debt - step : Math.max(0, debt - step);
                steps++;
            }
        }
        const state = model.snapshot();
        assert.equal(state.tick, steps);
        return { hz, steps, debt, hash: createHash('sha256').update(JSON.stringify(state)).digest('hex') };
    }
    const oldSchedules = [30, 60, 120, 144].map((hz) => check(hz, old)),
        currentSchedules = [30, 60, 120, 144].map((hz) => check(hz, next));
    assert(oldSchedules.every((x) => x.steps === 179));
    assert(currentSchedules.every((x) => x.steps === 180));
    assert.equal(new Set(currentSchedules.map((x) => x.hash)).size, 1);
    const resumedOld = Math.min(1200 - 1000, 250),
        resumedNew = next.fixedTickElapsed(1200, 1000, 1180, true);
    assert.equal(resumedOld, 200);
    assert.equal(resumedNew, 20);
    assert.equal(next.fixedTickElapsed(1200, 1000, 1180, false), 0);
    assert.equal(next.fixedTickElapsed(1200, 1000, 1201, true), 0);
    const capped = next.fixedTickElapsed(2200, 1200, 1180, true);
    assert.equal(capped, 250);
    fs.writeFileSync(
        output,
        JSON.stringify(
            {
                scope: 'Controlled timestamps, true installed Star Tide rules, real fixed-step code. Not a wall-clock playthrough.',
                sdk: release.candidateCommit,
                oldSchedules,
                currentSchedules,
                resume: {
                    oldMilliseconds: resumedOld,
                    newMilliseconds: resumedNew,
                    firstFrameOldTicks: Math.floor(resumedOld / step),
                    firstFrameNewTicks: Math.floor(resumedNew / step),
                },
                hiddenMilliseconds: 0,
                stalledFrameMilliseconds: capped,
            },
            null,
            2,
        ) + '\n',
        { flag: 'wx' },
    );
    console.log(
        JSON.stringify({
            old: oldSchedules.map((x) => x.steps),
            new: currentSchedules.map((x) => x.steps),
            resume: [resumedOld, resumedNew],
        }),
    );
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
