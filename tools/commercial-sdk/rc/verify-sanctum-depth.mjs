// Exact packaged puzzle bytes, BFS lower bound on moves, NOT a time prediction for a human.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProfile } from '../cli/release-profile.mjs';
import { gameSbom } from './create-game-sbom.mjs';
const [root, manifest, pin, output] = process.argv.slice(2);
const release = readProfile(manifest, pin);
gameSbom(root, release, pin);
const dir = path.join(root, 'resources'),
    binary = fs.readFileSync(path.join(dir, 'rules/refraction-sanctum.js'));
const { REFRACTION_LEVELS, RefractionPuzzle, findPuzzleSolution } = await import(
    'data:text/javascript;base64,' + binary.toString('base64')
);
const rows = [];
for (const l of REFRACTION_LEVELS) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'assets/levels', l.id + '.json')));
    assert.deepEqual(data, l);
    const b = findPuzzleSolution(data, data.pieces, 100000);
    assert(b.solution && !b.limited);
    const p = new RefractionPuzzle(data);
    for (const c of b.solution) p.dispatch(c);
    assert(p.snapshot().solved);
    rows.push({
        id: data.id,
        theme: data.theme,
        minimumMoves: b.solution.length,
        authoredMoves: data.solution.length,
        visitedStates: b.visited,
        pieces: data.pieces.filter((p) => p.kind !== 'gate').length,
    });
}
assert.equal(rows.length, 18);
const report = {
    scope: 'Verified installed puzzle data with actual BFS and re-executed optimal paths. No inferred human time.',
    sdk: release.candidateCommit,
    sourceSHA256: createHash('sha256').update(binary).digest('hex'),
    levels: rows,
    count: rows.length,
    minimumTotalMoves: rows.reduce((n, r) => n + r.minimumMoves, 0),
    levelsAtMostTwoMoves: rows.filter((r) => r.minimumMoves <= 2).length,
    maximumMinimumMoves: Math.max(...rows.map((r) => r.minimumMoves)),
};
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(
    JSON.stringify({
        minimumTotalMoves: report.minimumTotalMoves,
        levelsAtMostTwoMoves: report.levelsAtMostTwoMoves,
        maximumMinimumMoves: report.maximumMinimumMoves,
    }),
);
