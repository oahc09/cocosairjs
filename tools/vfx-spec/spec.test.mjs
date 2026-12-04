import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validateAirVfxSpec, renderFields } from './index.mjs';
import { attachAirVfxSpec, checkAirVfxEffects } from './air-adapter.mjs';

const local = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const load = (name) => JSON.parse(readFileSync(local('./examples/' + name + '.json'), 'utf8'));
const check = (spec, path, message) => {
    const r = validateAirVfxSpec(spec);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert(
        r.issues.some((e) => e.path === path && e.message.includes(message)),
        JSON.stringify(r.issues),
    );
};

test('both JSON specs pass and field handbook is exactly generated', () => {
    assert.deepEqual(validateAirVfxSpec(load('halo')), {
        ok: true,
        totals: { layers: 1, tracks: 2, particles: 0, trailParticles: 0 },
        effects: [],
    });
    assert.equal(validateAirVfxSpec(load('splash-tail')).totals.trailParticles, 24);
    assert.equal(
        renderFields(),
        readFileSync(local('../../skills/cocosair-rendering/references/air-vfx-spec-fields.md'), 'utf8'),
    );
});
test('personal budgets and global range cannot be bypassed', () => {
    const spec = load('splash-tail');
    spec.budget.particles = 23;
    spec.budget.trailParticles = 1;
    check(spec, '$.budget.particles', 'uses 24');
    check(spec, '$.budget.trailParticles', 'uses 24');
    spec.layers[0].capacity = 4097;
    check(spec, '$.layers[0].capacity', '4096');
    spec.layers[0].capacity = 1;
    spec.layers[0].lifetime = Infinity;
    check(spec, '$.layers[0].lifetime', 'number');
});
test('unsupported backend, nested property paths and arbitrary features fail closed', () => {
    const spec = load('splash-tail');
    spec.layers[0].backend = 'gpu';
    check(spec, '$.layers[0].trail', 'do not support');
    spec.layers[0].backend = 'auto';
    check(spec, '$.layers[0].backend', 'expected one of');
    const motion = load('halo');
    motion.layers[0].curves[0].target = 'node.position.x';
    check(motion, '$.layers[0].curves[0].target', 'invalid ID');
    motion.layers[0].curves[0].target = 'haloScale';
    motion.layers[0].collision = true;
    check(motion, '$.layers[0]', 'unknown field');
    assert.equal(validateAirVfxSpec(JSON.parse('{"__proto__":{"schema":"air-vfx-spec/1"}}')).ok, false);
});
test('duplicate bindings, nonzero starts, duplicate or out-of-range key times are rejected', () => {
    const spec = load('halo'),
        layer = spec.layers[0];
    spec.layers.push(structuredClone(layer));
    check(spec, '$.layers[1].id', 'duplicate');
    check(spec, '$.layers[1].curves[0].target', 'duplicate');
    spec.layers.pop();
    const keys = layer.curves[0].keys;
    keys[0].time = keys[1].time;
    keys[2].time = 1;
    check(spec, '$.layers[0].curves[0].keys[0]', 'first key');
    check(spec, '$.layers[0].curves[0].keys[1].time', 'strictly increase');
    check(spec, '$.layers[0].curves[0].keys[2].time', 'duration');
});
test('real CLI validates sample; oversized and malformed UTF-8 inputs fail', () => {
    const cli = local('./cli.mjs');
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    const valid = run(local('./examples/halo.json'));
    assert.equal(valid.status, 0);
    assert.equal(JSON.parse(valid.stdout).ok, true);
    assert.equal(run('--fields').stdout, renderFields());
    const temp = mkdtempSync(join(tmpdir(), 'air-vfx-spec-'));
    try {
        const file = join(temp, 'bad.json');
        writeFileSync(file, Buffer.alloc(65537, 32));
        const oversized = run(file);
        assert.equal(oversized.status, 1);
        assert.match(oversized.stdout, /64 KiB/);
        writeFileSync(file, Buffer.from([0x22, 0xc0, 0xaf, 0x22]));
        const bad = run(file);
        assert.equal(bad.status, 1);
        assert.match(bad.stdout, /utf-8/i);
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
});
test('missing or non-passing Effect catalog is rejected before runtime', () => {
    const spec = load('halo');
    spec.layers[0].effect = 'halo-shader';
    assert.throws(
        () =>
            checkAirVfxEffects(spec, new Map(), () => {
                throw Error('called');
            }),
        /Missing compiled/,
    );
    for (const status of ['failed', 'unknown']) {
        const effects = new Map([['halo-shader', { name: 'native-halo' }]]);
        assert.throws(
            () =>
                checkAirVfxEffects(spec, effects, (list, references) => {
                    assert.deepEqual(list, [{ name: 'native-halo' }]);
                    assert.deepEqual(references, [{ effectIndex: 0 }]);
                    return { status, diagnostics: ['test diagnostic'] };
                }),
            /test diagnostic/,
        );
    }
});
test('unexpected CPU renderer for a GPU spec is retired and rejected', () => {
    const spec = load('splash-tail');
    spec.layers[0].backend = 'gpu';
    delete spec.layers[0].trail;
    spec.budget.trailParticles = 0;
    const scene = {};
    let destroyed = 0;
    const C = {
        director: { getScene: () => scene },
        isValid: () => true,
        createAirParticleSystem({ useGPU }) {
            assert.equal(useGPU, true);
            return { renderer: { useGPU: false }, node: { destroy: () => destroyed++ } };
        },
    };
    assert.throws(
        () =>
            attachAirVfxSpec(C, spec, {
                scene,
                session: { active: true, token: () => null },
                channels: new Map(),
            }),
        /backend mismatch/,
    );
    assert.equal(destroyed, 1);
});
