// Read-only structural and provenance check. Does not approve a release.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const allowedStates = new Set(['NOT_RUN', 'PARTIAL', 'BLOCKED']);
const baseUrl = new URL('../../../docs/commercial-game/', import.meta.url);
const text = value => typeof value === 'string' && value.trim().length > 0;

export function verifyBaseline(matrix, historicalBytes) {
    const historics = JSON.parse(historicalBytes);
    assert.equal(matrix.schema, 1);
    assert.match(matrix.baselineCommit, /^[a-f0-9]{40}$/);
    const historicalHash = createHash('sha1').update('blob ' + historicalBytes.length + '\0').update(historicalBytes).digest('hex');
    assert.equal(historicalHash, matrix.sources[matrix.historicalLedger].gitBlob, 'historical ledger identity');
    const history = new Map(historics.tasks.map(t => [t.id, t]));
    assert.equal(history.size, 32);
    assert.equal(matrix.tasks.length, history.size);
    assert.equal(new Set(matrix.tasks.map(t => t.id)).size, history.size, 'duplicate task');
    assert.equal(matrix.G0.id, 'G0');
    assert.equal(matrix.G0.status, 'PARTIAL');
    assert.equal(matrix.G0.testId, 'RC-G0');
    assert.ok(text(matrix.G0.owner) && matrix.G0.requires.length > 0);
    for (const [alias, {path, gitBlob}] of Object.entries(matrix.sources)) {
        assert.ok(text(alias) && text(path));
        assert.match(gitBlob, /^[a-f0-9]{40}$/);
    }
    const gates = new Set(matrix.gates.map(g => g.id));
    assert.equal(matrix.gates.length, 12);
    for (let i = 1; i <= 12; ++i) assert.ok(gates.has('RG' + String(i).padStart(2, '0')), 'missing gate ' + i);
    const testIds = new Set([matrix.G0.testId]);
    for (const entry of [...matrix.tasks, ...matrix.gates]) {
        assert.ok(allowedStates.has(entry.status), 'baseline is not release acceptance: ' + entry.id);
        assert.ok(text(entry.owner) && text(entry.required) && text(entry.testId));
        assert.ok(!testIds.has(entry.testId), 'duplicate test id ' + entry.testId);
        testIds.add(entry.testId);
        assert.deepEqual(entry.evidence, [], 'signed release evidence belongs in a separate ledger');
    }
    for (const task of matrix.tasks) {
        const old = history.get(task.id);
        assert.ok(old, 'unknown original task ' + task.id);
        assert.equal(task.priority, old.priority);
        assert.equal(task.historicalStatus, old.status, 'historical status mismatch: ' + task.id);
        assert.equal(task.historicalRef, 'task#/tasks/' + historics.tasks.indexOf(old));
        assert.ok(task.sources.length && task.sources.every(k => Object.hasOwn(matrix.sources, k)), 'unresolved source');
        assert.ok(task.gates.every(g => gates.has(g)), 'unknown gate');
        assert.ok(text(task.gap) && text(task.work));
        assert.ok(task.dependencies.every(k => Object.hasOwn(matrix.prerequisites, k)), 'unknown prerequisite');
        if (task.priority === 'P2') assert.equal(task.action, 'defer');
        else assert.ok(task.gates.length && task.action !== 'defer', 'required task deferred');
    }
    for (const p of Object.values(matrix.prerequisites)) {
        assert.ok(text(p.owner) && text(p.missing) && p.requiredFor.length);
        assert.ok(p.requiredFor.every(g => gates.has(g)), 'prerequisite references unknown gate');
    }
    assert.equal(matrix.candidateCommit, null);
    assert.equal(matrix.sdkTarballSha256, null);
    assert.equal(matrix.releaseManifestSha256, null);
    return { check: 'RC00-baseline-structure', tasks: history.size, requiredTasks: matrix.tasks.filter(t => t.priority !== 'P2').length, gates: gates.size, releaseDecision: 'NOT_SIGNED' };
}

export function readBaseline() {
    return [JSON.parse(readFileSync(new URL('rc/capability-gap.json', baseUrl))), readFileSync(new URL('task-status.json', baseUrl))];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    console.log(JSON.stringify(verifyBaseline(...readBaseline())));
}
