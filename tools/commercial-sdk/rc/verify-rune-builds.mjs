// Deterministic CPU witness of distinct builds and actual campaign reload; not human gameplay or a physical target.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { readProfile } from '../cli/release-profile.mjs';
import { gameSbom } from './create-game-sbom.mjs';
import { createSaveSlots } from '../game-host/save-slot.mjs';
const [game, manifest, pin, output] = process.argv.slice(2);
const release = readProfile(manifest, pin);
gameSbom(game, release, pin);
const require = createRequire(import.meta.url);
const { policy } = require('../../../examples/rune-expedition/policy.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'air-rune-builds-'));
const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
try {
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
    fs.cpSync(path.join(game, 'resources/rules'), path.join(tmp, 'rules'), { recursive: true });
    const { createRuneCampaign } = await import(pathToFileURL(path.join(tmp, 'rules/rune-expedition-run.js')).href);
    const root = path.join(tmp, 'saves');
    fs.mkdirSync(root);
    const options = {
        version: 1,
        validate: (payload) => {
            try {
                createRuneCampaign(payload.seed, payload.archetype, payload);
                return true;
            } catch {
                return false;
            }
        },
    };
    const make = () => createSaveSlots(root, options);
    const results = [];
    const checkpoints = new Map();
    for (const role of ['assault', 'warden', 'alchemist']) {
        const seed = 1002;
        let run = createRuneCampaign(seed, role),
            steps = 0,
            restored = false;
        const commands = {},
            phases = {},
            choices = [];
        const startDeck = run.snapshot().hero.deck;
        while (!['victory', 'defeat'].includes(run.snapshot().phase)) {
            const phase = run.snapshot().phase,
                c = policy(run, role);
            phases[phase] = (phases[phase] || 0) + 1;
            commands[c.kind] = (commands[c.kind] || 0) + 1;
            if (['buy', 'reward', 'event', 'rest'].includes(c.kind)) choices.push(c);
            run.dispatch(c);
            assert(++steps < 1000);
            if (steps === 60) {
                const save = run.save();
                // Single-writer, real filesystem slot; reopen a new adapter and reconstruct a new campaign.
                make().save(role, save);
                checkpoints.set(role, digest(save));
                const loaded = make().load(role);
                assert.deepEqual(loaded.payload, save);
                run = createRuneCampaign(seed, role, loaded.payload);
                assert.deepEqual(run.save(), save);
                restored = true;
            }
        }
        const final = run.snapshot();
        assert.equal(final.phase, 'victory');
        assert(restored);
        assert(phases.route && phases.battle && phases.reward);
        const finalDeck = final.hero.deck;
        results.push({
            role,
            seed,
            steps,
            restored,
            checkpointSha256: checkpoints.get(role),
            commands,
            phases,
            choices,
            startDeck,
            finalDeck,
            deckSha256: digest([...finalDeck].sort()),
            saveSha256: digest(run.save()),
        });
    }
    assert.equal(new Set(results.map((r) => r.deckSha256)).size, 3);
    for (const [role, expected] of checkpoints) assert.equal(digest(make().load(role).payload), expected);
    fs.writeFileSync(
        output,
        JSON.stringify(
            {
                scope: 'Actual shipped rules and role-specific campaign policy; real POSIX save-slot reopen at action 60. No human/browser/Windows acceptance.',
                sdk: release.candidateCommit,
                pin,
                threeSlotsReadBackUnchanged: true,
                results,
            },
            null,
            2,
        ) + '\n',
        { flag: 'wx' },
    );
    console.log(
        JSON.stringify(results.map((r) => ({ role: r.role, steps: r.steps, phases: r.phases, deck: r.deckSha256 }))),
    );
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
