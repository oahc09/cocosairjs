// CPU rules from actual installed game payloads; not a native or human playthrough.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readProfile } from '../cli/release-profile.mjs';
import { gameSbom } from './create-game-sbom.mjs';
const require = createRequire(import.meta.url);
const { policy } = require('../../../examples/rune-expedition/policy.cjs');
const [directory, manifest, pin, out] = process.argv.slice(2);
if (process.argv.length !== 6 || fs.existsSync(out))
    throw Error('Expected <pack-root> <sdk-release.json> <reviewed-sha256> <new-report.json>');
const release = readProfile(manifest, pin);
const root = path.resolve(directory);
function payload(game) {
    const base = path.join(root, game + '-installed');
    gameSbom(base, release, pin);
    return path.join(base, 'resources');
}
// Browser ESM payloads do not carry a Node package scope. Copy their verified bytes
// verbatim into a throwaway ESM scope: do not change imports or modify the game.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-product-rules-'));
try {
    fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}');
    function moduleURL(game) {
        const r = payload(game),
            rules = path.join(temp, game);
        fs.cpSync(path.join(r, 'rules'), rules, { recursive: true });
        return (file) => pathToFileURL(path.join(rules, file)).href;
    }
    const url = moduleURL('rune-expedition');
    const { createRuneCampaign } = await import(url('rune-expedition-run.js'));
    const { getRuneContent } = await import(url('rune-expedition-content.js'));
    const data = getRuneContent();
    const digest = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
    const cases = [];
    for (const role of ['assault', 'warden', 'alchemist'])
        for (let seed = 1001; seed <= 1034; seed++) {
            const game = createRuneCampaign(seed, role);
            let steps = 0;
            while (!['victory', 'defeat'].includes(game.snapshot().phase)) {
                game.dispatch(policy(game, role));
                assert.ok(++steps < 1000);
                const s = game.snapshot();
                assert.ok(s.hero.hp >= 0 && s.hero.hp <= s.hero.maxHp);
            }
            const save = game.save();
            const replay = createRuneCampaign(seed, role, save);
            assert.deepEqual(replay.save(), save);
            assert.deepEqual(replay.snapshot(), game.snapshot());
            cases.push({ role, seed, phase: game.snapshot().phase, steps, replay: digest(save) });
        }
    const g = 'refraction-sanctum',
        cPath = path.join(root, g + '-installed', 'resources', 'assets', 'levels');
    const { REFRACTION_LEVELS, RefractionPuzzle, findPuzzleSolution } = await import(
        moduleURL(g)('refraction-sanctum.js')
    );
    const levels = [];
    for (const filename of fs.readdirSync(cPath).sort()) {
        const level = JSON.parse(fs.readFileSync(path.join(cPath, filename)));
        assert.deepEqual(
            level,
            REFRACTION_LEVELS.find((l) => l.id === level.id),
        );
        const game = new RefractionPuzzle(level),
            initial = game.snapshot();
        assert.equal(initial.solved, false);
        for (const cmd of level.solution) game.dispatch(cmd);
        assert.equal(game.snapshot().solved, true);
        assert.deepEqual(RefractionPuzzle.restore(level, game.save()).snapshot(), game.snapshot());
        game.reset();
        assert.deepEqual(game.snapshot(), initial);
        const proof = findPuzzleSolution(level);
        assert.ok(proof.solution?.length && !proof.limited);
        for (const cmd of proof.solution) game.dispatch(cmd);
        assert.equal(game.snapshot().solved, true);
        levels.push({
            id: level.id,
            authored: level.solution.length,
            shortest: proof.solution.length,
            visited: proof.visited,
        });
    }
    assert.equal(levels.length, 18);
    const tideURL = moduleURL('star-tide-defense');
    const { StarTideDefense } = await import(tideURL('star-tide-defense.js'));
    const { TIDE_ROLES, TIDE_MAPS } = await import(tideURL('star-tide-content.js'));
    assert.equal(TIDE_ROLES.length, 3);
    assert.equal(TIDE_MAPS.length, 2);
    const waves = [];
    function advance(world, i) {
        const state = world.snapshot();
        if (state.phase === 'upgrade') world.choose(0);
        else if (state.phase === 'playing')
            world.step({ x: Math.cos(i / 100), y: Math.sin(i / 100), dash: i % 181 === 0 });
        else return false;
        return true;
    }
    for (const role of TIDE_ROLES)
        for (const map of TIDE_MAPS) {
            const world = new StarTideDefense(123, role.id, map.id);
            for (let i = 0; i < 1500; i++) if (!advance(world, i)) break;
            const packed = JSON.parse(JSON.stringify(world.save())),
                restored = StarTideDefense.restore(packed);
            assert.deepEqual(restored.snapshot(), world.snapshot());
            assert.throws(() => StarTideDefense.restore({ ...packed, version: 2 }));
            for (let i = 1500; i < 2100; i++) {
                const a = advance(world, i),
                    b = advance(restored, i);
                assert.equal(a, b);
                if (!a) break;
            }
            const state = world.snapshot();
            assert.deepEqual(restored.snapshot(), state);
            assert.ok(state.tick > 0 && state.kills > 0);
            waves.push({
                role: role.id,
                map: map.id,
                tick: state.tick,
                kills: state.kills,
                phase: state.phase,
                replay: digest(world.save()),
            });
        }
    const result = {
        scope: 'Offline installed Rune, Refraction and Star Tide game rules only. Not human play, GPU, balance or completion-time acceptance.',
        levels,
        waves,
        sdkCommit: release.candidateCommit,
        releaseManifestSha256: pin,
        content: { cards: data.cards.length, enemies: data.enemies.length, events: data.events.length },
        cases,
    };
    fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(
        JSON.stringify({
            levels: levels.length,
            waves: waves.length,
            cases: cases.length,
            victory: cases.filter((c) => c.phase === 'victory').length,
            defeat: cases.filter((c) => c.phase === 'defeat').length,
            steps: cases.reduce((n, c) => n + c.steps, 0),
            content: result.content,
        }),
    );
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
