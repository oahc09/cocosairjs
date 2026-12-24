'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { bindShaderEvidence } = require('./shader-preflight-evidence.cjs');

function receipt(arm = 'standard') {
    const normalized = { vert: 'void main(){gl_Position=vec4(1.0);}', frag: 'void main(){}' };
    const native = Object.fromEntries(Object.entries(normalized).map(([k, v]) => [k, '#version 300 es\n' + v]));
    const pixels = [
        [0, 128, 0, 255],
        [255, 0, 0, 255],
    ];
    return {
        backend: 8,
        expectedBackend: 8,
        preflightStatus: 'passed',
        gpuValidatedByThisProbe: true,
        sources: normalized,
        pixels,
        nativeShaderEvidence: {
            normalized,
            submitted: Object.entries(native).map(([stage, source]) => ({ stage, source, ok: true })),
            linked: [{ id: 1, ok: true, stages: ['vert', 'frag'], stageSources: native }],
            frames: Array.from({ length: arm === 'standard' ? 1 : 3 }, (_, i) => ({
                index: i + 1,
                draws: [{ method: 'drawArrays', program: 1 }],
                pixels,
            })),
        },
    };
}
test('exact two-stage compiled bytes, linked program and native readback are bound per arm', () => {
    for (const arm of ['standard', 'cold', 'prewarm']) {
        const r = receipt(arm);
        const evidence = bindShaderEvidence(r, arm);
        assert.equal(evidence.arm, arm);
        assert.equal(evidence.stages.length, 2);
        assert.equal(evidence.frames.length, arm === 'standard' ? 1 : 3);
        const first = evidence.stages[0];
        assert.equal(first.nativeSha256, crypto.createHash('sha256').update(first.nativeSource).digest('hex'));
    }
});
test('matching pixel markers cannot compensate for missing, modified or failed shader stages', () => {
    for (const mutate of [
        (r) => {
            r.nativeShaderEvidence.submitted.pop();
        },
        (r) => {
            r.nativeShaderEvidence.submitted[0].source += '\n';
        },
        (r) => {
            r.nativeShaderEvidence.submitted[0].ok = false;
        },
        (r) => {
            r.nativeShaderEvidence.linked[0].ok = false;
        },
        (r) => {
            r.nativeShaderEvidence.linked[0].stageSources.vert += '\n';
        },
    ]) {
        const r = receipt();
        mutate(r);
        assert.throws(() => bindShaderEvidence(r, 'standard'));
    }
});
test('compiled source alone cannot substitute for native draw/readback evidence', () => {
    for (const mutate of [
        (r) => {
            r.nativeShaderEvidence.frames[0].draws = [];
        },
        (r) => {
            r.nativeShaderEvidence.frames[0].draws[0].program = 2;
        },
        (r) => {
            r.nativeShaderEvidence.frames[0].pixels[0][1] = 0;
        },
        (r) => {
            r.gpuValidatedByThisProbe = false;
        },
        (r) => {
            r.preflightStatus = 'unknown';
        },
        (r) => {
            r.nativeShaderEvidence.frames.pop();
        },
    ]) {
        const r = receipt('cold');
        mutate(r);
        assert.throws(() => bindShaderEvidence(r, 'cold'));
    }
});
