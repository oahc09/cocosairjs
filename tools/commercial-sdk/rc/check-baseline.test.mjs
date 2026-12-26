import assert from 'node:assert/strict';
import test from 'node:test';
import { readBaseline, verifyBaseline } from './check-baseline.mjs';

const [baseline, history] = readBaseline();
test('32 original tasks, G0 and twelve gates; structure is not release acceptance', () => {
    assert.deepEqual(verifyBaseline(baseline, history), {
        check: 'RC00-baseline-structure', tasks: 32, requiredTasks: 30, gates: 12, releaseDecision: 'NOT_SIGNED',
    });
});

for (const [label, mutate] of [
    ['duplicate task', m => { m.tasks[1].id = m.tasks[0].id; }],
    ['missing gate', m => { m.gates.pop(); }],
    ['unknown gate', m => { m.tasks[0].gates.push('RG99'); }],
    ['unassigned required task', m => { m.tasks[0].owner = ''; }],
    ['unknown source', m => { m.tasks[0].sources.push('missing'); }],
    ['changing historical status', m => { m.tasks[0].historicalStatus = 'PASS'; }],
    ['unrun acceptance relabelled as pass', m => { m.gates[0].status = 'PASS'; }],
    ['deferred required task', m => { m.tasks[0].action = 'defer'; }],
    ['duplicate test identifier', m => { m.tasks[0].testId = m.tasks[1].testId; }],
    ['missing prerequisite link', m => { m.tasks[0].dependencies.push('missing'); }],
    ['premature final tarball identity', m => { m.sdkTarballSha256 = 'f'.repeat(64); }],
]) {
    test(label, () => {
        const m = structuredClone(baseline);
        mutate(m);
        assert.throws(() => verifyBaseline(m, history));
    });
}

test('changed historical bytes rejected even when JSON semantics match', () => {
    assert.throws(() => verifyBaseline(baseline, Buffer.concat([history, Buffer.from('\n')])), /historical ledger identity/);
});
