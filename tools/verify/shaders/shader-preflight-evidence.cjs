'use strict';
// Host-side binding: do not promote CPU preflight or a matching screenshot alone.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const sha = (source) => crypto.createHash('sha256').update(source, 'utf8').digest('hex');
const EXPECTED_MARKERS = [
    [0, 128, 0, 255],
    [255, 0, 0, 255],
];

function bindShaderEvidence(result, arm) {
    assert.equal(result.preflightStatus, 'passed');
    assert.equal(result.gpuValidatedByThisProbe, true);
    assert.equal(result.backend, result.expectedBackend);
    const { normalized, submitted, linked, frames } = result.nativeShaderEvidence;
    assert.deepEqual(result.sources, normalized, 'preflight source mismatch');
    assert.equal(linked.length, 1, 'expected exactly one linked fixture program');
    const program = linked[0];
    assert.equal(program.ok, true, 'native link did not succeed');
    assert.equal(submitted.length, 2, 'expected exactly two native compiled stages');
    assert.deepEqual(program.stages.slice().sort(), ['frag', 'vert'], 'linked stage identities differ');
    const stages = ['vert', 'frag'].map((stage) => {
        const matching = submitted.filter((entry) => entry.stage === stage);
        assert.equal(matching.length, 1, 'missing/ambiguous native stage: ' + stage);
        const record = matching[0];
        assert.equal(typeof normalized[stage], 'string');
        assert.equal(record.source, '#version 300 es\n' + normalized[stage], 'native source differs: ' + stage);
        assert.equal(record.ok, true, 'native compile did not succeed: ' + stage);
        assert.equal(program.stageSources[stage], record.source, 'linked program differs: ' + stage);
        return {
            stage,
            normalizedSource: normalized[stage],
            normalizedSha256: sha(normalized[stage]),
            nativeSource: record.source,
            nativeSha256: sha(record.source),
            compiled: true,
        };
    });
    assert.equal(frames.length, arm === 'standard' ? 1 : 3, 'missing frames');
    for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        assert.equal(frame.index, i + 1);
        assert(frame.draws.length > 0, 'no native draw for frame ' + frame.index);
        assert(
            frame.draws.every((draw) => draw.program === program.id),
            'draw used different linked program',
        );
        assert.deepEqual(frame.pixels, EXPECTED_MARKERS, 'MRT readback differs');
    }
    assert.deepEqual(result.pixels, frames[frames.length - 1].pixels, 'last frame result drift');
    return {
        schema: 'air-shader-native-evidence/1',
        scope: 'WebGL2 fixture shaderSource/compile/link/draw/readback; no WGSL or physical GPU performance claim',
        arm,
        stages,
        linked: true,
        frames,
    };
}
module.exports = { bindShaderEvidence };
