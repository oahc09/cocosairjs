const { test } = require('node:test'),
    assert = require('node:assert/strict');
const { checkReviewedDrift } = require('./wasm-reviewed-drift.cjs');
test('only exact old/new bytes, source map and reviewed paths pass', () => {
    const path = 'x.ts',
        airSha256 = 'a'.repeat(64),
        upstreamSha256 = 'b'.repeat(64),
        pin = { path, airSha256, upstreamSha256 },
        row = { airPath: 'src/x.ts', upstreamPath: path, modified: true, reason: 'previously reviewed change' };
    const base = {
        observed: [path],
        reviewed: [pin],
        mapping: [row],
        digestPair: () => ({ airSha256, upstreamSha256 }),
    };
    assert.deepEqual(checkReviewedDrift(base), []);
    for (const d of [
        { observed: [path, 'y.ts'] },
        { observed: [] },
        { reviewed: [pin, pin] },
        { mapping: [{ ...row, reason: '' }] },
        { mapping: [{ ...row, upstreamPath: 'different.ts' }] },
        { mapping: [{ ...row, modified: false }] },
        { digestPair: () => ({ airSha256: 'c'.repeat(64), upstreamSha256 }) },
        { digestPair: () => ({ airSha256, upstreamSha256: 'c'.repeat(64) }) },
    ])
        assert.ok(checkReviewedDrift({ ...base, ...d }).length);
});
