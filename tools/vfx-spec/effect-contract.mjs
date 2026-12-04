import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkAirVfxEffects } from './air-adapter.mjs';

const compiled = new URL('../../build/shader-preflight.js', import.meta.url);
const fixture = new URL('../debug/probes/rendering-contracts/sample.effect.json', import.meta.url);

test('existing Effect JSON preflight accepts a genuine compiled asset and rejects an absent pass shader', async () => {
    const { preflightEffects } = await import(compiled);
    const effect = JSON.parse(readFileSync(fixture));
    const spec = JSON.parse(readFileSync(new URL('./examples/halo.json', import.meta.url)));
    spec.layers[0].effect = 'probe';
    const catalog = new Map([['probe', effect]]);
    const report = checkAirVfxEffects(spec, catalog, preflightEffects);
    assert.equal(report.status, 'passed');
    assert.equal(report.gpuValidated, false);
    assert.deepEqual(
        report.references.map((r) => [r.effectIndex, r.technique]),
        [[0, 0]],
    );
    const broken = structuredClone(effect);
    broken.techniques[0].passes[0].program = 'not-in-compiled-shader-catalog';
    catalog.set('probe', broken);
    assert.throws(() => checkAirVfxEffects(spec, catalog, preflightEffects), /preflight did not pass/);
});
